import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import bcrypt from 'bcryptjs';
import { createHash, createHmac, randomUUID } from 'node:crypto';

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

export async function buildApp({ pool, jwtSecret, receiptSigningSecret, webOrigin = 'http://localhost:5173' }) {
  if (!pool) throw new Error('A PostgreSQL pool is required.');
  if (!jwtSecret || jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');
  if (!receiptSigningSecret || receiptSigningSecret.length < 32) throw new Error('RECEIPT_SIGNING_SECRET must be at least 32 characters.');

  const app = Fastify({ logger: true, bodyLimit: 1024 * 1024 });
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

  app.get('/health', async () => ({ ok: true, service: 'campusos-api', mode: 'development-demo' }));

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
    schema: { body: { type: 'object', required: ['classId', 'teacherId', 'subjectCode', 'subjectName'], additionalProperties: false,
      properties: {
        classId: { type: 'string', format: 'uuid' },
        teacherId: { type: 'string', format: 'uuid' },
        subjectCode: { type: 'string', minLength: 1, maxLength: 80, pattern: '^[A-Za-z0-9_-]+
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
       FROM curriculum_topics WHERE level_id = $1 AND subject_id = $2 ORDER BY sequence`,
      [request.query.levelId, request.query.subjectId]
    );
    return { topics: result.rows };
  });

  app.get(`${apiPrefix}/curriculum/topics/:topicId/outcomes`, {
    preHandler: [authenticate],
    schema: { params: { type: 'object', required: ['topicId'], properties: { topicId: { type: 'string', format: 'uuid' } } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT id, topic_id AS "topicId", code, description, sequence,
              source_id AS "sourceId", source_locator AS "sourceLocator", source_version AS "sourceVersion"
       FROM curriculum_outcomes WHERE topic_id = $1 ORDER BY sequence`,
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
      `SELECT id, name, grade, created_at AS "createdAt"
       FROM classes WHERE school_id = $1 ORDER BY grade, name`,
      [request.user.schoolId]
    );
    return { classes: result.rows };
  });

  app.post(`${apiPrefix}/admin/classes`, {
    preHandler: [authenticate, adminOnly],
    schema: { body: { type: 'object', required: ['name', 'grade'], additionalProperties: false,
      properties: { name: { type: 'string', minLength: 1, maxLength: 100 }, grade: { type: 'string', minLength: 1, maxLength: 50 } } } }
  }, async (request, reply) => {
    const id = randomUUID();
    try {
      const result = await pool.query(
        `INSERT INTO classes (id, school_id, name, grade)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, grade, created_at AS "createdAt"`,
        [id, request.user.schoolId, request.body.name.trim(), request.body.grade.trim()]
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
 },
        subjectName: { type: 'string', minLength: 1, maxLength: 160 }
      } } }
  }, async (request, reply) => {
    const { classId, teacherId, subjectName } = request.body;
    const subjectCode = request.body.subjectCode.trim().toUpperCase();
    const teacher = await pool.query(
      `SELECT id FROM users WHERE id = $1 AND school_id = $2 AND role = 'teacher' AND is_active = true`,
      [teacherId, request.user.schoolId]
    );
    if (!teacher.rowCount) return safeError(reply, 400, 'Select an active teacher from this school.', 'INVALID_TEACHER');
    const schoolClass = await pool.query(
      'SELECT id FROM classes WHERE id = $1 AND school_id = $2',
      [classId, request.user.schoolId]
    );
    if (!schoolClass.rowCount) return safeError(reply, 400, 'Select a class belonging to this school.', 'INVALID_CLASS');
    const id = randomUUID();
    try {
      const result = await pool.query(
        `INSERT INTO teacher_subject_assignments
           (id, school_id, class_id, teacher_id, subject_code, subject_name, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, class_id AS "classId", teacher_id AS "teacherId",
                   subject_code AS "subjectCode", subject_name AS "subjectName"`,
        [id, request.user.schoolId, classId, teacherId, subjectCode, subjectName.trim(), request.user.sub]
      );
      await audit(pool, { schoolId: request.user.schoolId, actorId: request.user.sub,
        type: 'teacher_subject_assignment.created', entityType: 'teacher_subject_assignment', entityId: id,
        details: { classId, teacherId, subjectCode } });
      return reply.code(201).send({ assignment: result.rows[0] });
    } catch (error) {
      if (error.code === '23505') return safeError(reply, 409, 'That subject is already allocated to this class.', 'SUBJECT_ALREADY_ALLOCATED');
      throw error;
    }
  });

  app.get(`${apiPrefix}/admin/timetable`, {
    preHandler: [authenticate, adminOnly],
    schema: { querystring: { type: 'object', required: ['termId'], additionalProperties: false,
      properties: { termId: { type: 'string', format: 'uuid' }, classId: { type: 'string', format: 'uuid' } } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT t.id, t.term_id AS "termId", t.class_id AS "classId", c.name AS "className",
              t.teacher_id AS "teacherId", u.display_name AS "teacherName",
              a.subject_code AS "subjectCode", a.subject_name AS "subjectName",
              t.weekday, t.period_number AS "periodNumber",
              to_char(t.starts_at, 'HH24:MI') AS "startsAt",
              to_char(t.ends_at, 'HH24:MI') AS "endsAt", t.room
       FROM timetable_entries t
       JOIN classes c ON c.id = t.class_id AND c.school_id = t.school_id
       JOIN users u ON u.id = t.teacher_id AND u.school_id = t.school_id
       JOIN teacher_subject_assignments a ON a.id = t.assignment_id AND a.school_id = t.school_id
       WHERE t.school_id = $1 AND t.term_id = $2 AND ($3::uuid IS NULL OR t.class_id = $3)
       ORDER BY t.weekday, t.period_number, c.name`,
      [request.user.schoolId, request.query.termId, request.query.classId ?? null]
    );
    return { entries: result.rows };
  });

  app.post(`${apiPrefix}/admin/timetable`, {
    preHandler: [authenticate, adminOnly],
    schema: { body: { type: 'object', required: ['termId', 'assignmentId', 'weekday', 'periodNumber', 'startsAt', 'endsAt'], additionalProperties: false,
      properties: {
        termId: { type: 'string', format: 'uuid' },
        assignmentId: { type: 'string', format: 'uuid' },
        weekday: { type: 'integer', minimum: 1, maximum: 7 },
        periodNumber: { type: 'integer', minimum: 1, maximum: 16 },
        startsAt: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d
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
       FROM curriculum_topics WHERE level_id = $1 AND subject_id = $2 ORDER BY sequence`,
      [request.query.levelId, request.query.subjectId]
    );
    return { topics: result.rows };
  });

  app.get(`${apiPrefix}/curriculum/topics/:topicId/outcomes`, {
    preHandler: [authenticate],
    schema: { params: { type: 'object', required: ['topicId'], properties: { topicId: { type: 'string', format: 'uuid' } } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT id, topic_id AS "topicId", code, description, sequence,
              source_id AS "sourceId", source_locator AS "sourceLocator", source_version AS "sourceVersion"
       FROM curriculum_outcomes WHERE topic_id = $1 ORDER BY sequence`,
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
      `SELECT id, name, grade, created_at AS "createdAt"
       FROM classes WHERE school_id = $1 ORDER BY grade, name`,
      [request.user.schoolId]
    );
    return { classes: result.rows };
  });

  app.post(`${apiPrefix}/admin/classes`, {
    preHandler: [authenticate, adminOnly],
    schema: { body: { type: 'object', required: ['name', 'grade'], additionalProperties: false,
      properties: { name: { type: 'string', minLength: 1, maxLength: 100 }, grade: { type: 'string', minLength: 1, maxLength: 50 } } } }
  }, async (request, reply) => {
    const id = randomUUID();
    try {
      const result = await pool.query(
        `INSERT INTO classes (id, school_id, name, grade)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, grade, created_at AS "createdAt"`,
        [id, request.user.schoolId, request.body.name.trim(), request.body.grade.trim()]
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
 },
        endsAt: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d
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
       FROM curriculum_topics WHERE level_id = $1 AND subject_id = $2 ORDER BY sequence`,
      [request.query.levelId, request.query.subjectId]
    );
    return { topics: result.rows };
  });

  app.get(`${apiPrefix}/curriculum/topics/:topicId/outcomes`, {
    preHandler: [authenticate],
    schema: { params: { type: 'object', required: ['topicId'], properties: { topicId: { type: 'string', format: 'uuid' } } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT id, topic_id AS "topicId", code, description, sequence,
              source_id AS "sourceId", source_locator AS "sourceLocator", source_version AS "sourceVersion"
       FROM curriculum_outcomes WHERE topic_id = $1 ORDER BY sequence`,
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
      `SELECT id, name, grade, created_at AS "createdAt"
       FROM classes WHERE school_id = $1 ORDER BY grade, name`,
      [request.user.schoolId]
    );
    return { classes: result.rows };
  });

  app.post(`${apiPrefix}/admin/classes`, {
    preHandler: [authenticate, adminOnly],
    schema: { body: { type: 'object', required: ['name', 'grade'], additionalProperties: false,
      properties: { name: { type: 'string', minLength: 1, maxLength: 100 }, grade: { type: 'string', minLength: 1, maxLength: 50 } } } }
  }, async (request, reply) => {
    const id = randomUUID();
    try {
      const result = await pool.query(
        `INSERT INTO classes (id, school_id, name, grade)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, grade, created_at AS "createdAt"`,
        [id, request.user.schoolId, request.body.name.trim(), request.body.grade.trim()]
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
 },
        room: { type: 'string', maxLength: 80 }
      } } }
  }, async (request, reply) => {
    const { termId, assignmentId, weekday, periodNumber, startsAt, endsAt, room } = request.body;
    if (endsAt <= startsAt) return safeError(reply, 400, 'Period end time must be later than its start time.', 'INVALID_PERIOD_TIME');
    const assignment = await pool.query(
      `SELECT class_id, teacher_id FROM teacher_subject_assignments
       WHERE id = $1 AND school_id = $2`,
      [assignmentId, request.user.schoolId]
    );
    if (!assignment.rowCount) return safeError(reply, 400, 'Choose a teacher/subject allocation from this school.', 'INVALID_ASSIGNMENT');
    const term = await pool.query(
      `SELECT id FROM school_terms WHERE id = $1 AND school_id = $2 AND status <> 'closed'`,
      [termId, request.user.schoolId]
    );
    if (!term.rowCount) return safeError(reply, 400, 'Choose an open academic term from this school.', 'INVALID_TERM');
    const id = randomUUID();
    try {
      const result = await pool.query(
        `INSERT INTO timetable_entries
           (id, school_id, term_id, assignment_id, class_id, teacher_id, weekday,
            period_number, starts_at, ends_at, room, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::time, $10::time, $11, $12)
         RETURNING id, term_id AS "termId", class_id AS "classId", teacher_id AS "teacherId",
                   weekday, period_number AS "periodNumber",
                   to_char(starts_at, 'HH24:MI') AS "startsAt",
                   to_char(ends_at, 'HH24:MI') AS "endsAt", room`,
        [id, request.user.schoolId, termId, assignmentId, assignment.rows[0].class_id,
          assignment.rows[0].teacher_id, weekday, periodNumber, startsAt, endsAt, room ?? null, request.user.sub]
      );
      await audit(pool, { schoolId: request.user.schoolId, actorId: request.user.sub,
        type: 'timetable_entry.created', entityType: 'timetable_entry', entityId: id,
        details: { termId, assignmentId, weekday, periodNumber } });
      return reply.code(201).send({ entry: result.rows[0] });
    } catch (error) {
      if (error.code === '23505') return safeError(reply, 409,
        'The class or teacher already has a timetable entry in that period.', 'TIMETABLE_CONFLICT');
      throw error;
    }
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
       FROM curriculum_topics WHERE level_id = $1 AND subject_id = $2 ORDER BY sequence`,
      [request.query.levelId, request.query.subjectId]
    );
    return { topics: result.rows };
  });

  app.get(`${apiPrefix}/curriculum/topics/:topicId/outcomes`, {
    preHandler: [authenticate],
    schema: { params: { type: 'object', required: ['topicId'], properties: { topicId: { type: 'string', format: 'uuid' } } } }
  }, async (request) => {
    const result = await pool.query(
      `SELECT id, topic_id AS "topicId", code, description, sequence,
              source_id AS "sourceId", source_locator AS "sourceLocator", source_version AS "sourceVersion"
       FROM curriculum_outcomes WHERE topic_id = $1 ORDER BY sequence`,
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
      `SELECT id, name, grade, created_at AS "createdAt"
       FROM classes WHERE school_id = $1 ORDER BY grade, name`,
      [request.user.schoolId]
    );
    return { classes: result.rows };
  });

  app.post(`${apiPrefix}/admin/classes`, {
    preHandler: [authenticate, adminOnly],
    schema: { body: { type: 'object', required: ['name', 'grade'], additionalProperties: false,
      properties: { name: { type: 'string', minLength: 1, maxLength: 100 }, grade: { type: 'string', minLength: 1, maxLength: 50 } } } }
  }, async (request, reply) => {
    const id = randomUUID();
    try {
      const result = await pool.query(
        `INSERT INTO classes (id, school_id, name, grade)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, grade, created_at AS "createdAt"`,
        [id, request.user.schoolId, request.body.name.trim(), request.body.grade.trim()]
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
