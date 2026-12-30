import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import bcrypt from 'bcryptjs';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const apiPrefix = '/api/v1';

function safeError(reply, status, message, code) {
  return reply.code(status).send({ error: { code, message } });
}

function dateOnly(value) {
  if (!(value instanceof Date)) return String(value).slice(0, 10);
  return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-');
}

function makeReceipt(data, signingSecret) {
  const canonical = JSON.stringify(data);
  return {
    ...data,
    algorithm: 'HMAC-SHA256',
    signature: createHmac('sha256', signingSecret).update(canonical).digest('hex')
  };
}

async function audit(pool, event) {
  await pool.query(
    `INSERT INTO audit_events (school_id, actor_id, event_type, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [event.schoolId, event.actorId ?? null, event.type, event.entityType, event.entityId ?? null,
      JSON.stringify(event.details ?? {})]
  );
}

export async function buildApp({ pool, jwtSecret, receiptSigningSecret, webOrigin = 'http://localhost:5173', logger = true }) {
  if (!pool) throw new Error('A PostgreSQL pool is required.');
  if (!jwtSecret || jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');
  if (!receiptSigningSecret || receiptSigningSecret.length < 32) throw new Error('RECEIPT_SIGNING_SECRET must be at least 32 characters.');

  const app = Fastify({ logger, bodyLimit: 1024 * 1024 });
  await app.register(cors, { origin: webOrigin.split(',').map((v) => v.trim()), methods: ['GET', 'POST', 'PUT', 'PATCH', 'OPTIONS'] });
  await app.register(jwt, { secret: jwtSecret, sign: { expiresIn: '2h' } });

  const authenticate = async (request, reply) => {
    try { await request.jwtVerify(); }
    catch { return safeError(reply, 401, 'Sign in to continue.', 'UNAUTHENTICATED'); }
  };
  const studentOnly = async (request, reply) => {
    if (request.user?.role !== 'student') return safeError(reply, 403, 'This action is only available to student accounts.', 'FORBIDDEN');
  };
  const teacherOnly = async (request, reply) => {
    if (request.user?.role !== 'teacher') return safeError(reply, 403, 'This action is only available to teacher accounts.', 'FORBIDDEN');
  };

  const adminOnly = async (request, reply) => {
    if (request.user?.role !== 'admin') return safeError(reply, 403, 'This action is only available to school administrators.', 'FORBIDDEN');
  };

  const curriculumReviewerOnly = async (request, reply) => {
    const reviewer = await pool.query('SELECT 1 FROM curriculum_reviewers WHERE user_id = $1 AND is_active = true', [request.user.sub]);
    if (!reviewer.rowCount) return safeError(reply, 403, 'This account is not authorised for curriculum content review.', 'CURRICULUM_REVIEWER_REQUIRED');
  };

  app.get('/health', async () => ({ ok: true, service: 'campusos-api', mode: 'development-demo' }));
  app.get(`${apiPrefix}/health`, async () => ({ ok: true, service: 'campusos-api', mode: 'production' }));

  app.post(`${apiPrefix}/auth/login`, {
    schema: {
      body: {
        type: 'object', required: ['email', 'password'], additionalProperties: false,
        properties: { email: { type: 'string', minLength: 3, maxLength: 254 }, password: { type: 'string', minLength: 1, maxLength: 200 } }
      }
    }
  }, async (request, reply) => {
    const email = request.body.email.trim().toLowerCase();
    const result = await pool.query(
      `SELECT id, school_id, class_id, display_name, email, password_hash, role
       FROM users WHERE email = $1 AND is_active = true LIMIT 1`, [email]
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(request.body.password, user.password_hash))) {
      return safeError(reply, 401, 'Email or password is incorrect.', 'INVALID_CREDENTIALS');
    }
    const safeUser = {
      id: user.id, schoolId: user.school_id, classId: user.class_id,
      displayName: user.display_name, email: user.email, role: user.role
    };
    const token = await reply.jwtSign({ ...safeUser, sub: user.id });
    await audit(pool, { schoolId: user.school_id, actorId: user.id, type: 'auth.login', entityType: 'user', entityId: user.id });
    return { token, user: safeUser, expiresInSeconds: 7200 };
  });

  app.get(`${apiPrefix}/me`, { preHandler: [authenticate] }, async (request) => ({ user: {
    id: request.user.sub, schoolId: request.user.schoolId, classId: request.user.classId,
    displayName: request.user.displayName, email: request.user.email, role: request.user.role
  } }));

  app.get(`${apiPrefix}/student/resources`, { preHandler: [authenticate, studentOnly] }, async (request) => {
    const result = await pool.query(
      `SELECT id, title, subject, content, version, updated_at AS "updatedAt"
       FROM resources WHERE school_id = $1 AND class_id = $2 AND is_published = true
       ORDER BY subject, title`, [request.user.schoolId, request.user.classId]
    );
    return { resources: result.rows };
  });

  app.get(`${apiPrefix}/student/assignments`, { preHandler: [authenticate, studentOnly] }, async (request) => {
    const result = await pool.query(
      `SELECT id, title, instructions, due_at AS "dueAt", status
       FROM assignments WHERE school_id = $1 AND class_id = $2 AND status = 'published'
       ORDER BY due_at NULLS LAST, title`, [request.user.schoolId, request.user.classId]
    );
    return { assignments: result.rows };
  });

  app.post(`${apiPrefix}/student/notes`, {
    preHandler: [authenticate, studentOnly],
    schema: { body: { type: 'object', required: ['clientNoteId', 'title', 'content'], additionalProperties: false,
      properties: { clientNoteId: { type: 'string', format: 'uuid' }, title: { type: 'string', minLength: 1, maxLength: 160 }, content: { type: 'string', maxLength: 50000 } } } }
  }, async (request, reply) => {
    const { clientNoteId, title, content } = request.body;
    const result = await pool.query(
      `INSERT INTO notes (school_id, student_id, client_note_id, title, content)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (student_id, client_note_id) DO UPDATE SET
         title = EXCLUDED.title, content = EXCLUDED.content,
         version = notes.version + 1, updated_at = now()
       RETURNING id, client_note_id AS "clientNoteId", title, content, version, updated_at AS "updatedAt"`,
      [request.user.schoolId, request.user.sub, clientNoteId, title, content]
    );
    return reply.code(200).send({ note: result.rows[0], synced: true });
  });

  app.get(`${apiPrefix}/student/notes`, { preHandler: [authenticate, studentOnly] }, async (request) => {
    const result = await pool.query(
      `SELECT id, client_note_id AS "clientNoteId", title, content, version, updated_at AS "updatedAt"
       FROM notes WHERE school_id = $1 AND student_id = $2 ORDER BY updated_at DESC`,
      [request.user.schoolId, request.user.sub]
    );
    return { notes: result.rows };
  });

  app.post(`${apiPrefix}/student/submissions`, {
    preHandler: [authenticate, studentOnly],
    schema: { body: { type: 'object', required: ['clientSubmissionId', 'assignmentId', 'content', 'submittedAt'], additionalProperties: false,
      properties: {
        clientSubmissionId: { type: 'string', format: 'uuid' }, assignmentId: { type: 'string', format: 'uuid' },
        content: { type: 'string', minLength: 1, maxLength: 50000 }, submittedAt: { type: 'string', format: 'date-time' }
      } } }
  }, async (request, reply) => {
    const clientSubmissionId = request.body.clientSubmissionId;
    const idempotencyKey = request.headers['idempotency-key'];
    if (idempotencyKey !== clientSubmissionId) {
      return safeError(reply, 400, 'The Idempotency-Key header must match clientSubmissionId.', 'IDEMPOTENCY_KEY_MISMATCH');
    }
    const assignment = await pool.query(
      `SELECT id FROM assignments WHERE id = $1 AND school_id = $2 AND class_id = $3 AND status = 'published'`,
      [request.body.assignmentId, request.user.schoolId, request.user.classId]
    );
    if (!assignment.rowCount) return safeError(reply, 404, 'Published assignment not found for this class.', 'ASSIGNMENT_NOT_FOUND');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const contentHash = createHash('sha256').update(request.body.content, 'utf8').digest('hex');
      const inserted = await client.query(
        `INSERT INTO submissions (school_id, assignment_id, student_id, client_submission_id, content, content_sha256, submitted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (student_id, client_submission_id) DO NOTHING
         RETURNING id, assignment_id, student_id, content_sha256, status, received_at, server_sequence`,
        [request.user.schoolId, request.body.assignmentId, request.user.sub, clientSubmissionId,
          request.body.content, contentHash, request.body.submittedAt]
      );
      let row = inserted.rows[0];
      let created = true;
      if (!row) {
        created = false;
        const existing = await client.query(
          `SELECT id, assignment_id, student_id, content_sha256, status, received_at, server_sequence, receipt
           FROM submissions WHERE student_id = $1 AND client_submission_id = $2 FOR UPDATE`,
          [request.user.sub, clientSubmissionId]
        );
        row = existing.rows[0];
        if (!row) throw new Error('Idempotent submission could not be recovered.');
        if (row.assignment_id !== request.body.assignmentId || row.content_sha256 !== contentHash) {
          await client.query('ROLLBACK');
          return safeError(reply, 409, 'This submission ID was already used for different content.', 'IDEMPOTENCY_CONFLICT');
        }
      }
      let receipt = row.receipt;
      if (created) {
        const receiptData = {
          receiptId: `COS-${row.id}`,
          submissionId: row.id,
          contentSha256: row.content_sha256,
          serverReceivedAt: new Date(row.received_at).toISOString(),
          serverSequence: String(row.server_sequence)
        };
        receipt = makeReceipt(receiptData, receiptSigningSecret);
        await client.query('UPDATE submissions SET receipt = $1::jsonb WHERE id = $2', [JSON.stringify(receipt), row.id]);
        await client.query(
          `INSERT INTO audit_events (school_id, actor_id, event_type, entity_type, entity_id, details)
           VALUES ($1, $2, 'submission.received', 'submission', $3, $4::jsonb)`,
          [request.user.schoolId, request.user.sub, row.id, JSON.stringify({ contentSha256: contentHash, clientSubmissionId })]
        );
      }
      await client.query('COMMIT');
      return reply.code(created ? 201 : 200).send({
        submission: { id: row.id, assignmentId: row.assignment_id, status: row.status, receipt },
        duplicate: !created
      });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      request.log.error(error);
      return safeError(reply, 500, 'The submission could not be recorded. Keep the local copy and retry.', 'SUBMISSION_FAILED');
    } finally {
      client.release();
    }
  });

  app.get(`${apiPrefix}/student/submissions`, { preHandler: [authenticate, studentOnly] }, async (request) => {
    const result = await pool.query(
      `SELECT s.id, s.assignment_id AS "assignmentId", a.title AS "assignmentTitle",
              s.status, s.submitted_at AS "submittedAt", s.received_at AS "receivedAt",
              s.receipt, s.score, s.feedback, s.marked_at AS "markedAt"
       FROM submissions s JOIN assignments a ON a.id = s.assignment_id
       WHERE s.school_id = $1 AND s.student_id = $2
       ORDER BY s.received_at DESC`, [request.user.schoolId, request.user.sub]
    );
    return { submissions: result.rows };
  });

  app.get(`${apiPrefix}/teacher/submissions`, { preHandler: [authenticate, teacherOnly] }, async (request, reply) => {
    if (!request.user.classId) return safeError(reply, 403, 'Teacher account has no assigned class.', 'CLASS_NOT_ASSIGNED');
    const result = await pool.query(
      `SELECT s.id, s.assignment_id AS "assignmentId", a.title AS "assignmentTitle",
              s.student_id AS "studentId", u.display_name AS "studentName", s.content,
              s.status, s.received_at AS "receivedAt", s.receipt, s.score, s.feedback
       FROM submissions s JOIN assignments a ON a.id = s.assignment_id
       JOIN users u ON u.id = s.student_id
       WHERE s.school_id = $1 AND a.class_id = $2
       ORDER BY s.received_at DESC`, [request.user.schoolId, request.user.classId]
    );
    return { submissions: result.rows };
  });

  app.patch(`${apiPrefix}/teacher/submissions/:submissionId/mark`, {
    preHandler: [authenticate, teacherOnly],
    schema: { params: { type: 'object', required: ['submissionId'], properties: { submissionId: { type: 'string', format: 'uuid' } } },
      body: { type: 'object', required: ['score', 'feedback'], additionalProperties: false,
        properties: { score: { type: 'integer', minimum: 0, maximum: 100 }, feedback: { type: 'string', minLength: 1, maxLength: 5000 } } } }
  }, async (request, reply) => {
    const target = await pool.query(
      `SELECT s.id, s.status FROM submissions s JOIN assignments a ON a.id = s.assignment_id
       WHERE s.id = $1 AND s.school_id = $2 AND a.class_id = $3`,
      [request.params.submissionId, request.user.schoolId, request.user.classId]
    );
    if (!target.rowCount) return safeError(reply, 404, 'Submission not found in your assigned class.', 'SUBMISSION_NOT_FOUND');
    if (target.rows[0].status !== 'submitted') return safeError(reply, 409, 'This submission has already been marked.', 'ALREADY_MARKED');
    const result = await pool.query(
      `UPDATE submissions SET status = 'marked', score = $1, feedback = $2,
         marked_by = $3, marked_at = now()
       WHERE id = $4 AND school_id = $5 AND status = 'submitted'
       RETURNING id, status, score, feedback, marked_at AS "markedAt"`,
      [request.body.score, request.body.feedback, request.user.sub, request.params.submissionId, request.user.schoolId]
    );
    if (!result.rowCount) return safeError(reply, 409, 'The submission changed before marking completed. Refresh and try again.', 'MARK_CONFLICT');
    await audit(pool, { schoolId: request.user.schoolId, actorId: request.user.sub,
      type: 'submission.marked', entityType: 'submission', entityId: request.params.submissionId,
      details: { score: request.body.score } });
    return { submission: result.rows[0] };
  });



  app.post(`${apiPrefix}/teacher/attendance`, {
    preHandler: [authenticate, teacherOnly],
    schema: { body: { type: 'object', required: ['attendanceDate', 'records'], additionalProperties: false,
      properties: {
        attendanceDate: { type: 'string', format: 'date' },
        records: { type: 'array', minItems: 1, maxItems: 200, items: {
          type: 'object', required: ['studentId', 'status'], additionalProperties: false,
          properties: {
            studentId: { type: 'string', format: 'uuid' },
            status: { type: 'string', enum: ['present', 'absent', 'late', 'excused'] },
            note: { type: 'string', maxLength: 500 }
          }
        } }
      } } }
  }, async (request, reply) => {
    if (!request.user.classId) return safeError(reply, 403, 'Teacher account has no assigned class.', 'CLASS_NOT_ASSIGNED');
    const { attendanceDate, records } = request.body;
    const studentIds = records.map((record) => record.studentId);
    if (new Set(studentIds).size !== studentIds.length) {
      return safeError(reply, 400, 'Each learner may appear only once in an attendance submission.', 'DUPLICATE_STUDENT');
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const roster = await client.query(
        `SELECT id FROM users WHERE school_id = $1 AND class_id = $2 AND role = 'student' AND is_active = true`,
        [request.user.schoolId, request.user.classId]
      );
      const allowed = new Set(roster.rows.map((row) => row.id));
      if (studentIds.some((id) => !allowed.has(id))) {
        await client.query('ROLLBACK');
        return safeError(reply, 400, 'Attendance contains a learner outside your assigned class roster.', 'INVALID_CLASS_ROSTER');
      }
      if (studentIds.length !== allowed.size) {
        await client.query('ROLLBACK');
        return safeError(reply, 400, 'A daily register must include every active learner in the assigned class.', 'INCOMPLETE_CLASS_ROSTER');
      }
      const sessionId = randomUUID();
      const session = await client.query(
        `INSERT INTO attendance_sessions (id, school_id, class_id, attendance_date, created_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (school_id, class_id, attendance_date)
         DO UPDATE SET updated_at = now()
         RETURNING id, to_char(attendance_date, 'YYYY-MM-DD') AS "attendanceDate"`,
        [sessionId, request.user.schoolId, request.user.classId, attendanceDate, request.user.sub]
      );
      const actualSessionId = session.rows[0].id;
      for (const record of records) {
        await client.query(
          `INSERT INTO attendance_records
             (id, school_id, class_id, session_id, student_id, status, note, marked_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (session_id, student_id)
           DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note,
                         marked_by = EXCLUDED.marked_by, marked_at = now()`,
          [randomUUID(), request.user.schoolId, request.user.classId, actualSessionId,
            record.studentId, record.status, record.note ?? null, request.user.sub]
        );
      }
      await audit(client, { schoolId: request.user.schoolId, actorId: request.user.sub,
        type: 'attendance.recorded', entityType: 'attendance_session', entityId: actualSessionId,
        details: { attendanceDate, recordsSubmitted: records.length } });
      const summary = await client.query(
        `SELECT status, count(*)::int AS count FROM attendance_records
         WHERE session_id = $1 GROUP BY status ORDER BY status`,
        [actualSessionId]
      );
      await client.query('COMMIT');
      return reply.code(200).send({ session: { id: actualSessionId, attendanceDate: session.rows[0].attendanceDate },
        summary: summary.rows, recordsSubmitted: records.length });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      request.log.error(error);
      return safeError(reply, 500, 'Attendance could not be saved. Retry the submission.', 'ATTENDANCE_SAVE_FAILED');
    } finally {
      client.release();
    }
  });

  app.get(`${apiPrefix}/teacher/attendance`, {
    preHandler: [authenticate, teacherOnly],
    schema: { querystring: { type: 'object', additionalProperties: false,
      properties: { attendanceDate: { type: 'string', format: 'date' } } } }
  }, async (request, reply) => {
    if (!request.user.classId) return safeError(reply, 403, 'Teacher account has no assigned class.', 'CLASS_NOT_ASSIGNED');
    const result = await pool.query(
      `SELECT s.id AS "sessionId", to_char(s.attendance_date, 'YYYY-MM-DD') AS "attendanceDate",
              r.student_id AS "studentId", u.display_name AS "studentName",
              r.status, r.note, r.marked_at AS "markedAt"
       FROM attendance_sessions s
       JOIN attendance_records r ON r.session_id = s.id
       JOIN users u ON u.id = r.student_id
       WHERE s.school_id = $1 AND s.class_id = $2
         AND ($3::date IS NULL OR s.attendance_date = $3::date)
       ORDER BY s.attendance_date DESC, u.display_name`,
      [request.user.schoolId, request.user.classId, request.query.attendanceDate ?? null]
    );
    return { records: result.rows };
  });

  app.get(`${apiPrefix}/student/attendance`, {
    preHandler: [authenticate, studentOnly]
  }, async (request) => {
    const result = await pool.query(
      `SELECT s.id AS "sessionId", to_char(s.attendance_date, 'YYYY-MM-DD') AS "attendanceDate",
              r.status, r.note, r.marked_at AS "markedAt"
       FROM attendance_records r
       JOIN attendance_sessions s ON s.id = r.session_id
       WHERE r.school_id = $1 AND r.student_id = $2
       ORDER BY s.attendance_date DESC LIMIT 180`,
      [request.user.schoolId, request.user.sub]
    );
    return { records: result.rows };
  });


  app.get(`${apiPrefix}/teacher/attendance/roster`, {
    preHandler: [authenticate, teacherOnly],
    schema: { querystring: { type: 'object', required: ['attendanceDate'], additionalProperties: false,
      properties: { attendanceDate: { type: 'string', format: 'date' } } } }
  }, async (request, reply) => {
    if (!request.user.classId) return safeError(reply, 403, 'Teacher account has no assigned class.', 'CLASS_NOT_ASSIGNED');
    const result = await pool.query(
      `SELECT s.id AS "sessionId", u.id AS "studentId", u.display_name AS "studentName",
              r.status, r.note
       FROM users u
       LEFT JOIN attendance_sessions s
         ON s.school_id = u.school_id AND s.class_id = u.class_id AND s.attendance_date = $3::date
       LEFT JOIN attendance_records r
         ON r.session_id = s.id AND r.student_id = u.id
       WHERE u.school_id = $1 AND u.class_id = $2 AND u.role = 'student' AND u.is_active = true
       ORDER BY u.display_name`,
      [request.user.schoolId, request.user.classId, request.query.attendanceDate]
    );
    return { attendanceDate: request.query.attendanceDate, students: result.rows.map((row) => ({
      studentId: row.studentId, studentName: row.studentName,
      status: row.status ?? 'unmarked', note: row.note ?? ''
    })), sessionId: result.rows[0]?.sessionId ?? null };
  });

  app.patch(`${apiPrefix}/admin/classes/:classId/pathway`, {
    preHandler: [authenticate, adminOnly],
    schema: { params: { type: 'object', required: ['classId'], properties: { classId: { type: 'string', format: 'uuid' } } },
      body: { type: 'object', required: ['pathwayId'], additionalProperties: false, properties: { pathwayId: { anyOf: [{ type: 'string', format: 'uuid' }, { type: 'null' }] } } } }
  }, async (request, reply) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query(`SELECT c.id, c.grade, c.curriculum_level_id AS "levelId", l.stage, l.framework_id AS "frameworkId"
        FROM classes c LEFT JOIN curriculum_levels l ON l.id = c.curriculum_level_id
        WHERE c.id = $1 AND c.school_id = $2 FOR UPDATE OF c`, [request.params.classId, request.user.schoolId]);
      if (!found.rowCount) { await client.query('ROLLBACK'); return safeError(reply, 404, 'Class was not found in this school.', 'CLASS_NOT_FOUND'); }
      let schoolClass = found.rows[0];
      if (!schoolClass.levelId) {
        const level = await client.query(`SELECT l.id, l.stage, l.framework_id AS "frameworkId" FROM curriculum_levels l
          JOIN curriculum_frameworks f ON f.id = l.framework_id WHERE f.code = 'KE-CBC-CBE' AND lower(trim(l.name)) = lower(trim($1))`, [schoolClass.grade]);
        if (!level.rowCount) { await client.query('ROLLBACK'); return safeError(reply, 400, 'This class grade is not mapped to a KICD level.', 'CLASS_GRADE_UNMAPPED'); }
        schoolClass = { ...schoolClass, levelId: level.rows[0].id, stage: level.rows[0].stage, frameworkId: level.rows[0].frameworkId };
        await client.query('UPDATE classes SET curriculum_level_id = $1 WHERE id = $2', [schoolClass.levelId, request.params.classId]);
      }
      const pathwayId = request.body.pathwayId;
      if (pathwayId && schoolClass.stage !== 'senior-school') { await client.query('ROLLBACK'); return safeError(reply, 400, 'Only Senior School classes can have a pathway.', 'PATHWAY_NOT_ALLOWED'); }
      if (pathwayId) {
        const pathway = await client.query('SELECT id FROM curriculum_pathways WHERE id = $1 AND framework_id = $2', [pathwayId, schoolClass.frameworkId]);
        if (!pathway.rowCount) { await client.query('ROLLBACK'); return safeError(reply, 400, 'Select a valid KICD pathway.', 'INVALID_PATHWAY'); }
      }
      const conflicts = await client.query(`SELECT a.id FROM teacher_subject_assignments a
        JOIN curriculum_level_subjects ls ON ls.level_id = a.level_id AND ls.subject_id = a.subject_id
        JOIN curriculum_subjects s ON s.id = a.subject_id
        LEFT JOIN curriculum_subject_pathways csp ON csp.subject_id = s.id
        WHERE a.school_id = $1 AND a.class_id = $2 AND ls.offering_type IN ('core_choice', 'pathway_elective')
          AND ($3::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM curriculum_subject_pathways allowed WHERE allowed.subject_id = s.id AND allowed.pathway_id = $3))
        LIMIT 1`, [request.user.schoolId, request.params.classId, pathwayId]);
      if (conflicts.rowCount) { await client.query('ROLLBACK'); return safeError(reply, 409, 'The new pathway conflicts with an existing teacher/subject allocation.', 'PATHWAY_ALLOCATION_CONFLICT'); }
      await client.query('UPDATE classes SET curriculum_pathway_id = $1 WHERE id = $2 AND school_id = $3', [pathwayId, request.params.classId, request.user.schoolId]);
      await audit(client, { schoolId: request.user.schoolId, actorId: request.user.sub, type: 'class.pathway_updated', entityType: 'class', entityId: request.params.classId, details: { pathwayId } });
      await client.query('COMMIT');
      return { classId: request.params.classId, pathwayId };
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    finally { client.release(); }
  });
  app.get(`${apiPrefix}/admin/curriculum/pathways`, {
    preHandler: [authenticate, adminOnly]
  }, async () => {
    const result = await pool.query(
      `SELECT p.id, p.code, p.name, p.description
       FROM curriculum_pathways p JOIN curriculum_frameworks f ON f.id = p.framework_id
       WHERE f.code = 'KE-CBC-CBE' AND f.status = 'active' ORDER BY p.sequence`
    );
    return { pathways: result.rows };
  });

  app.get(`${apiPrefix}/admin/classes/:classId/subject-offerings`, {
    preHandler: [authenticate, adminOnly],
    schema: { params: { type: 'object', required: ['classId'], properties: { classId: { type: 'string', format: 'uuid' } } } }
  }, async (request, reply) => {
    const result = await pool.query(
      `SELECT c.id AS "classId", c.grade, COALESCE(c.curriculum_level_id, l.id) AS "levelId",
              l.name AS "levelName", l.stage, c.curriculum_pathway_id AS "pathwayId",
              p.code AS "pathwayCode", s.id AS "subjectId", s.code, s.name,
              ls.offering_type AS "offeringType", ls.official_design_url AS "officialDesignUrl",
              ls.source_locator AS "sourceLocator", ls.catalogue_version AS "catalogueVersion",
              ls.notes, COALESCE(array_agg(DISTINCT sp.code) FILTER (WHERE sp.code IS NOT NULL), ARRAY[]::text[]) AS pathways
       FROM classes c
       JOIN curriculum_levels l ON l.id = COALESCE(c.curriculum_level_id,
         (SELECT candidate.id FROM curriculum_levels candidate
          JOIN curriculum_frameworks framework ON framework.id = candidate.framework_id
          WHERE framework.code = 'KE-CBC-CBE' AND lower(trim(candidate.name)) = lower(trim(c.grade)) LIMIT 1))
       JOIN curriculum_level_subjects ls ON ls.level_id = l.id AND ls.catalogue_status = 'verified'
       JOIN curriculum_subjects s ON s.id = ls.subject_id
       LEFT JOIN curriculum_pathways p ON p.id = c.curriculum_pathway_id
       LEFT JOIN curriculum_subject_pathways csp ON csp.subject_id = s.id
       LEFT JOIN curriculum_pathways sp ON sp.id = csp.pathway_id
       WHERE c.id = $1 AND c.school_id = $2
       GROUP BY c.id, c.grade, c.curriculum_level_id, l.id, l.name, l.stage,
                c.curriculum_pathway_id, p.code, s.id, s.code, s.name,
                ls.offering_type, ls.official_design_url, ls.source_locator, ls.catalogue_version, ls.notes
       ORDER BY ls.offering_type, s.name`,
      [request.params.classId, request.user.schoolId]
    );
    if (!result.rowCount) {
      const exists = await pool.query('SELECT 1 FROM classes WHERE id = $1 AND school_id = $2', [request.params.classId, request.user.schoolId]);
      if (!exists.rowCount) return safeError(reply, 404, 'Class was not found in this school.', 'CLASS_NOT_FOUND');
      return { classId: request.params.classId, levelId: null, subjects: [] };
    }
    return { classId: result.rows[0].classId, levelId: result.rows[0].levelId,
      levelName: result.rows[0].levelName, stage: result.rows[0].stage,
      pathwayId: result.rows[0].pathwayId, pathwayCode: result.rows[0].pathwayCode,
      subjects: result.rows.map(({ classId, grade, levelId, levelName, stage, pathwayId, pathwayCode, ...subject }) => subject) };
  });

  app.get(`${apiPrefix}/admin/teacher-subject-assignments`, {
    preHandler: [authenticate, adminOnly]
  }, async (request) => {
    const result = await pool.query(
      `SELECT a.id, a.class_id AS "classId", c.name AS "className",
              a.teacher_id AS "teacherId", u.display_name AS "teacherName",
              a.subject_code AS "subjectCode", a.subject_name AS "subjectName",
              a.created_at AS "createdAt"
       FROM teacher_subject_assignments a
       JOIN classes c ON c.id = a.class_id AND c.school_id = a.school_id
       JOIN users u ON u.id = a.teacher_id AND u.school_id = a.school_id
       WHERE a.school_id = $1 ORDER BY c.name, a.subject_name`,
      [request.user.schoolId]
    );
    return { assignments: result.rows };
  });

  app.post(`${apiPrefix}/admin/teacher-subject-assignments`, {
    preHandler: [authenticate, adminOnly],
    schema: { body: { type: 'object', required: ['classId', 'teacherId', 'subjectId'], additionalProperties: false,
      properties: { classId: { type: 'string', format: 'uuid' }, teacherId: { type: 'string', format: 'uuid' },
        subjectId: { type: 'string', format: 'uuid' } } } }
  }, async (request, reply) => {
    const { classId, teacherId, subjectId } = request.body;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const teacher = await client.query(
        `SELECT id FROM users WHERE id = $1 AND school_id = $2 AND role = 'teacher' AND is_active = true FOR SHARE`,
        [teacherId, request.user.schoolId]);
      if (!teacher.rowCount) {
        await client.query('ROLLBACK');
        return safeError(reply, 400, 'Select an active teacher from this school.', 'INVALID_TEACHER');
      }
      const schoolClass = await client.query(
        `SELECT c.id, c.grade, c.curriculum_level_id AS "levelId", c.curriculum_pathway_id AS "pathwayId",
                l.stage, l.framework_id AS "frameworkId"
         FROM classes c LEFT JOIN curriculum_levels l ON l.id = c.curriculum_level_id
         WHERE c.id = $1 AND c.school_id = $2 FOR UPDATE OF c`,
        [classId, request.user.schoolId]);
      if (!schoolClass.rowCount) {
        await client.query('ROLLBACK');
        return safeError(reply, 400, 'Select a class belonging to this school.', 'INVALID_CLASS');
      }
      let classLevel = schoolClass.rows[0];
      if (!classLevel.levelId) {
        const resolved = await client.query(
          `SELECT l.id, l.stage, l.framework_id AS "frameworkId"
           FROM curriculum_levels l JOIN curriculum_frameworks f ON f.id = l.framework_id
           WHERE f.code = 'KE-CBC-CBE' AND lower(trim(l.name)) = lower(trim($1))`,
          [classLevel.grade]);
        if (!resolved.rowCount) {
          await client.query('ROLLBACK');
          return safeError(reply, 400, 'This class grade is not mapped to a KICD curriculum level.', 'CLASS_GRADE_UNMAPPED');
        }
        classLevel = { ...classLevel, levelId: resolved.rows[0].id, stage: resolved.rows[0].stage, frameworkId: resolved.rows[0].frameworkId };
        await client.query('UPDATE classes SET curriculum_level_id = $1 WHERE id = $2 AND school_id = $3',
          [classLevel.levelId, classId, request.user.schoolId]);
      }
      const offering = await client.query(
        `SELECT s.id AS "subjectId", s.code AS "subjectCode", s.name AS "subjectName",
                ls.offering_type AS "offeringType", ls.official_design_url AS "officialDesignUrl",
                ls.source_locator AS "sourceLocator", ls.catalogue_version AS "catalogueVersion",
                COALESCE(array_agg(DISTINCT sp.id) FILTER (WHERE sp.id IS NOT NULL), ARRAY[]::uuid[]) AS "pathwayIds"
         FROM curriculum_level_subjects ls
         JOIN curriculum_subjects s ON s.id = ls.subject_id
         LEFT JOIN curriculum_subject_pathways csp ON csp.subject_id = s.id
         LEFT JOIN curriculum_pathways sp ON sp.id = csp.pathway_id
         WHERE ls.level_id = $1 AND s.id = $2 AND ls.catalogue_status = 'verified'
         GROUP BY s.id, s.code, s.name, ls.offering_type, ls.official_design_url, ls.source_locator, ls.catalogue_version`,
        [classLevel.levelId, subjectId]);
      if (!offering.rowCount) {
        await client.query('ROLLBACK');
        return safeError(reply, 400, 'That subject is not a verified KICD offering for this class grade.', 'SUBJECT_NOT_OFFERED_FOR_GRADE');
      }
      const selected = offering.rows[0];
      if (classLevel.stage === 'senior-school' && ['core_choice', 'pathway_elective'].includes(selected.offeringType) &&
          (!classLevel.pathwayId || !selected.pathwayIds.includes(classLevel.pathwayId))) {
        await client.query('ROLLBACK');
        return safeError(reply, 400, 'Select a class pathway that includes this Senior School subject before allocating it.', 'PATHWAY_SUBJECT_MISMATCH');
      }
      const id = randomUUID();
      const result = await client.query(
        `INSERT INTO teacher_subject_assignments
           (id, school_id, class_id, teacher_id, level_id, subject_id, subject_code, subject_name, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, class_id AS "classId", teacher_id AS "teacherId", level_id AS "levelId",
           subject_id AS "subjectId", subject_code AS "subjectCode", subject_name AS "subjectName"`,
        [id, request.user.schoolId, classId, teacherId, classLevel.levelId, subjectId,
          selected.subjectCode, selected.subjectName, request.user.sub]);
      await audit(client, { schoolId: request.user.schoolId, actorId: request.user.sub, type: 'teacher_subject_assignment.created',
        entityType: 'teacher_subject_assignment', entityId: id, details: { classId, teacherId, subjectId, levelId: classLevel.levelId, subjectCode: selected.subjectCode } });
      await client.query('COMMIT');
      return reply.code(201).send({ assignment: result.rows[0] });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error.code === '23505') return safeError(reply, 409, 'That subject is already allocated to this class.', 'SUBJECT_ALREADY_ALLOCATED');
      if (error.code === '23503' || error.code === '23514') return safeError(reply, 400, 'The class and subject must match a verified KICD grade-level offering.', 'INVALID_CURRICULUM_ALLOCATION');
      throw error;
    } finally { client.release(); }
  });

    app.get(`${apiPrefix}/admin/timetable`, {
    preHandler: [authenticate, adminOnly],
    schema: { querystring: { type: 'object', required: ['termId'], additionalProperties: false,
      properties: { termId: { type: 'string', format: 'uuid' }, classId: { type: 'string', format: 'uuid' } } } }
  }, async (request) => {
    const result = await pool.query(`SELECT t.id, t.term_id AS "termId", t.class_id AS "classId", c.name AS "className",
      t.teacher_id AS "teacherId", u.display_name AS "teacherName", a.subject_code AS "subjectCode", a.subject_name AS "subjectName",
      t.weekday, t.period_number AS "periodNumber", to_char(t.starts_at, 'HH24:MI') AS "startsAt",
      to_char(t.ends_at, 'HH24:MI') AS "endsAt", t.room
      FROM timetable_entries t JOIN classes c ON c.id = t.class_id AND c.school_id = t.school_id
      JOIN users u ON u.id = t.teacher_id AND u.school_id = t.school_id
      JOIN teacher_subject_assignments a ON a.id = t.assignment_id AND a.school_id = t.school_id
      WHERE t.school_id = $1 AND t.term_id = $2 AND ($3::uuid IS NULL OR t.class_id = $3)
      ORDER BY t.weekday, t.period_number, c.name`, [request.user.schoolId, request.query.termId, request.query.classId ?? null]);
    return { entries: result.rows };
  });

  app.post(`${apiPrefix}/admin/timetable`, {
    preHandler: [authenticate, adminOnly],
    schema: { body: { type: 'object', required: ['termId', 'assignmentId', 'weekday', 'periodNumber', 'startsAt', 'endsAt'], additionalProperties: false,
      properties: { termId: { type: 'string', format: 'uuid' }, assignmentId: { type: 'string', format: 'uuid' },
        weekday: { type: 'integer', minimum: 1, maximum: 7 }, periodNumber: { type: 'integer', minimum: 1, maximum: 16 },
        startsAt: { type: 'string', minLength: 5, maxLength: 5 }, endsAt: { type: 'string', minLength: 5, maxLength: 5 },
        room: { type: 'string', maxLength: 80 } } } }
  }, async (request, reply) => {
    const { termId, assignmentId, weekday, periodNumber, startsAt, endsAt, room } = request.body;
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(startsAt) || !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(endsAt) || endsAt <= startsAt)
      return safeError(reply, 400, 'Enter a valid period time range with the end after the start.', 'INVALID_PERIOD_TIME');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [request.user.schoolId + ':' + termId + ':' + weekday]);
      const assignment = await client.query(
        'SELECT class_id, teacher_id FROM teacher_subject_assignments WHERE id = $1 AND school_id = $2 FOR SHARE',
        [assignmentId, request.user.schoolId]);
      if (!assignment.rowCount) {
        await client.query('ROLLBACK');
        return safeError(reply, 400, 'Choose a teacher/subject allocation from this school.', 'INVALID_ASSIGNMENT');
      }
      const term = await client.query(
        `SELECT id FROM school_terms WHERE id = $1 AND school_id = $2 AND status <> 'closed' FOR SHARE`,
        [termId, request.user.schoolId]);
      if (!term.rowCount) {
        await client.query('ROLLBACK');
        return safeError(reply, 400, 'Choose an open academic term from this school.', 'INVALID_TERM');
      }
      const overlap = await client.query(
        `SELECT id FROM timetable_entries
         WHERE school_id = $1 AND term_id = $2 AND weekday = $3
           AND (class_id = $4 OR teacher_id = $5)
           AND starts_at < $7::time AND ends_at > $6::time
         LIMIT 1`,
        [request.user.schoolId, termId, weekday, assignment.rows[0].class_id, assignment.rows[0].teacher_id, startsAt, endsAt]);
      if (overlap.rowCount) {
        await client.query('ROLLBACK');
        return safeError(reply, 409, 'The class or teacher already has a period overlapping that time.', 'TIMETABLE_TIME_OVERLAP');
      }
      const id = randomUUID();
      const result = await client.query(
        `INSERT INTO timetable_entries (id, school_id, term_id, assignment_id, class_id, teacher_id, weekday, period_number, starts_at, ends_at, room, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::time, $10::time, $11, $12)
         RETURNING id, term_id AS "termId", class_id AS "classId", teacher_id AS "teacherId", weekday, period_number AS "periodNumber",
         to_char(starts_at, 'HH24:MI') AS "startsAt", to_char(ends_at, 'HH24:MI') AS "endsAt", room`,
        [id, request.user.schoolId, termId, assignmentId, assignment.rows[0].class_id, assignment.rows[0].teacher_id, weekday, periodNumber, startsAt, endsAt, room ?? null, request.user.sub]);
      await audit(client, { schoolId: request.user.schoolId, actorId: request.user.sub, type: 'timetable_entry.created',
        entityType: 'timetable_entry', entityId: id, details: { termId, assignmentId, weekday, periodNumber } });
      await client.query('COMMIT');
      return reply.code(201).send({ entry: result.rows[0] });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error.code === '23505') return safeError(reply, 409, 'The class or teacher already has a timetable entry in that period.', 'TIMETABLE_CONFLICT');
      throw error;
    } finally { client.release(); }
  });

    app.get(`${apiPrefix}/teacher/timetable`, {
    preHandler: [authenticate, teacherOnly]
  }, async (request) => {
    const result = await pool.query(
      `SELECT t.id, c.name AS "className", a.subject_name AS "subjectName",
              t.weekday, t.period_number AS "periodNumber",
              to_char(t.starts_at, 'HH24:MI') AS "startsAt",
              to_char(t.ends_at, 'HH24:MI') AS "endsAt", t.room
       FROM timetable_entries t
       JOIN teacher_subject_assignments a ON a.id = t.assignment_id AND a.school_id = t.school_id
       JOIN classes c ON c.id = t.class_id AND c.school_id = t.school_id
       JOIN school_terms term ON term.id = t.term_id AND term.school_id = t.school_id
       WHERE t.school_id = $1 AND t.teacher_id = $2 AND term.status = 'active'
         AND CURRENT_DATE BETWEEN term.start_date AND term.end_date
       ORDER BY t.weekday, t.period_number`,
      [request.user.schoolId, request.user.sub]
    );
    return { entries: result.rows };
  });

  app.get(`${apiPrefix}/student/timetable`, {
    preHandler: [authenticate, studentOnly]
  }, async (request) => {
    const result = await pool.query(
      `SELECT t.id, a.subject_name AS "subjectName", u.display_name AS "teacherName",
              t.weekday, t.period_number AS "periodNumber",
              to_char(t.starts_at, 'HH24:MI') AS "startsAt",
              to_char(t.ends_at, 'HH24:MI') AS "endsAt", t.room
       FROM timetable_entries t
       JOIN teacher_subject_assignments a ON a.id = t.assignment_id AND a.school_id = t.school_id
       JOIN users u ON u.id = t.teacher_id AND u.school_id = t.school_id
       JOIN school_terms term ON term.id = t.term_id AND term.school_id = t.school_id
       WHERE t.school_id = $1 AND t.class_id = $2 AND term.status = 'active'
         AND CURRENT_DATE BETWEEN term.start_date AND term.end_date
       ORDER BY t.weekday, t.period_number`,
      [request.user.schoolId, request.user.classId]
    );
    return { entries: result.rows };
  });

  app.patch(`${apiPrefix}/admin/curriculum/sources/:sourceId/rights`, {
    preHandler: [authenticate, adminOnly, curriculumReviewerOnly],
    schema: { params: { type: 'object', required: ['sourceId'], properties: { sourceId: { type: 'string', format: 'uuid' } } },
      body: { type: 'object', required: ['licenseStatus', 'evidenceUrl', 'notes'], additionalProperties: false, properties: {
        licenseStatus: { type: 'string', enum: ['unknown', 'public_metadata_only', 'open_license', 'permission_required'] },
        evidenceUrl: { type: 'string', format: 'uri', maxLength: 1000 }, notes: { type: 'string', minLength: 20, maxLength: 3000 } } } }
  }, async (request, reply) => {
    let evidence;
    try { evidence = new URL(request.body.evidenceUrl); } catch { return safeError(reply, 400, 'Provide a valid rights-evidence URL.', 'INVALID_RIGHTS_EVIDENCE'); }
    if (evidence.protocol !== 'https:') return safeError(reply, 400, 'Rights evidence must use HTTPS.', 'INVALID_RIGHTS_EVIDENCE');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const source = await client.query('SELECT id FROM curriculum_sources WHERE id = $1 FOR UPDATE', [request.params.sourceId]);
      if (!source.rowCount) { await client.query('ROLLBACK'); return safeError(reply, 404, 'Curriculum source was not found.', 'SOURCE_NOT_FOUND'); }
      const decision = request.body.licenseStatus === 'open_license' ? 'approved' : request.body.licenseStatus === 'permission_required' ? 'rejected' : 'changes_requested';
      await client.query(`UPDATE curriculum_sources SET license_status = $1,
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('rightsReview', jsonb_build_object(
          'evidenceUrl', $2::text, 'notes', $3::text, 'reviewerId', $4::text, 'reviewedAt', now())), updated_at = now()
        WHERE id = $5`, [request.body.licenseStatus, evidence.href, request.body.notes, request.user.sub, request.params.sourceId]);
      await client.query('UPDATE curriculum_documents SET rights_status = $1, updated_at = now() WHERE source_id = $2',
        [request.body.licenseStatus === 'public_metadata_only' ? 'metadata_only' : request.body.licenseStatus, request.params.sourceId]);
      if (request.body.licenseStatus !== 'open_license') {
        const approved = await client.query(
          "SELECT id FROM curriculum_import_batches WHERE source_id = $1 AND status = 'approved' FOR UPDATE",
          [request.params.sourceId]
        );
        const batchIds = approved.rows.map((row) => row.id);
        if (batchIds.length) {
          await client.query("UPDATE curriculum_topics SET status = 'draft' WHERE import_batch_id = ANY($1::uuid[])", [batchIds]);
          await client.query("UPDATE curriculum_outcomes SET status = 'draft' WHERE import_batch_id = ANY($1::uuid[])", [batchIds]);
          await client.query("UPDATE curriculum_learning_experiences SET status = 'draft' WHERE import_batch_id = ANY($1::uuid[])", [batchIds]);
          await client.query("UPDATE curriculum_assessment_rubrics SET status = 'draft' WHERE import_batch_id = ANY($1::uuid[])", [batchIds]);
          await client.query("UPDATE curriculum_import_batches SET status = 'needs_review', completed_at = NULL WHERE id = ANY($1::uuid[])", [batchIds]);
        }
      }
      await client.query('INSERT INTO curriculum_reviews (id, source_id, reviewer_id, decision, notes) VALUES ($1, $2, $3, $4, $5)',
        [randomUUID(), request.params.sourceId, request.user.sub, decision, `${request.body.notes}\nEvidence: ${evidence.href}`]);
      await client.query('COMMIT');
      return { sourceId: request.params.sourceId, licenseStatus: request.body.licenseStatus, rightsEvidenceUrl: evidence.href };
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    finally { client.release(); }
  });
  app.get(`${apiPrefix}/admin/curriculum/review-queue`, { preHandler: [authenticate, adminOnly, curriculumReviewerOnly] }, async () => {
    const [documents, batches] = await Promise.all([
      pool.query(`SELECT d.id, d.source_id AS "sourceId", d.title, d.canonical_url AS "canonicalUrl", d.source_version AS "sourceVersion",
        d.acquisition_status AS "acquisitionStatus", d.extraction_status AS "extractionStatus", d.review_status AS "reviewStatus",
        d.rights_status AS "rightsStatus", d.byte_size AS "byteSize", d.checksum_sha256 AS "checksumSha256", d.warnings,
        l.name AS "levelName", s.name AS "subjectName", src.title AS "sourceTitle"
        FROM curriculum_documents d JOIN curriculum_sources src ON src.id = d.source_id
        LEFT JOIN curriculum_levels l ON l.id = d.level_id LEFT JOIN curriculum_subjects s ON s.id = d.subject_id
        WHERE d.acquisition_status = 'acquired' AND d.extraction_status IN ('extracted', 'review_required')
          AND (d.review_status IN ('pending', 'changes_requested') OR EXISTS (
            SELECT 1 FROM curriculum_import_batches waiting WHERE waiting.document_id = d.id AND waiting.status = 'needs_review'))
        ORDER BY d.created_at DESC LIMIT 100`),
      pool.query(`SELECT b.id, b.source_id AS "sourceId", b.document_id AS "documentId", b.source_sha256 AS "sourceSha256",
        b.source_version AS "sourceVersion", b.parser_version AS "parserVersion", b.status, b.record_counts AS "recordCounts",
        b.warnings, src.title AS "sourceTitle", d.title AS "documentTitle", d.rights_status AS "rightsStatus",
        d.review_status AS "documentReviewStatus"
        FROM curriculum_import_batches b JOIN curriculum_sources src ON src.id = b.source_id
        LEFT JOIN curriculum_documents d ON d.id = b.document_id WHERE b.status = 'needs_review'
        ORDER BY b.created_at DESC LIMIT 100`)
    ]);
    return { documents: documents.rows, batches: batches.rows };
  });

  app.get(`${apiPrefix}/admin/curriculum/documents/:documentId/preview`, {
    preHandler: [authenticate, adminOnly, curriculumReviewerOnly],
    schema: { params: { type: 'object', required: ['documentId'], properties: { documentId: { type: 'string', format: 'uuid' } } } }
  }, async (request, reply) => {
    const found = await pool.query('SELECT id, title, extracted_text_key AS "textKey" FROM curriculum_documents WHERE id = $1', [request.params.documentId]);
    if (!found.rowCount) return safeError(reply, 404, 'Curriculum document was not found.', 'DOCUMENT_NOT_FOUND');
    const expectedKey = `${request.params.documentId}.extracted.txt`;
    if (found.rows[0].textKey !== expectedKey) return safeError(reply, 409, 'This document has no valid extracted text preview.', 'EXTRACTION_NOT_READY');
    const storageDir = resolve(process.env.CURRICULUM_STORAGE_DIR || '.data/curriculum');
    const path = join(storageDir, expectedKey);
    const info = await stat(path).catch(() => null);
    if (!info || info.size > 5 * 1024 * 1024) return safeError(reply, 404, 'The extracted text file is unavailable or exceeds the preview limit.', 'PREVIEW_UNAVAILABLE');
    const content = await readFile(path, 'utf8');
    return { documentId: found.rows[0].id, title: found.rows[0].title, text: content.slice(0, 150000), truncated: content.length > 150000 };
  });

  app.post(`${apiPrefix}/admin/curriculum/documents/:documentId/review`, {
    preHandler: [authenticate, adminOnly, curriculumReviewerOnly],
    schema: { params: { type: 'object', required: ['documentId'], properties: { documentId: { type: 'string', format: 'uuid' } } },
      body: { type: 'object', required: ['decision'], additionalProperties: false, properties: { decision: { type: 'string', enum: ['approved', 'rejected', 'changes_requested'] }, notes: { type: 'string', maxLength: 3000 } } } }
  }, async (request, reply) => {
    const doc = await pool.query('SELECT id, acquisition_status, extraction_status FROM curriculum_documents WHERE id = $1', [request.params.documentId]);
    if (!doc.rowCount) return safeError(reply, 404, 'Curriculum document was not found.', 'DOCUMENT_NOT_FOUND');
    if (request.body.decision === 'approved' && (doc.rows[0].acquisition_status !== 'acquired' || doc.rows[0].extraction_status !== 'extracted'))
      return safeError(reply, 409, 'Only acquired documents with a complete extraction can be approved for structured review.', 'DOCUMENT_NOT_READY');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE curriculum_documents SET review_status = $1, reviewed_by = $2, reviewed_at = now(), updated_at = now() WHERE id = $3', [request.body.decision, request.user.sub, request.params.documentId]);
      await client.query('INSERT INTO curriculum_reviews (id, document_id, reviewer_id, decision, notes) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), request.params.documentId, request.user.sub, request.body.decision, request.body.notes ?? '']);
      await client.query('COMMIT');
      return { documentId: request.params.documentId, reviewStatus: request.body.decision };
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    finally { client.release(); }
  });

  app.post(`${apiPrefix}/admin/curriculum/import-batches/:batchId/review`, {
    preHandler: [authenticate, adminOnly, curriculumReviewerOnly],
    schema: { params: { type: 'object', required: ['batchId'], properties: { batchId: { type: 'string', format: 'uuid' } } },
      body: { type: 'object', required: ['decision'], additionalProperties: false, properties: { decision: { type: 'string', enum: ['approved', 'rejected', 'changes_requested'] }, notes: { type: 'string', maxLength: 3000 } } } }
  }, async (request, reply) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query(`SELECT b.id, b.source_id, b.document_id, b.status, src.license_status,
        d.review_status AS document_review_status, d.rights_status AS document_rights_status, d.extraction_status
        FROM curriculum_import_batches b JOIN curriculum_sources src ON src.id = b.source_id
        LEFT JOIN curriculum_documents d ON d.id = b.document_id WHERE b.id = $1 FOR UPDATE OF b`, [request.params.batchId]);
      if (!found.rowCount) { await client.query('ROLLBACK'); return safeError(reply, 404, 'Import batch was not found.', 'BATCH_NOT_FOUND'); }
      const batch = found.rows[0];
      if (batch.status !== 'needs_review') { await client.query('ROLLBACK'); return safeError(reply, 409, 'Only batches awaiting review can receive a final decision.', 'BATCH_NOT_REVIEWABLE'); }
      if (request.body.decision === 'approved') {
        if (!batch.document_id || batch.license_status !== 'open_license' || batch.document_rights_status !== 'open_license' || batch.document_review_status !== 'approved' || batch.extraction_status !== 'extracted') {
          await client.query('ROLLBACK');
          return safeError(reply, 409, 'Content cannot be published until it is linked to an acquired, extracted and reviewed document with explicitly verified open reuse rights.', 'CONTENT_RIGHTS_NOT_CLEARED');
        }
        await client.query("UPDATE curriculum_topics SET status = 'published' WHERE import_batch_id = $1", [batch.id]);
        await client.query("UPDATE curriculum_outcomes SET status = 'published' WHERE import_batch_id = $1", [batch.id]);
        await client.query("UPDATE curriculum_learning_experiences SET status = 'published' WHERE import_batch_id = $1", [batch.id]);
        await client.query("UPDATE curriculum_assessment_rubrics SET status = 'published' WHERE import_batch_id = $1", [batch.id]);
        await client.query("UPDATE curriculum_sources SET status = 'approved', updated_at = now() WHERE id = $1", [batch.source_id]);
        await client.query("UPDATE curriculum_import_batches SET status = 'approved', completed_at = now() WHERE id = $1", [batch.id]);
      } else if (request.body.decision === 'rejected') {
        await client.query("UPDATE curriculum_topics SET status = 'draft' WHERE import_batch_id = $1", [batch.id]);
        await client.query("UPDATE curriculum_outcomes SET status = 'rejected' WHERE import_batch_id = $1", [batch.id]);
        await client.query("UPDATE curriculum_learning_experiences SET status = 'rejected' WHERE import_batch_id = $1", [batch.id]);
        await client.query("UPDATE curriculum_assessment_rubrics SET status = 'rejected' WHERE import_batch_id = $1", [batch.id]);
        await client.query("UPDATE curriculum_import_batches SET status = 'rejected', completed_at = now() WHERE id = $1", [batch.id]);
      }
      await client.query('INSERT INTO curriculum_reviews (id, import_batch_id, reviewer_id, decision, notes) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), batch.id, request.user.sub, request.body.decision, request.body.notes ?? '']);
      await client.query('COMMIT');
      return { batchId: batch.id, status: request.body.decision === 'changes_requested' ? 'needs_review' : request.body.decision };
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    finally { client.release(); }
  });
  app.get(`${apiPrefix}/curriculum/sources`, {
    preHandler: [authenticate],
    schema: { querystring: { type: 'object', additionalProperties: false,
      properties: {
        frameworkId: { type: 'string', format: 'uuid' },
        stage: { type: 'string', enum: ['early-years', 'lower-primary', 'upper-primary', 'junior-school', 'senior-school'] }
      } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT s.id, s.framework_id AS "frameworkId", s.stage, s.publisher, s.title,
              s.canonical_url AS "canonicalUrl", s.source_version AS "sourceVersion",
              s.published_at AS "publishedAt", s.retrieved_at AS "retrievedAt",
              s.checksum_sha256 AS "checksumSha256", s.license_status AS "licenseStatus",
              s.attribution, s.status,
              COALESCE(batches.items, '[]'::jsonb) AS "recentImportBatches"
       FROM curriculum_sources s
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(jsonb_build_object(
           'id', b.id, 'status', b.status, 'sourceSha256', b.source_sha256, 'sourceVersion', b.source_version, 'parserVersion', b.parser_version,
           'recordCounts', b.record_counts, 'warnings', b.warnings,
           'startedAt', b.started_at, 'completedAt', b.completed_at
         ) ORDER BY b.created_at DESC) AS items
         FROM (
           SELECT * FROM curriculum_import_batches WHERE source_id = s.id
           ORDER BY created_at DESC LIMIT 5
         ) b
       ) batches ON true
       WHERE ($1::uuid IS NULL OR s.framework_id = $1)
         AND ($2::text IS NULL OR s.stage = $2)
       ORDER BY CASE s.stage WHEN 'early-years' THEN 1 WHEN 'lower-primary' THEN 2
         WHEN 'upper-primary' THEN 3 WHEN 'junior-school' THEN 4 ELSE 5 END, s.title`,
      [request.query.frameworkId ?? null, request.query.stage ?? null]
    );
    return { sources: result.rows };
  });

  app.get(`${apiPrefix}/curriculum/frameworks`, { preHandler: [authenticate] }, async () => {
    const result = await pool.query(
      `SELECT id, code, name, jurisdiction, version, status
       FROM curriculum_frameworks WHERE status = 'active' ORDER BY name`
    );
    return { frameworks: result.rows };
  });

  app.get(`${apiPrefix}/curriculum/levels`, {
    preHandler: [authenticate],
    schema: { querystring: { type: 'object', required: ['frameworkId'], additionalProperties: false,
      properties: { frameworkId: { type: 'string', format: 'uuid' } } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT id, framework_id AS "frameworkId", code, name, sequence, stage, description
       FROM curriculum_levels WHERE framework_id = $1 ORDER BY sequence`,
      [request.query.frameworkId]
    );
    return { levels: result.rows };
  });

  app.get(`${apiPrefix}/curriculum/subjects`, {
    preHandler: [authenticate],
    schema: { querystring: { type: 'object', required: ['frameworkId', 'levelId'], additionalProperties: false,
      properties: {
        frameworkId: { type: 'string', format: 'uuid' },
        levelId: { type: 'string', format: 'uuid' }
      } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT (cls.level_id::text || ':' || cs.id::text) AS id,
              cs.id AS "subjectId", cls.level_id AS "levelId",
              cs.framework_id AS "frameworkId", cs.code, cs.name, cs.category, cs.description,
              cls.offering_type AS "offeringType", cls.official_design_url AS "officialDesignUrl",
              cls.notes,
              COALESCE(array_agg(DISTINCT CASE WHEN cl.stage = 'senior-school' THEN cp.code END) FILTER (WHERE cl.stage = 'senior-school' AND cp.code IS NOT NULL), ARRAY[]::text[]) AS pathways
       FROM curriculum_level_subjects cls
       JOIN curriculum_levels cl ON cl.id = cls.level_id
       JOIN curriculum_subjects cs ON cs.id = cls.subject_id
       LEFT JOIN curriculum_subject_pathways csp ON csp.subject_id = cs.id
       LEFT JOIN curriculum_pathways cp ON cp.id = csp.pathway_id
       WHERE cs.framework_id = $1 AND cls.level_id = $2
       GROUP BY cls.level_id, cl.stage, cs.id, cs.framework_id, cs.code, cs.name, cs.category, cs.description,
                cls.offering_type, cls.official_design_url, cls.notes
       ORDER BY cls.offering_type, cs.sequence, cs.name`,
      [request.query.frameworkId, request.query.levelId]
    );
    return { subjects: result.rows };
  });

  app.get(`${apiPrefix}/curriculum/topics`, {
    preHandler: [authenticate],
    schema: { querystring: { type: 'object', required: ['levelId', 'subjectId'], additionalProperties: false,
      properties: {
        levelId: { type: 'string', format: 'uuid' },
        subjectId: { type: 'string', format: 'uuid' }
      } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT id, level_id AS "levelId", subject_id AS "subjectId", code, title, description, sequence, status,
              source_id AS "sourceId", source_locator AS "sourceLocator", source_version AS "sourceVersion"
       FROM curriculum_topics WHERE level_id = $1 AND subject_id = $2 AND status IN ('reviewed', 'published') ORDER BY sequence`,
      [request.query.levelId, request.query.subjectId]
    );
    return { topics: result.rows };
  });


  app.get(`${apiPrefix}/curriculum/topics/:topicId/learning-experiences`, {
    preHandler: [authenticate],
    schema: { params: { type: 'object', required: ['topicId'], properties: { topicId: { type: 'string', format: 'uuid' } } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT e.id, e.topic_id AS "topicId", e.code, e.description, e.sequence,
              e.source_id AS "sourceId", e.source_locator AS "sourceLocator", e.source_version AS "sourceVersion"
       FROM curriculum_learning_experiences e
       JOIN curriculum_topics t ON t.id = e.topic_id
       WHERE e.topic_id = $1 AND e.status IN ('approved', 'published')
         AND t.status IN ('reviewed', 'published')
       ORDER BY e.sequence`,
      [request.params.topicId]
    );
    return { learningExperiences: result.rows };
  });

  app.get(`${apiPrefix}/curriculum/topics/:topicId/assessment-rubrics`, {
    preHandler: [authenticate],
    schema: { params: { type: 'object', required: ['topicId'], properties: { topicId: { type: 'string', format: 'uuid' } } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT r.id, r.topic_id AS "topicId", r.code, r.criteria,
              r.performance_levels AS "performanceLevels", r.sequence,
              r.source_id AS "sourceId", r.source_locator AS "sourceLocator", r.source_version AS "sourceVersion"
       FROM curriculum_assessment_rubrics r
       JOIN curriculum_topics t ON t.id = r.topic_id
       WHERE r.topic_id = $1 AND r.status IN ('approved', 'published')
         AND t.status IN ('approved', 'published')
       ORDER BY r.sequence`,
      [request.params.topicId]
    );
    return { assessmentRubrics: result.rows };
  });

  app.get(`${apiPrefix}/curriculum/topics/:topicId/outcomes`, {
    preHandler: [authenticate],
    schema: { params: { type: 'object', required: ['topicId'], properties: { topicId: { type: 'string', format: 'uuid' } } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT o.id, o.topic_id AS "topicId", o.code, o.description, o.sequence,
              o.source_id AS "sourceId", o.source_locator AS "sourceLocator", o.source_version AS "sourceVersion"
       FROM curriculum_outcomes o JOIN curriculum_topics t ON t.id = o.topic_id
       WHERE o.topic_id = $1 AND o.status IN ('approved', 'published') AND t.status IN ('reviewed', 'published')
       ORDER BY o.sequence`,
      [request.params.topicId]
    );
    return { outcomes: result.rows };
  });

  app.get(`${apiPrefix}/admin/academic-years`, { preHandler: [authenticate, adminOnly] }, async (request) => {
    const result = await pool.query(
      `SELECT id, name, to_char(start_date, 'YYYY-MM-DD') AS "startDate", to_char(end_date, 'YYYY-MM-DD') AS "endDate", status,
              created_at AS "createdAt"
       FROM academic_years WHERE school_id = $1
       ORDER BY start_date DESC, name`,
      [request.user.schoolId]
    );
    return { academicYears: result.rows };
  });

  app.post(`${apiPrefix}/admin/academic-years`, {
    preHandler: [authenticate, adminOnly],
    schema: { body: { type: 'object', required: ['name', 'startDate', 'endDate'], additionalProperties: false,
      properties: {
        name: { type: 'string', minLength: 2, maxLength: 100 },
        startDate: { type: 'string', format: 'date' },
        endDate: { type: 'string', format: 'date' },
        status: { type: 'string', enum: ['planned', 'active', 'closed'] }
      } } }
  }, async (request, reply) => {
    const { name, startDate, endDate } = request.body;
    const status = request.body.status ?? 'planned';
    if (endDate < startDate) return safeError(reply, 400, 'Academic year end date must not precede its start date.', 'INVALID_DATE_RANGE');
    const id = randomUUID();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `INSERT INTO academic_years (id, school_id, name, start_date, end_date, status)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, name, to_char(start_date, 'YYYY-MM-DD') AS "startDate", to_char(end_date, 'YYYY-MM-DD') AS "endDate", status`,
        [id, request.user.schoolId, name.trim(), startDate, endDate, status]
      );
      await audit(client, { schoolId: request.user.schoolId, actorId: request.user.sub,
        type: 'academic_year.created', entityType: 'academic_year', entityId: id, details: { name: name.trim(), status } });
      await client.query('COMMIT');
      return reply.code(201).send({ academicYear: result.rows[0] });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error.code === '23505') return safeError(reply, 409,
        status === 'active' ? 'This school already has an active academic year or the year name is already used.' : 'An academic year with that name already exists.',
        'ACADEMIC_YEAR_EXISTS');
      throw error;
    } finally {
      client.release();
    }
  });

  app.get(`${apiPrefix}/admin/academic-years/:academicYearId/terms`, {
    preHandler: [authenticate, adminOnly],
    schema: { params: { type: 'object', required: ['academicYearId'], properties: { academicYearId: { type: 'string', format: 'uuid' } } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT id, academic_year_id AS "academicYearId", name, sequence,
              to_char(start_date, 'YYYY-MM-DD') AS "startDate", to_char(end_date, 'YYYY-MM-DD') AS "endDate", status
       FROM school_terms WHERE school_id = $1 AND academic_year_id = $2
       ORDER BY sequence`,
      [request.user.schoolId, request.params.academicYearId]
    );
    return { terms: result.rows };
  });

  app.post(`${apiPrefix}/admin/academic-years/:academicYearId/terms`, {
    preHandler: [authenticate, adminOnly],
    schema: {
      params: { type: 'object', required: ['academicYearId'], properties: { academicYearId: { type: 'string', format: 'uuid' } } },
      body: { type: 'object', required: ['name', 'sequence', 'startDate', 'endDate'], additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 100 },
          sequence: { type: 'integer', minimum: 1, maximum: 6 },
          startDate: { type: 'string', format: 'date' },
          endDate: { type: 'string', format: 'date' },
          status: { type: 'string', enum: ['planned', 'active', 'closed'] }
        } }
    }
  }, async (request, reply) => {
    const { name, sequence, startDate, endDate } = request.body;
    const status = request.body.status ?? 'planned';
    if (endDate < startDate) return safeError(reply, 400, 'Term end date must not precede its start date.', 'INVALID_DATE_RANGE');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const year = await client.query(
        'SELECT id, start_date, end_date, status FROM academic_years WHERE id = $1 AND school_id = $2 FOR UPDATE',
        [request.params.academicYearId, request.user.schoolId]
      );
      const reject = async (code, message, errorCode) => {
        await client.query('ROLLBACK');
        return safeError(reply, code, message, errorCode);
      };
      if (!year.rowCount) return await reject(404, 'Academic year not found in this school.', 'ACADEMIC_YEAR_NOT_FOUND');
      const yearStart = dateOnly(year.rows[0].start_date);
      const yearEnd = dateOnly(year.rows[0].end_date);
      if (startDate < yearStart || endDate > yearEnd) {
        return await reject(400, 'Term dates must fall within the selected academic year.', 'TERM_OUTSIDE_ACADEMIC_YEAR');
      }
      if (status === 'active' && year.rows[0].status !== 'active') {
        return await reject(409, 'A term can only be active inside an active academic year.', 'ACADEMIC_YEAR_NOT_ACTIVE');
      }
      const overlap = await client.query(
        `SELECT id FROM school_terms
         WHERE school_id = $1 AND academic_year_id = $2
           AND daterange(start_date, end_date, '[]') && daterange($3::date, $4::date, '[]')
         LIMIT 1`,
        [request.user.schoolId, request.params.academicYearId, startDate, endDate]
      );
      if (overlap.rowCount) return await reject(409, 'Term dates overlap an existing term in this academic year.', 'TERM_DATE_OVERLAP');
      const id = randomUUID();
      const result = await client.query(
        `INSERT INTO school_terms (id, school_id, academic_year_id, name, sequence, start_date, end_date, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, academic_year_id AS "academicYearId", name, sequence,
                   to_char(start_date, 'YYYY-MM-DD') AS "startDate", to_char(end_date, 'YYYY-MM-DD') AS "endDate", status`,
        [id, request.user.schoolId, request.params.academicYearId, name.trim(), sequence, startDate, endDate, status]
      );
      await audit(client, { schoolId: request.user.schoolId, actorId: request.user.sub,
        type: 'school_term.created', entityType: 'school_term', entityId: id,
        details: { academicYearId: request.params.academicYearId, sequence, status } });
      await client.query('COMMIT');
      return reply.code(201).send({ term: result.rows[0] });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error.code === '23505') return safeError(reply, 409, 'The term sequence or name is already used in this academic year.', 'TERM_EXISTS');
      throw error;
    } finally {
      client.release();
    }
  });

  app.get(`${apiPrefix}/admin/overview`, { preHandler: [authenticate, adminOnly] }, async (request) => {
    const schoolId = request.user.schoolId;
    const result = await pool.query(
      `SELECT
         (SELECT count(*) FROM classes WHERE school_id = $1) AS classes,
         (SELECT count(*) FROM users WHERE school_id = $1 AND is_active = true) AS users,
         (SELECT count(*) FROM resources WHERE school_id = $1) AS resources,
         (SELECT count(*) FROM assignments WHERE school_id = $1) AS assignments,
         (SELECT count(*) FROM submissions WHERE school_id = $1) AS submissions,
         (SELECT count(*) FROM academic_years WHERE school_id = $1) AS "academicYears",
         (SELECT count(*) FROM school_terms WHERE school_id = $1) AS terms`,
      [schoolId]
    );
    return { overview: Object.fromEntries(Object.entries(result.rows[0]).map(([key, value]) => [key, Number(value)])) };
  });

  app.get(`${apiPrefix}/admin/classes`, { preHandler: [authenticate, adminOnly] }, async (request) => {
    const result = await pool.query(
      `SELECT c.id, c.name, c.grade, c.curriculum_level_id AS "curriculumLevelId",
              l.name AS "curriculumLevelName", c.curriculum_pathway_id AS "pathwayId",
              p.code AS "pathwayCode", c.created_at AS "createdAt"
       FROM classes c
       LEFT JOIN curriculum_levels l ON l.id = c.curriculum_level_id
       LEFT JOIN curriculum_pathways p ON p.id = c.curriculum_pathway_id
       WHERE c.school_id = $1 ORDER BY c.grade, c.name`,
      [request.user.schoolId]
    );
    return { classes: result.rows };
  });

  app.post(`${apiPrefix}/admin/classes`, {
    preHandler: [authenticate, adminOnly],
    schema: { body: { type: 'object', required: ['name', 'grade'], additionalProperties: false,
      properties: { name: { type: 'string', minLength: 1, maxLength: 100 }, grade: { type: 'string', minLength: 1, maxLength: 50 },
        pathwayId: { type: 'string', format: 'uuid' } } } }
  }, async (request, reply) => {
    const { name, grade, pathwayId } = request.body;
    const level = await pool.query(
      `SELECT l.id, l.stage, l.framework_id AS "frameworkId"
       FROM curriculum_levels l JOIN curriculum_frameworks f ON f.id = l.framework_id
       WHERE f.code = 'KE-CBC-CBE' AND f.status = 'active' AND lower(trim(l.name)) = lower(trim($1))`,
      [grade]
    );
    if (!level.rowCount) return safeError(reply, 400, 'Choose a grade that exists in the active KICD curriculum catalogue.', 'INVALID_CURRICULUM_GRADE');
    if (pathwayId && level.rows[0].stage !== 'senior-school')
      return safeError(reply, 400, 'A Senior School pathway can only be assigned to a Senior School class.', 'PATHWAY_NOT_ALLOWED');
    if (pathwayId) {
      const pathway = await pool.query('SELECT id FROM curriculum_pathways WHERE id = $1 AND framework_id = $2', [pathwayId, level.rows[0].frameworkId]);
      if (!pathway.rowCount) return safeError(reply, 400, 'Choose a valid KICD Senior School pathway.', 'INVALID_PATHWAY');
    }
    const id = randomUUID();
    try {
      const result = await pool.query(
        `INSERT INTO classes (id, school_id, name, grade, curriculum_level_id, curriculum_pathway_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, name, grade, curriculum_level_id AS "curriculumLevelId",
           curriculum_pathway_id AS "pathwayId", created_at AS "createdAt"`,
        [id, request.user.schoolId, name.trim(), grade.trim(), level.rows[0].id, pathwayId ?? null]
      );
      return reply.code(201).send({ class: result.rows[0] });
    } catch (error) {
      if (error.code === '23505') return safeError(reply, 409, 'A class with that name already exists in this school.', 'CLASS_EXISTS');
      throw error;
    }
  });

  app.get(`${apiPrefix}/admin/users`, { preHandler: [authenticate, adminOnly] }, async (request) => {
    const result = await pool.query(
      `SELECT u.id, u.display_name AS "displayName", u.email, u.role, u.is_active AS "isActive",
              u.class_id AS "classId", c.name AS "className", u.created_at AS "createdAt"
       FROM users u LEFT JOIN classes c ON c.id = u.class_id AND c.school_id = u.school_id
       WHERE u.school_id = $1 ORDER BY u.role, u.display_name`,
      [request.user.schoolId]
    );
    return { users: result.rows };
  });

  app.post(`${apiPrefix}/admin/users`, {
    preHandler: [authenticate, adminOnly],
    schema: { body: { type: 'object', required: ['displayName', 'email', 'password', 'role'], additionalProperties: false,
      properties: {
        displayName: { type: 'string', minLength: 2, maxLength: 120 },
        email: { type: 'string', minLength: 3, maxLength: 254 },
        password: { type: 'string', minLength: 12, maxLength: 200 },
        role: { type: 'string', enum: ['student', 'teacher', 'admin'] },
        classId: { type: 'string', format: 'uuid' }
      } } }
  }, async (request, reply) => {
    const { displayName, email, password, role } = request.body;
    const classId = request.body.classId ?? null;
    if (role !== 'admin' && !classId) return safeError(reply, 400, 'Students and teachers must be assigned to a class.', 'CLASS_REQUIRED');
    if (role === 'admin' && classId) return safeError(reply, 400, 'School administrator accounts do not belong to a class.', 'ADMIN_CLASS_NOT_ALLOWED');
    if (classId) {
      const classResult = await pool.query(
        'SELECT id FROM classes WHERE id = $1 AND school_id = $2',
        [classId, request.user.schoolId]
      );
      if (!classResult.rowCount) return safeError(reply, 400, 'Choose a class belonging to this school.', 'INVALID_CLASS');
    }
    const id = randomUUID();
    const passwordHash = await bcrypt.hash(password, 12);
    try {
      const result = await pool.query(
        `INSERT INTO users (id, school_id, class_id, display_name, email, password_hash, role)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, display_name AS "displayName", email, role, class_id AS "classId", is_active AS "isActive"`,
        [id, request.user.schoolId, classId, displayName.trim(), email.trim().toLowerCase(), passwordHash, role]
      );
      return reply.code(201).send({ user: result.rows[0] });
    } catch (error) {
      if (error.code === '23505') return safeError(reply, 409, 'An account with that email address already exists.', 'EMAIL_EXISTS');
      throw error;
    }
  });

  app.get(`${apiPrefix}/teacher/resources`, { preHandler: [authenticate, teacherOnly] }, async (request, reply) => {
    if (!request.user.classId) return safeError(reply, 403, 'Teacher account has no assigned class.', 'CLASS_NOT_ASSIGNED');
    const result = await pool.query(
      `SELECT id, title, subject, content, version, is_published AS "isPublished", updated_at AS "updatedAt"
       FROM resources WHERE school_id = $1 AND class_id = $2 ORDER BY updated_at DESC`,
      [request.user.schoolId, request.user.classId]
    );
    return { resources: result.rows };
  });

  app.post(`${apiPrefix}/teacher/resources`, {
    preHandler: [authenticate, teacherOnly],
    schema: { body: { type: 'object', required: ['title', 'subject', 'content'], additionalProperties: false,
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 180 },
        subject: { type: 'string', minLength: 1, maxLength: 80 },
        content: { type: 'string', minLength: 1, maxLength: 100000 },
        isPublished: { type: 'boolean' }
      } } }
  }, async (request, reply) => {
    if (!request.user.classId) return safeError(reply, 403, 'Teacher account has no assigned class.', 'CLASS_NOT_ASSIGNED');
    const id = randomUUID();
    const result = await pool.query(
      `INSERT INTO resources (id, school_id, class_id, title, subject, content, is_published)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, title, subject, content, version, is_published AS "isPublished", updated_at AS "updatedAt"`,
      [id, request.user.schoolId, request.user.classId, request.body.title.trim(),
        request.body.subject.trim(), request.body.content, request.body.isPublished ?? false]
    );
    await audit(pool, { schoolId: request.user.schoolId, actorId: request.user.sub,
      type: 'resource.created', entityType: 'resource', entityId: id,
      details: { subject: request.body.subject.trim(), isPublished: request.body.isPublished ?? false } });
    return reply.code(201).send({ resource: result.rows[0] });
  });

  app.get(`${apiPrefix}/teacher/assignments`, { preHandler: [authenticate, teacherOnly] }, async (request, reply) => {
    if (!request.user.classId) return safeError(reply, 403, 'Teacher account has no assigned class.', 'CLASS_NOT_ASSIGNED');
    const result = await pool.query(
      `SELECT id, title, instructions, due_at AS "dueAt", status, created_at AS "createdAt"
       FROM assignments WHERE school_id = $1 AND class_id = $2 ORDER BY created_at DESC`,
      [request.user.schoolId, request.user.classId]
    );
    return { assignments: result.rows };
  });

  app.post(`${apiPrefix}/teacher/assignments`, {
    preHandler: [authenticate, teacherOnly],
    schema: { body: { type: 'object', required: ['title', 'instructions'], additionalProperties: false,
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 180 },
        instructions: { type: 'string', minLength: 1, maxLength: 10000 },
        dueAt: { type: 'string', format: 'date-time' },
        status: { type: 'string', enum: ['draft', 'published'] }
      } } }
  }, async (request, reply) => {
    if (!request.user.classId) return safeError(reply, 403, 'Teacher account has no assigned class.', 'CLASS_NOT_ASSIGNED');
    const id = randomUUID();
    const result = await pool.query(
      `INSERT INTO assignments (id, school_id, class_id, title, instructions, due_at, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, title, instructions, due_at AS "dueAt", status, created_at AS "createdAt"`,
      [id, request.user.schoolId, request.user.classId, request.body.title.trim(), request.body.instructions,
        request.body.dueAt ?? null, request.body.status ?? 'draft', request.user.sub]
    );
    await audit(pool, { schoolId: request.user.schoolId, actorId: request.user.sub,
      type: 'assignment.created', entityType: 'assignment', entityId: id,
      details: { status: request.body.status ?? 'draft' } });
    return reply.code(201).send({ assignment: result.rows[0] });
  });

  app.setNotFoundHandler((request, reply) => safeError(reply, 404, 'Route not found.', 'NOT_FOUND'));
  app.setErrorHandler((error, request, reply) => {
    request.log.error(error);
    if (error.validation) return safeError(reply, 400, 'Request validation failed.', 'VALIDATION_ERROR');
    return safeError(reply, 500, 'An unexpected server error occurred.', 'INTERNAL_ERROR');
  });
  return app;
}
