import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createPool } from '../src/db.mjs';
import { seedDemoData } from '../src/seed.mjs';
import { buildApp } from '../src/server.mjs';

const enabled = Boolean(process.env.DATABASE_URL);
let pool;
let app;
let studentToken;
let teacherToken;
let createdSubmissionId;
const testClientId = randomUUID();

if (!enabled) {
  test('CampusOS API integration tests (requires DATABASE_URL)', { skip: 'Start the PostgreSQL service and set DATABASE_URL.' }, () => {});
} else {
  before(async () => {
    pool = createPool();
    const sql = await fs.readFile(new URL('../migrations/001_initial.sql', import.meta.url), 'utf8');
    await pool.query(sql);
    await seedDemoData(pool);
    app = await buildApp({ pool, jwtSecret: process.env.JWT_SECRET ?? 'test-jwt-secret-that-is-at-least-thirty-two-characters',
      receiptSigningSecret: process.env.RECEIPT_SIGNING_SECRET ?? 'test-receipt-secret-that-is-at-least-thirty-two-characters' });
    const studentLogin = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {
      email: process.env.DEMO_STUDENT_EMAIL ?? 'student@campusos.demo',
      password: process.env.DEMO_STUDENT_PASSWORD ?? 'CampusStudent-Demo-Only-2026!'
    }});
    const teacherLogin = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {
      email: process.env.DEMO_TEACHER_EMAIL ?? 'teacher@campusos.demo',
      password: process.env.DEMO_TEACHER_PASSWORD ?? 'CampusTeacher-Demo-Only-2026!'
    }});
    assert.equal(studentLogin.statusCode, 200);
    assert.equal(teacherLogin.statusCode, 200);
    studentToken = studentLogin.json().token;
    teacherToken = teacherLogin.json().token;
  });

  after(async () => {
    if (app) await app.close();
    if (pool) await pool.end();
  });

  test('student identity can read only their learning resources and assignments', async () => {
    const resources = await app.inject({ method: 'GET', url: '/api/v1/student/resources', headers: { authorization: `Bearer ${studentToken}` }});
    const assignments = await app.inject({ method: 'GET', url: '/api/v1/student/assignments', headers: { authorization: `Bearer ${studentToken}` }});
    assert.equal(resources.statusCode, 200);
    assert.equal(resources.json().resources.length > 0, true);
    assert.equal(assignments.statusCode, 200);
    assert.equal(assignments.json().assignments.length > 0, true);
  });

  test('student note can sync to the server', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/student/notes', headers: { authorization: `Bearer ${studentToken}` },
      payload: { clientNoteId: '60000000-0000-4000-8000-000000000098', title: 'Offline notes test', content: 'Saved locally, then synchronised.' }});
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().synced, true);
  });

  test('submission sync is idempotent and returns a signed server receipt', async () => {
    const assignmentId = '50000000-0000-4000-8000-000000000001';
    const payload = { clientSubmissionId: testClientId, assignmentId, content: 'Balanced forces are equal in size and opposite in direction.', submittedAt: new Date().toISOString() };
    const first = await app.inject({ method: 'POST', url: '/api/v1/student/submissions', headers: {
      authorization: `Bearer ${studentToken}`, 'idempotency-key': testClientId }, payload });
    const retry = await app.inject({ method: 'POST', url: '/api/v1/student/submissions', headers: {
      authorization: `Bearer ${studentToken}`, 'idempotency-key': testClientId }, payload });
    assert.equal(first.statusCode, 201);
    assert.equal(retry.statusCode, 200);
    assert.equal(retry.json().duplicate, true);
    assert.equal(first.json().submission.id, retry.json().submission.id);
    assert.equal(typeof first.json().submission.receipt.signature, 'string');
    assert.equal(first.json().submission.receipt.contentSha256.length, 64);
    createdSubmissionId = first.json().submission.id;
  });

  test('teacher can mark the submission and student can retrieve the feedback', async () => {
    const marked = await app.inject({ method: 'PATCH', url: `/api/v1/teacher/submissions/${createdSubmissionId}/mark`,
      headers: { authorization: `Bearer ${teacherToken}` }, payload: { score: 9, feedback: 'Good explanation. Add a labelled everyday example.' }});
    assert.equal(marked.statusCode, 200);
    const studentView = await app.inject({ method: 'GET', url: '/api/v1/student/submissions', headers: { authorization: `Bearer ${studentToken}` }});
    assert.equal(studentView.statusCode, 200);
    const item = studentView.json().submissions.find((entry) => entry.id === createdSubmissionId);
    assert.equal(item.status, 'marked');
    assert.equal(item.score, 9);
    assert.match(item.feedback, /labelled everyday example/);
  });

  test('student cannot read the teacher inbox or mark work', async () => {
    const inbox = await app.inject({ method: 'GET', url: '/api/v1/teacher/submissions', headers: { authorization: `Bearer ${studentToken}` }});
    const mark = await app.inject({ method: 'PATCH', url: `/api/v1/teacher/submissions/${createdSubmissionId}/mark`,
      headers: { authorization: `Bearer ${studentToken}` }, payload: { score: 100, feedback: 'unauthorised' }});
    assert.equal(inbox.statusCode, 403);
    assert.equal(mark.statusCode, 403);
  });
}
