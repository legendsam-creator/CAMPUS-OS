import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import bcrypt from 'bcryptjs';
import { createHash, createHmac } from 'node:crypto';

const apiPrefix = '/api/v1';

function safeError(reply, status, message, code) {
  return reply.code(status).send({ error: { code, message } });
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

  app.setNotFoundHandler((request, reply) => safeError(reply, 404, 'Route not found.', 'NOT_FOUND'));
  app.setErrorHandler((error, request, reply) => {
    request.log.error(error);
    if (error.validation) return safeError(reply, 400, 'Request validation failed.', 'VALIDATION_ERROR');
    return safeError(reply, 500, 'An unexpected server error occurred.', 'INTERNAL_ERROR');
  });
  return app;
}
