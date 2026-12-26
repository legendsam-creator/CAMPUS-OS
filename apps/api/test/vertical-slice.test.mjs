import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { createPool } from '../src/db.mjs';
import { IDS, seedDemoData } from '../src/seed.mjs';
import { seedCurriculum } from '../src/curriculum.mjs';
import { stageCurriculumImport } from '../src/curriculum-import.mjs';
import { buildApp } from '../src/server.mjs';
import { applyMigrations } from '../src/migrations.mjs';

const enabled = Boolean(process.env.DATABASE_URL);
let pool;
let app;
let studentToken;
let teacherToken;
let adminToken;
let secondStudentToken;
let secondTeacherToken;
let secondAdminToken;
let createdSubmissionId;
const testClientId = randomUUID();
const secondTenant = {
  schoolId: randomUUID(),
  classId: randomUUID(),
  studentId: randomUUID(),
  teacherId: randomUUID(),
  resourceId: randomUUID(),
  assignmentId: randomUUID(),
  studentEmail: `student-${randomUUID()}@tenant-two.test`,
  teacherEmail: `teacher-${randomUUID()}@tenant-two.test`,
  password: 'CampusOS-Second-Tenant-Test-Only-2026!'
};

if (!enabled) {
  test('CampusOS API integration tests (requires DATABASE_URL)', { skip: 'Start the PostgreSQL service and set DATABASE_URL.' }, () => {});
} else {
  before(async () => {
    pool = createPool();
    await applyMigrations(pool);
    await seedDemoData(pool);
    await pool.query('INSERT INTO curriculum_reviewers (user_id, granted_by) VALUES ($1, $1) ON CONFLICT (user_id) DO UPDATE SET is_active = true', [IDS.admin]);

    const [secondStudentHash, secondTeacherHash, secondAdminHash] = await Promise.all([
      bcrypt.hash(secondTenant.password, 4),
      bcrypt.hash(secondTenant.password, 4),
      bcrypt.hash(secondTenant.password, 4)
    ]);
    await pool.query(
      'INSERT INTO schools (id, name, slug) VALUES ($1, $2, $3)',
      [secondTenant.schoolId, 'CampusOS Tenant Isolation Test School', `tenant-test-${secondTenant.schoolId}`]
    );
    await pool.query(
      'INSERT INTO classes (id, school_id, name, grade) VALUES ($1, $2, $3, $4)',
      [secondTenant.classId, secondTenant.schoolId, 'Grade 10B', 'Grade 10']
    );
    await pool.query(
      `INSERT INTO users (id, school_id, class_id, display_name, email, password_hash, role)
       VALUES ($1, $2, $3, 'Tenant Two Student', $4, $5, 'student')`,
      [secondTenant.studentId, secondTenant.schoolId, secondTenant.classId, secondTenant.studentEmail, secondStudentHash]
    );
    await pool.query(
      `INSERT INTO users (id, school_id, class_id, display_name, email, password_hash, role)
       VALUES ($1, $2, $3, 'Tenant Two Teacher', $4, $5, 'teacher')`,
      [secondTenant.teacherId, secondTenant.schoolId, secondTenant.classId, secondTenant.teacherEmail, secondTeacherHash]
    );
    await pool.query(
      `INSERT INTO users (id, school_id, display_name, email, password_hash, role)
       VALUES ($1, $2, 'Tenant Two Administrator', $3, $4, 'admin')`,
      [randomUUID(), secondTenant.schoolId, `admin-${randomUUID()}@tenant-two.test`, secondAdminHash]
    );
    await pool.query(
      `INSERT INTO resources (id, school_id, class_id, title, subject, content, version, is_published)
       VALUES ($1, $2, $3, 'Tenant Two Resource', 'Science', 'Private tenant fixture.', 1, true)`,
      [secondTenant.resourceId, secondTenant.schoolId, secondTenant.classId]
    );
    await pool.query(
      `INSERT INTO assignments (id, school_id, class_id, title, instructions, status, created_by)
       VALUES ($1, $2, $3, 'Tenant Two Assignment', 'Tenant isolation fixture.', 'published', $4)`,
      [secondTenant.assignmentId, secondTenant.schoolId, secondTenant.classId, secondTenant.teacherId]
    );

    app = await buildApp({ pool, jwtSecret: process.env.JWT_SECRET ?? 'test-jwt-secret-that-is-at-least-thirty-two-characters',
      receiptSigningSecret: process.env.RECEIPT_SIGNING_SECRET ?? 'test-receipt-secret-that-is-at-least-thirty-two-characters', logger: false });
    const [studentLogin, teacherLogin, adminLogin, secondStudentLogin, secondTeacherLogin, secondAdminLogin] = await Promise.all([
      app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {
        email: process.env.DEMO_STUDENT_EMAIL ?? 'student@campusos.demo',
        password: process.env.DEMO_STUDENT_PASSWORD ?? 'CampusStudent-Demo-Only-2026!'
      }}),
      app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {
        email: process.env.DEMO_TEACHER_EMAIL ?? 'teacher@campusos.demo',
        password: process.env.DEMO_TEACHER_PASSWORD ?? 'CampusTeacher-Demo-Only-2026!'
      }}),
      app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {
        email: process.env.DEMO_ADMIN_EMAIL ?? 'admin@campusos.demo',
        password: process.env.DEMO_ADMIN_PASSWORD ?? 'CampusAdmin-Demo-Only-2026!'
      }}),
      app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {
        email: secondTenant.studentEmail, password: secondTenant.password
      }}),
      app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {
        email: secondTenant.teacherEmail, password: secondTenant.password
      }}),
      app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {
        email: (await pool.query('SELECT email FROM users WHERE school_id = $1 AND role = $2', [secondTenant.schoolId, 'admin'])).rows[0].email,
        password: secondTenant.password
      }})
    ]);
    assert.equal(studentLogin.statusCode, 200);
    assert.equal(teacherLogin.statusCode, 200);
    assert.equal(adminLogin.statusCode, 200);
    assert.equal(secondStudentLogin.statusCode, 200);
    assert.equal(secondTeacherLogin.statusCode, 200);
    assert.equal(secondAdminLogin.statusCode, 200);
    studentToken = studentLogin.json().token;
    teacherToken = teacherLogin.json().token;
    adminToken = adminLogin.json().token;
    secondStudentToken = secondStudentLogin.json().token;
    secondTeacherToken = secondTeacherLogin.json().token;
    secondAdminToken = secondAdminLogin.json().token;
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


  test('learners can browse the current Kenyan CBC/CBE grade and pathway catalogue', async () => {
    const headers = { authorization: `Bearer ${studentToken}` };
    const frameworks = await app.inject({ method: 'GET', url: '/api/v1/curriculum/frameworks', headers });
    assert.equal(frameworks.statusCode, 200);
    const framework = frameworks.json().frameworks.find((item) => item.code === 'KE-CBC-CBE');
    assert.ok(framework);
    assert.equal(framework.status, 'active');
    assert.equal(frameworks.json().frameworks.some((item) => item.code === 'KE-844-SECONDARY'), false);

    const sourcesResponse = await app.inject({ method: 'GET', url: `/api/v1/curriculum/sources?frameworkId=${framework.id}`, headers });
    assert.equal(sourcesResponse.statusCode, 200);
    const sources = sourcesResponse.json().sources;
    assert.equal(sources.length, 5);
    assert.ok(sources.every((source) => source.publisher === 'Kenya Institute of Curriculum Development'));
    assert.ok(sources.every((source) => source.status === 'catalogue_reference'));
    assert.ok(sources.every((source) => source.licenseStatus === 'public_metadata_only'));
    assert.ok(sources.every((source) => source.canonicalUrl.startsWith('https://kicd.ac.ke/')));
    const seniorSources = await app.inject({ method: 'GET', url: `/api/v1/curriculum/sources?frameworkId=${framework.id}&stage=senior-school`, headers });
    assert.equal(seniorSources.statusCode, 200);
    assert.equal(seniorSources.json().sources.length, 1);
    assert.equal(seniorSources.json().sources[0].stage, 'senior-school');
    const batchId = randomUUID();
    await pool.query(
      `INSERT INTO curriculum_import_batches (id, source_id, source_sha256, parser_version, status, record_counts, warnings, completed_at)
       VALUES ($1, $2, $3, 'cbc-parser-test-1', 'needs_review', $4::jsonb, $5::jsonb, now())`,
      [batchId, seniorSources.json().sources[0].id, 'a'.repeat(64), JSON.stringify({ topics: 12, outcomes: 48 }), JSON.stringify(['Two headings need human review.'])]
    );
    const sourceWithBatch = await app.inject({ method: 'GET', url: `/api/v1/curriculum/sources?frameworkId=${framework.id}&stage=senior-school`, headers });
    const batches = sourceWithBatch.json().sources[0].recentImportBatches;
    assert.equal(batches.length, 1);
    assert.equal(batches[0].id, batchId);
    assert.equal(batches[0].status, 'needs_review');
    assert.equal(batches[0].recordCounts.topics, 12);
    assert.equal(batches[0].warnings.length, 1);
    await assert.rejects(
      pool.query(
        `INSERT INTO curriculum_import_batches (id, source_id, source_sha256, parser_version, status)
         VALUES ($1, $2, 'not-a-sha256', 'cbc-parser-test-1', 'staged')`,
        [randomUUID(), seniorSources.json().sources[0].id]
      ),
      (error) => error.code === '23514'
    );
    const anonymousSources = await app.inject({ method: 'GET', url: '/api/v1/curriculum/sources' });
    assert.equal(anonymousSources.statusCode, 401);

    const levelsResponse = await app.inject({
      method: 'GET', url: `/api/v1/curriculum/levels?frameworkId=${framework.id}`, headers
    });
    assert.equal(levelsResponse.statusCode, 200);
    const levels = levelsResponse.json().levels;
    assert.equal(levels.length, 14);
    assert.ok(levels.some((item) => item.code === 'PP1' && item.stage === 'early-years'));
    assert.ok(levels.some((item) => item.code === 'GRADE-7' && item.stage === 'junior-school'));
    const grade10 = levels.find((item) => item.code === 'GRADE-10');
    assert.ok(grade10);

    const seniorResponse = await app.inject({
      method: 'GET',
      url: `/api/v1/curriculum/subjects?frameworkId=${framework.id}&levelId=${grade10.id}`,
      headers
    });
    assert.equal(seniorResponse.statusCode, 200);
    const seniorSubjects = seniorResponse.json().subjects;
    const byCode = Object.fromEntries(seniorSubjects.map((item) => [item.code, item]));
    for (const code of ['ENGLISH', 'KISWAHILI_KSL', 'COMMUNITY_SERVICE_LEARNING', 'CORE_MATHEMATICS', 'ESSENTIAL_MATHEMATICS']) {
      assert.ok(byCode[code], `Missing Senior School core learning area: ${code}`);
    }
    assert.equal(byCode.ENGLISH.offeringType, 'core');
    assert.equal(byCode.CORE_MATHEMATICS.offeringType, 'core_choice');
    assert.ok(byCode.AVIATION.pathways.includes('STEM'));
    assert.ok(byCode.GEOGRAPHY.pathways.includes('SOCIAL_SCIENCES'));
    assert.ok(byCode.FINE_ARTS.pathways.includes('ARTS_SPORTS_SCIENCE'));
    assert.ok(byCode.AVIATION.officialDesignUrl.includes('senior-school-designs'));

    const grade7 = levels.find((item) => item.code === 'GRADE-7');
    const juniorResponse = await app.inject({
      method: 'GET',
      url: `/api/v1/curriculum/subjects?frameworkId=${framework.id}&levelId=${grade7.id}`,
      headers
    });
    assert.equal(juniorResponse.statusCode, 200);
    const juniorSubjects = juniorResponse.json().subjects;
    const juniorCodes = juniorSubjects.map((item) => item.code);
    assert.equal(juniorSubjects.some((item) => item.pathways.length > 0), false);
    assert.ok(juniorCodes.includes('INTEGRATED_SCIENCE'));
    assert.ok(juniorCodes.includes('PRE_TECHNICAL_STUDIES'));
    assert.ok(juniorCodes.includes('SOCIAL_STUDIES'));
    const gradeNine = await pool.query("SELECT id FROM curriculum_levels WHERE framework_id = $1 AND code = 'GRADE-9'", [framework.id]);
    const gradeNineOfferings = await app.inject({
      method: 'GET', url: `/api/v1/curriculum/subjects?frameworkId=${framework.id}&levelId=${gradeNine.rows[0].id}`, headers
    });
    const gradeNineCodes = gradeNineOfferings.json().subjects.map((item) => item.code);
    assert.ok(gradeNineCodes.includes('HRE'));
    assert.ok(gradeNineCodes.includes('IRE'));
    assert.equal(gradeNineCodes.includes('CRE'), false);

    const grade10Level = await pool.query("SELECT id FROM curriculum_levels WHERE framework_id = $1 AND code = 'GRADE-10'", [framework.id]);
    const seniorOfferings = await app.inject({
      method: 'GET', url: `/api/v1/curriculum/subjects?frameworkId=${framework.id}&levelId=${grade10Level.rows[0].id}`, headers
    });
    const grade10SubjectRows = seniorOfferings.json().subjects;
    const seniorCodes = grade10SubjectRows.map((item) => item.code);
    for (const code of ['COMMUNITY_SERVICE_LEARNING', 'CORE_MATHEMATICS', 'ESSENTIAL_MATHEMATICS', 'AVIATION', 'GEOGRAPHY', 'FINE_ARTS']) {
      assert.ok(seniorCodes.includes(code), `Grade 10 catalogue is missing ${code}`);
    }
    assert.ok(grade10SubjectRows.find((item) => item.code === 'AVIATION').pathways.includes('STEM'));
    assert.ok(grade10SubjectRows.find((item) => item.code === 'FINE_ARTS').pathways.includes('ARTS_SPORTS_SCIENCE'));
    const verifiedCount = await pool.query(
      "SELECT count(*)::int AS count FROM curriculum_level_subjects WHERE level_id = $1 AND catalogue_status = 'verified'",
      [grade10Level.rows[0].id]
    );
    assert.ok(verifiedCount.rows[0].count >= 35);
  });

  test('curriculum imports stage source-linked drafts and never overwrite reviewed records', async () => {
    const framework = await pool.query("SELECT id FROM curriculum_frameworks WHERE code = 'KE-CBC-CBE'");
    const level = await pool.query(
      "SELECT id FROM curriculum_levels WHERE framework_id = $1 AND code = 'GRADE-10'",
      [framework.rows[0].id]
    );
    const subject = await pool.query(
      "SELECT id FROM curriculum_subjects WHERE framework_id = $1 AND code = 'GEOGRAPHY'",
      [framework.rows[0].id]
    );
    const source = await pool.query(
      "SELECT id FROM curriculum_sources WHERE framework_id = $1 AND stage = 'senior-school'",
      [framework.rows[0].id]
    );
    const topicCode = `IMPORT-${randomUUID().slice(0, 8)}`;
    const documentId = randomUUID();
    await pool.query(`INSERT INTO curriculum_documents
      (id, source_id, title, canonical_url, discovered_from, source_version, rights_status,
       acquisition_status, extraction_status, extracted_text_key, created_by)
      VALUES ($1, $2, 'KICD Geography design test document',
        'https://kicd.ac.ke/wp-content/uploads/test/grade-10-geography.pdf', 
        (SELECT canonical_url FROM curriculum_sources WHERE id = $2),
        'KICD senior design test snapshot', 'metadata_only', 'acquired', 'extracted', $3, $4)`,
      [documentId, source.rows[0].id, `${documentId}.extracted.txt`, IDS.admin]);
    const payload = {
      sourceId: source.rows[0].id,
      documentId,
      sourceSha256: 'b'.repeat(64),
      sourceVersion: 'KICD senior design test snapshot',
      parserVersion: 'campusos-structured-import-test-1',
      warnings: ['Review learning-outcome wording before publication.'],
      records: [{
        levelId: level.rows[0].id,
        subjectId: subject.rows[0].id,
        code: topicCode,
        title: 'Source-linked Geography topic',
        description: 'Draft topic extracted for human review.',
        sequence: 901,
        sourceLocator: 'Senior School Geography design, page 22',
        sourceVersion: 'KICD senior design test snapshot',
        outcomes: [{
          code: 'OUTCOME-1',
          description: 'Interpret a geographical source using evidence.',
          sequence: 1,
          sourceLocator: 'Senior School Geography design, page 23'
        }],
        learningExperiences: [{
          code: 'EXPERIENCE-1',
          description: 'Interpret a locally sourced map and discuss observed patterns.',
          sequence: 1,
          sourceLocator: 'Senior School Geography design, page 25'
        }],
        assessmentRubrics: [{
          code: 'RUBRIC-1',
          criteria: 'Uses relevant evidence to support a geographical interpretation.',
          performanceLevels: [{ level: 'Beginning', descriptor: 'Identifies a feature.' }, { level: 'Proficient', descriptor: 'Explains a pattern with evidence.' }],
          sequence: 1,
          sourceLocator: 'Senior School Geography design, page 26'
        }]
      }]
    };
    const staged = await stageCurriculumImport(pool, payload);
    assert.equal(staged.status, 'needs_review');
    assert.equal(staged.recordCounts.topicsInserted, 1);
    assert.equal(staged.recordCounts.outcomesInserted, 1);
    assert.equal(staged.recordCounts.learningExperiencesInserted, 1);
    assert.equal(staged.recordCounts.assessmentRubricsInserted, 1);
    const imported = await pool.query(
      'SELECT id, status, source_id, source_locator, import_batch_id FROM curriculum_topics WHERE level_id = $1 AND subject_id = $2 AND code = $3',
      [level.rows[0].id, subject.rows[0].id, topicCode]
    );
    assert.equal(imported.rowCount, 1);
    assert.equal(imported.rows[0].status, 'draft');
    assert.equal(imported.rows[0].source_id, source.rows[0].id);
    assert.equal(imported.rows[0].source_locator, 'Senior School Geography design, page 22');
    assert.equal(imported.rows[0].import_batch_id, staged.batchId);
    const draftExperiencesHidden = await app.inject({ method: 'GET',
      url: `/api/v1/curriculum/topics/${imported.rows[0].id}/learning-experiences`,
      headers: { authorization: `Bearer ${studentToken}` } });
    const draftRubricsHidden = await app.inject({ method: 'GET',
      url: `/api/v1/curriculum/topics/${imported.rows[0].id}/assessment-rubrics`,
      headers: { authorization: `Bearer ${studentToken}` } });
    assert.equal(draftExperiencesHidden.statusCode, 200);
    assert.deepEqual(draftExperiencesHidden.json().learningExperiences, []);
    assert.equal(draftRubricsHidden.statusCode, 200);
    assert.deepEqual(draftRubricsHidden.json().assessmentRubrics, []);

    const duplicate = await stageCurriculumImport(pool, payload);
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.batchId, staged.batchId);
    assert.equal(duplicate.recordCounts.topicsInserted, 1);
    const extendedPayload = {
      ...payload,
      parserVersion: 'campusos-structured-import-test-2',
      records: payload.records.map((topic) => ({
        ...topic,
        outcomes: [...topic.outcomes, {
          code: 'OUTCOME-2', description: 'Compare two geographical explanations.', sequence: 2,
          sourceLocator: 'Senior School Geography design, page 24'
        }]
      }))
    };
    const reparse = await stageCurriculumImport(pool, extendedPayload);
    assert.equal(reparse.status, 'needs_review');
    assert.equal(reparse.duplicate, false);
    assert.equal(reparse.recordCounts.topicsInserted, 0);
    assert.equal(reparse.recordCounts.topicsSkipped, 1);
    assert.equal(reparse.recordCounts.outcomesInserted, 1);
    assert.equal(reparse.recordCounts.outcomesSkipped, 1);
    assert.equal(reparse.recordCounts.learningExperiencesSkipped, 1);
    assert.equal(reparse.recordCounts.assessmentRubricsSkipped, 1);
    const importedOutcomes = await pool.query('SELECT code FROM curriculum_outcomes WHERE topic_id = $1 ORDER BY sequence', [imported.rows[0].id]);
    assert.deepEqual(importedOutcomes.rows.map((row) => row.code), ['OUTCOME-1', 'OUTCOME-2']);
    const experiences = await pool.query('SELECT code, status, source_locator FROM curriculum_learning_experiences WHERE topic_id = $1', [imported.rows[0].id]);
    assert.deepEqual(experiences.rows.map((row) => row.code), ['EXPERIENCE-1']);
    assert.equal(experiences.rows[0].status, 'draft');
    assert.equal(experiences.rows[0].source_locator, 'Senior School Geography design, page 25');
    const rubrics = await pool.query('SELECT code, status, performance_levels FROM curriculum_assessment_rubrics WHERE topic_id = $1', [imported.rows[0].id]);
    assert.deepEqual(rubrics.rows.map((row) => row.code), ['RUBRIC-1']);
    assert.equal(rubrics.rows[0].status, 'draft');
    assert.equal(rubrics.rows[0].performance_levels.length, 2);
    const batches = await pool.query(
      'SELECT status, source_version, record_counts FROM curriculum_import_batches WHERE source_id = $1 AND id = ANY($2::uuid[]) ORDER BY created_at',
      [source.rows[0].id, [staged.batchId, reparse.batchId]]
    );
    assert.equal(batches.rowCount, 2);
    assert.ok(batches.rows.every((batch) => batch.status === 'needs_review'));
    assert.ok(batches.rows.every((batch) => batch.source_version === payload.sourceVersion));

    const unauthorizedQueue = await app.inject({ method: 'GET', url: '/api/v1/admin/curriculum/review-queue',
      headers: { authorization: `Bearer ${studentToken}` } });
    assert.equal(unauthorizedQueue.statusCode, 403);
    const documentApproved = await app.inject({ method: 'POST', url: `/api/v1/admin/curriculum/documents/${documentId}/review`,
      headers: { authorization: `Bearer ${adminToken}` }, payload: { decision: 'approved', notes: 'The source file and extraction metadata were checked.' } });
    assert.equal(documentApproved.statusCode, 200);
    const rightsBlocked = await app.inject({ method: 'POST', url: `/api/v1/admin/curriculum/import-batches/${staged.batchId}/review`,
      headers: { authorization: `Bearer ${adminToken}` }, payload: { decision: 'approved' } });
    assert.equal(rightsBlocked.statusCode, 409);
    assert.equal(rightsBlocked.json().error.code, 'CONTENT_RIGHTS_NOT_CLEARED');
    const rightsRecorded = await app.inject({ method: 'PATCH', url: `/api/v1/admin/curriculum/sources/${source.rows[0].id}/rights`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { licenseStatus: 'open_license', evidenceUrl: 'https://kicd.ac.ke/cbc-materials/curriculum-designs/',
        notes: 'Official evidence was reviewed and confirms open reuse rights for this source.' } });
    assert.equal(rightsRecorded.statusCode, 200);
    const batchApproved = await app.inject({ method: 'POST', url: `/api/v1/admin/curriculum/import-batches/${staged.batchId}/review`,
      headers: { authorization: `Bearer ${adminToken}` }, payload: { decision: 'approved', notes: 'Reviewed source locators and all staged learning records.' } });
    assert.equal(batchApproved.statusCode, 200);
    assert.equal(batchApproved.json().status, 'approved');
    const publishedTopic = await pool.query('SELECT status FROM curriculum_topics WHERE id = $1', [imported.rows[0].id]);
    assert.equal(publishedTopic.rows[0].status, 'published');
    const publishedOutcomes = await pool.query('SELECT status FROM curriculum_outcomes WHERE topic_id = $1 ORDER BY sequence', [imported.rows[0].id]);
    assert.equal(publishedOutcomes.rows[0].status, 'published');
    const learnerTopics = await app.inject({ method: 'GET', url: `/api/v1/curriculum/topics?levelId=${level.rows[0].id}&subjectId=${subject.rows[0].id}`,
      headers: { authorization: `Bearer ${studentToken}` } });
    assert.ok(learnerTopics.json().topics.some((item) => item.id === imported.rows[0].id));
    const learnerOutcomes = await app.inject({ method: 'GET', url: `/api/v1/curriculum/topics/${imported.rows[0].id}/outcomes`,
      headers: { authorization: `Bearer ${studentToken}` } });
    assert.equal(learnerOutcomes.json().outcomes.length, 1);
    const rightsWithdrawn = await app.inject({ method: 'PATCH', url: `/api/v1/admin/curriculum/sources/${source.rows[0].id}/rights`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { licenseStatus: 'permission_required', evidenceUrl: 'https://kicd.ac.ke/cbc-materials/curriculum-designs/',
        notes: 'Further rights review shows permission is required before reuse.' } });
    assert.equal(rightsWithdrawn.statusCode, 200);
    const withdrawnBatch = await pool.query('SELECT status FROM curriculum_import_batches WHERE id = $1', [staged.batchId]);
    assert.equal(withdrawnBatch.rows[0].status, 'needs_review');
    const hiddenAfterRightsChange = await app.inject({ method: 'GET', url: `/api/v1/curriculum/topics?levelId=${level.rows[0].id}&subjectId=${subject.rows[0].id}`,
      headers: { authorization: `Bearer ${studentToken}` } });
    assert.equal(hiddenAfterRightsChange.json().topics.some((item) => item.id === imported.rows[0].id), false);

    const juniorLevel = await pool.query(
      "SELECT id FROM curriculum_levels WHERE framework_id = $1 AND code = 'GRADE-7'",
      [framework.rows[0].id]
    );
    const juniorSubject = await pool.query(
      "SELECT id FROM curriculum_subjects WHERE framework_id = $1 AND code = 'INTEGRATED_SCIENCE'",
      [framework.rows[0].id]
    );
    await assert.rejects(
      stageCurriculumImport(pool, {
        ...payload,
        sourceSha256: 'c'.repeat(64),
        parserVersion: 'campusos-structured-import-invalid-test',
        records: [{ ...payload.records[0], levelId: juniorLevel.rows[0].id, subjectId: juniorSubject.rows[0].id }]
      }),
      /does not match an offered level\/subject/
    );
    const rolledBack = await pool.query(
      'SELECT id FROM curriculum_import_batches WHERE source_id = $1 AND source_sha256 = $2',
      [source.rows[0].id, 'c'.repeat(64)]
    );
    assert.equal(rolledBack.rowCount, 0);
  });

  test('re-running the CBC catalogue seed preserves reviewed curriculum content', async () => {
    const framework = await pool.query("SELECT id FROM curriculum_frameworks WHERE code = 'KE-CBC-CBE'");
    const grade10 = await pool.query(
      "SELECT id FROM curriculum_levels WHERE framework_id = $1 AND code = 'GRADE-10'",
      [framework.rows[0].id]
    );
    const geography = await pool.query(
      "SELECT id FROM curriculum_subjects WHERE framework_id = $1 AND code = 'GEOGRAPHY'",
      [framework.rows[0].id]
    );
    const topicId = randomUUID();
    const seniorSource = await pool.query(
      "SELECT id FROM curriculum_sources WHERE framework_id = $1 AND stage = 'senior-school'",
      [framework.rows[0].id]
    );
    const pathway = await pool.query(
      "SELECT id FROM curriculum_pathways WHERE framework_id = $1 AND code = 'SOCIAL_SCIENCES'",
      [framework.rows[0].id]
    );
    const mapping = await pool.query(
      'SELECT level_id, subject_id FROM curriculum_level_subjects WHERE level_id = $1 AND subject_id = $2',
      [grade10.rows[0].id, geography.rows[0].id]
    );
    assert.equal(mapping.rowCount, 1);
    await pool.query(
      `INSERT INTO curriculum_topics (id, framework_id, level_id, subject_id, code, title, description, sequence, status)
       VALUES ($1, $2, $3, $4, 'TEST-REVIEWED', 'Reviewed Geography topic', 'Reviewed test content.', 999, 'reviewed')`,
      [topicId, framework.rows[0].id, grade10.rows[0].id, geography.rows[0].id]
    );
    await pool.query(
      "UPDATE curriculum_topics SET source_id = $1, source_locator = 'Senior School Geography design, page 14', source_version = 'KICD design reference' WHERE id = $2",
      [seniorSource.rows[0].id, topicId]
    );
    await pool.query(
      `INSERT INTO curriculum_outcomes (id, topic_id, code, description, sequence, source_id, source_locator, source_version, status)
       VALUES ($1, $2, 'OUTCOME-1', 'Explain a geographical concept using evidence.', 1, $3, 'Senior School Geography design, page 15', 'KICD design reference', 'published')`,
      [randomUUID(), topicId, seniorSource.rows[0].id]
    );
    await pool.query("UPDATE curriculum_subjects SET description = 'School-reviewed subject description' WHERE id = $1", [geography.rows[0].id]);
    await pool.query("UPDATE curriculum_pathways SET description = 'School-reviewed pathway description' WHERE id = $1", [pathway.rows[0].id]);
    await pool.query("UPDATE curriculum_level_subjects SET notes = 'School-reviewed offering note' WHERE level_id = $1 AND subject_id = $2",
      [grade10.rows[0].id, geography.rows[0].id]);
    await seedCurriculum(pool);
    const preserved = await pool.query('SELECT status, title FROM curriculum_topics WHERE id = $1', [topicId]);
    const subjectPreserved = await pool.query('SELECT description FROM curriculum_subjects WHERE id = $1', [geography.rows[0].id]);
    const pathwayPreserved = await pool.query('SELECT description FROM curriculum_pathways WHERE id = $1', [pathway.rows[0].id]);
    const mappingPreserved = await pool.query(
      'SELECT notes FROM curriculum_level_subjects WHERE level_id = $1 AND subject_id = $2',
      [grade10.rows[0].id, geography.rows[0].id]
    );
    assert.equal(preserved.rowCount, 1);
    assert.equal(preserved.rows[0].status, 'reviewed');
    assert.equal(preserved.rows[0].title, 'Reviewed Geography topic');
    assert.equal(subjectPreserved.rows[0].description, 'School-reviewed subject description');
    assert.equal(pathwayPreserved.rows[0].description, 'School-reviewed pathway description');
    assert.equal(mappingPreserved.rows[0].notes, 'School-reviewed offering note');
    const topicResponse = await app.inject({
      method: 'GET', url: `/api/v1/curriculum/topics?levelId=${grade10.rows[0].id}&subjectId=${geography.rows[0].id}`,
      headers: { authorization: `Bearer ${studentToken}` }
    });
    const topic = topicResponse.json().topics.find((item) => item.id === topicId);
    assert.equal(topic.sourceId, seniorSource.rows[0].id);
    assert.equal(topic.sourceLocator, 'Senior School Geography design, page 14');
    const outcomesResponse = await app.inject({
      method: 'GET', url: `/api/v1/curriculum/topics/${topicId}/outcomes`,
      headers: { authorization: `Bearer ${studentToken}` }
    });
    assert.equal(outcomesResponse.json().outcomes[0].sourceId, seniorSource.rows[0].id);
    assert.equal(outcomesResponse.json().outcomes[0].sourceVersion, 'KICD design reference');
  });

  test('student note can sync to the server', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/student/notes', headers: { authorization: `Bearer ${studentToken}` },
      payload: { clientNoteId: '60000000-0000-4000-8000-000000000098', title: 'Offline notes test', content: 'Saved locally, then synchronised.' }});
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().synced, true);
  });

  test('submission sync is idempotent and returns a signed server receipt', async () => {
    const assignmentId = IDS.assignment;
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



  test('school administrator can manage school classes and accounts', async () => {
    const overview = await app.inject({ method: 'GET', url: '/api/v1/admin/overview', headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(overview.statusCode, 200);
    assert.equal(overview.json().overview.classes, 1);
    assert.ok(overview.json().overview.users >= 3);
    assert.equal(overview.json().overview.academicYears, 0);
    const academicYear = await app.inject({ method: 'POST', url: '/api/v1/admin/academic-years',
      headers: { authorization: `Bearer ${adminToken}` }, payload: {
        name: 'Academic Year 2027', startDate: '2027-01-01', endDate: '2027-12-31', status: 'active'
      } });
    assert.equal(academicYear.statusCode, 201);
    assert.equal(academicYear.json().academicYear.startDate, '2027-01-01');
    assert.equal(academicYear.json().academicYear.endDate, '2027-12-31');
    const yearId = academicYear.json().academicYear.id;
    const duplicateActiveYear = await app.inject({ method: 'POST', url: '/api/v1/admin/academic-years',
      headers: { authorization: `Bearer ${adminToken}` }, payload: {
        name: 'Academic Year 2028 Active', startDate: '2028-01-01', endDate: '2028-12-31', status: 'active'
      } });
    assert.equal(duplicateActiveYear.statusCode, 409);
    const plannedYear = await app.inject({ method: 'POST', url: '/api/v1/admin/academic-years',
      headers: { authorization: `Bearer ${adminToken}` }, payload: {
        name: 'Academic Year 2028', startDate: '2028-01-01', endDate: '2028-12-31', status: 'planned'
      } });
    assert.equal(plannedYear.statusCode, 201);
    const activeTermInPlannedYear = await app.inject({
      method: 'POST', url: `/api/v1/admin/academic-years/${plannedYear.json().academicYear.id}/terms`,
      headers: { authorization: `Bearer ${adminToken}` }, payload: {
        name: 'Premature Active Term', sequence: 1, startDate: '2028-01-03', endDate: '2028-03-31', status: 'active'
      }
    });
    assert.equal(activeTermInPlannedYear.statusCode, 409);
    const firstTerm = await app.inject({ method: 'POST', url: `/api/v1/admin/academic-years/${yearId}/terms`,
      headers: { authorization: `Bearer ${adminToken}` }, payload: {
        name: 'Term 1', sequence: 1, startDate: '2027-01-04', endDate: '2027-04-02', status: 'active'
      } });
    assert.equal(firstTerm.statusCode, 201);
    assert.equal(firstTerm.json().term.startDate, '2027-01-04');
    assert.equal(firstTerm.json().term.endDate, '2027-04-02');
    const overlappingTerm = await app.inject({ method: 'POST', url: `/api/v1/admin/academic-years/${yearId}/terms`,
      headers: { authorization: `Bearer ${adminToken}` }, payload: {
        name: 'Overlapping Term', sequence: 2, startDate: '2027-03-01', endDate: '2027-06-01'
      } });
    assert.equal(overlappingTerm.statusCode, 409);
    const outsideTerm = await app.inject({ method: 'POST', url: `/api/v1/admin/academic-years/${yearId}/terms`,
      headers: { authorization: `Bearer ${adminToken}` }, payload: {
        name: 'Outside Term', sequence: 2, startDate: '2028-01-01', endDate: '2028-03-31'
      } });
    assert.equal(outsideTerm.statusCode, 400);
    const terms = await app.inject({ method: 'GET', url: `/api/v1/admin/academic-years/${yearId}/terms`,
      headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(terms.statusCode, 200);
    assert.equal(terms.json().terms.length, 1);
    const otherSchoolCalendar = await app.inject({ method: 'GET', url: '/api/v1/admin/academic-years',
      headers: { authorization: `Bearer ${secondAdminToken}` } });
    assert.equal(otherSchoolCalendar.statusCode, 200);
    assert.equal(otherSchoolCalendar.json().academicYears.length, 0);
    const studentCalendarDenied = await app.inject({ method: 'GET', url: '/api/v1/admin/academic-years',
      headers: { authorization: `Bearer ${studentToken}` } });
    assert.equal(studentCalendarDenied.statusCode, 403);

    const className = `Grade 11C ${randomUUID().slice(0, 8)}`;
    const createdClass = await app.inject({ method: 'POST', url: '/api/v1/admin/classes',
      headers: { authorization: `Bearer ${adminToken}` }, payload: { name: className, grade: 'Grade 11' } });
    assert.equal(createdClass.statusCode, 201);
    const classId = createdClass.json().class.id;

    const createdUser = await app.inject({ method: 'POST', url: '/api/v1/admin/users',
      headers: { authorization: `Bearer ${adminToken}` }, payload: {
        displayName: 'New CampusOS Learner', email: `learner-${randomUUID()}@campusos.test`,
        password: 'CampusOS-New-Learner-Test-2026!', role: 'student', classId
      } });
    assert.equal(createdUser.statusCode, 201);
    assert.equal(createdUser.json().user.classId, classId);

    const crossSchoolUser = await app.inject({ method: 'POST', url: '/api/v1/admin/users',
      headers: { authorization: `Bearer ${adminToken}` }, payload: {
        displayName: 'Invalid Learner', email: `invalid-${randomUUID()}@campusos.test`,
        password: 'CampusOS-Invalid-Learner-2026!', role: 'student', classId: secondTenant.classId
      } });
    assert.equal(crossSchoolUser.statusCode, 400);

    const studentDenied = await app.inject({ method: 'GET', url: '/api/v1/admin/users',
      headers: { authorization: `Bearer ${studentToken}` } });
    assert.equal(studentDenied.statusCode, 403);
  });

  test('teacher attendance is roster-validated, auditable and isolated by school', async () => {
    const attendanceDate = '2026-12-15';
    const response = await app.inject({ method: 'POST', url: '/api/v1/teacher/attendance',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { attendanceDate, records: [
        { studentId: IDS.student, status: 'present' }
      ] } });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().recordsSubmitted, 1);
    assert.equal(response.json().session.attendanceDate, attendanceDate);
    assert.deepEqual(response.json().summary, [{ status: 'present', count: 1 }]);

    const teacherRecords = await app.inject({ method: 'GET', url: `/api/v1/teacher/attendance?attendanceDate=${attendanceDate}`,
      headers: { authorization: `Bearer ${teacherToken}` } });
    assert.equal(teacherRecords.statusCode, 200);
    assert.equal(teacherRecords.json().records.length, 1);
    assert.equal(teacherRecords.json().records[0].studentId, IDS.student);

    const studentRecords = await app.inject({ method: 'GET', url: '/api/v1/student/attendance',
      headers: { authorization: `Bearer ${studentToken}` } });
    assert.equal(studentRecords.statusCode, 200);
    assert.equal(studentRecords.json().records.some((record) => record.attendanceDate === attendanceDate), true);

    const crossSchool = await app.inject({ method: 'POST', url: '/api/v1/teacher/attendance',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { attendanceDate: '2026-12-16', records: [
        { studentId: secondTenant.studentId, status: 'present' }
      ] } });
    assert.equal(crossSchool.statusCode, 400);
    assert.equal(crossSchool.json().error.code, 'INVALID_CLASS_ROSTER');

    const duplicate = await app.inject({ method: 'POST', url: '/api/v1/teacher/attendance',
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: { attendanceDate: '2026-12-17', records: [
        { studentId: IDS.student, status: 'present' },
        { studentId: IDS.student, status: 'late' }
      ] } });
    assert.equal(duplicate.statusCode, 400);
    assert.equal(duplicate.json().error.code, 'DUPLICATE_STUDENT');

    const studentWriteDenied = await app.inject({ method: 'POST', url: '/api/v1/teacher/attendance',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { attendanceDate: '2026-12-18', records: [{ studentId: IDS.student, status: 'present' }] } });
    assert.equal(studentWriteDenied.statusCode, 403);
  });


  test('attendance roster returns every learner and rejects incomplete registers', async () => {
    const attendanceDate = '2026-12-19';
    const extraStudentId = randomUUID();
    await pool.query(
      `INSERT INTO users (id, school_id, class_id, display_name, email, password_hash, role)
       VALUES ($1, $2, $3, 'Attendance Test Learner', $4, 'not-used-in-login', 'student')`,
      [extraStudentId, IDS.school, IDS.class, `attendance-${extraStudentId}@campusos.test`]
    );
    try {
      const roster = await app.inject({ method: 'GET', url: `/api/v1/teacher/attendance/roster?attendanceDate=${attendanceDate}`,
        headers: { authorization: `Bearer ${teacherToken}` } });
      assert.equal(roster.statusCode, 200);
      assert.equal(roster.json().students.length, 2);
      assert.ok(roster.json().students.every((student) => student.status === 'unmarked'));

      const incomplete = await app.inject({ method: 'POST', url: '/api/v1/teacher/attendance',
        headers: { authorization: `Bearer ${teacherToken}` },
        payload: { attendanceDate, records: [{ studentId: IDS.student, status: 'present' }] } });
      assert.equal(incomplete.statusCode, 400);
      assert.equal(incomplete.json().error.code, 'INCOMPLETE_CLASS_ROSTER');
    } finally {
      await pool.query('DELETE FROM users WHERE id = $1', [extraStudentId]);
    }
  });

  test('teacher subject allocations and timetable periods enforce school ownership and conflict rules', async () => {
    const createdYear = await app.inject({ method: 'POST', url: '/api/v1/admin/academic-years',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: `Timetable Test Year ${randomUUID()}`, startDate: '2028-01-01', endDate: '2028-12-31', status: 'planned' } });
    assert.equal(createdYear.statusCode, 201);
    const term = await app.inject({ method: 'POST', url: `/api/v1/admin/academic-years/${createdYear.json().academicYear.id}/terms`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: 'Timetable Test Term', sequence: 1, startDate: '2028-01-05', endDate: '2028-04-05', status: 'planned' } });
    assert.equal(term.statusCode, 201);

    const offerings = await app.inject({ method: 'GET', url: `/api/v1/admin/classes/${IDS.class}/subject-offerings`,
      headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(offerings.statusCode, 200);
    assert.ok(offerings.json().subjects.some((item) => item.code === 'AVIATION'));
    assert.ok(offerings.json().subjects.some((item) => item.code === 'CORE_MATHEMATICS'));
    const coreMath = offerings.json().subjects.find((item) => item.code === 'CORE_MATHEMATICS');
    const allocation = await app.inject({ method: 'POST', url: '/api/v1/admin/teacher-subject-assignments',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { classId: IDS.class, teacherId: IDS.teacher, subjectId: coreMath.subjectId } });
    assert.equal(allocation.statusCode, 201);
    assert.equal(allocation.json().assignment.subjectId, coreMath.subjectId);
    const duplicate = await app.inject({ method: 'POST', url: '/api/v1/admin/teacher-subject-assignments',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { classId: IDS.class, teacherId: IDS.teacher, subjectId: coreMath.subjectId } });
    assert.equal(duplicate.statusCode, 409);
    const pathways = await app.inject({ method: 'GET', url: '/api/v1/admin/curriculum/pathways',
      headers: { authorization: `Bearer ${adminToken}` } });
    const artsPathway = pathways.json().pathways.find((item) => item.code === 'ARTS_SPORTS_SCIENCE');
    const incompatiblePathwayChange = await app.inject({ method: 'PATCH', url: `/api/v1/admin/classes/${IDS.class}/pathway`,
      headers: { authorization: `Bearer ${adminToken}` }, payload: { pathwayId: artsPathway.id } });
    assert.equal(incompatiblePathwayChange.statusCode, 409);
    assert.equal(incompatiblePathwayChange.json().error.code, 'PATHWAY_ALLOCATION_CONFLICT');
    const artsClass = await app.inject({ method: 'POST', url: '/api/v1/admin/classes',
      headers: { authorization: `Bearer ${adminToken}` }, payload: { name: 'Grade 10 Arts', grade: 'Grade 10', pathwayId: artsPathway.id } });
    assert.equal(artsClass.statusCode, 201);
    const artsOfferings = await app.inject({ method: 'GET', url: `/api/v1/admin/classes/${artsClass.json().class.id}/subject-offerings`,
      headers: { authorization: `Bearer ${adminToken}` } });
    const fineArts = artsOfferings.json().subjects.find((item) => item.code === 'FINE_ARTS');
    const artsAllocation = await app.inject({ method: 'POST', url: '/api/v1/admin/teacher-subject-assignments',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { classId: artsClass.json().class.id, teacherId: IDS.teacher, subjectId: fineArts.subjectId } });
    assert.equal(artsAllocation.statusCode, 201);
    const wrongPathwayAllocation = await app.inject({ method: 'POST', url: '/api/v1/admin/teacher-subject-assignments',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { classId: artsClass.json().class.id, teacherId: IDS.teacher,
        subjectId: offerings.json().subjects.find((item) => item.code === 'AVIATION').subjectId } });
    assert.equal(wrongPathwayAllocation.statusCode, 400);
    assert.equal(wrongPathwayAllocation.json().error.code, 'PATHWAY_SUBJECT_MISMATCH');

    const wrongTenantOfferings = await app.inject({ method: 'GET', url: `/api/v1/admin/classes/${IDS.class}/subject-offerings`,
      headers: { authorization: `Bearer ${secondAdminToken}` } });
    assert.equal(wrongTenantOfferings.statusCode, 404);
    const gradeNine = await app.inject({ method: 'POST', url: '/api/v1/admin/classes',
      headers: { authorization: `Bearer ${adminToken}` }, payload: { name: 'Grade 9C', grade: 'Grade 9' } });
    assert.equal(gradeNine.statusCode, 201);
    const gradeNineOfferings = await app.inject({ method: 'GET', url: `/api/v1/admin/classes/${gradeNine.json().class.id}/subject-offerings`,
      headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(gradeNineOfferings.statusCode, 200);
    assert.ok(gradeNineOfferings.json().subjects.some((item) => item.code === 'HRE'));
    assert.ok(!gradeNineOfferings.json().subjects.some((item) => item.code === 'CRE'));
    const gradeOne = await app.inject({ method: 'POST', url: '/api/v1/admin/classes',
      headers: { authorization: `Bearer ${adminToken}` }, payload: { name: 'Grade 1A', grade: 'Grade 1' } });
    assert.equal(gradeOne.statusCode, 201);
    const wrongGradeAllocation = await app.inject({ method: 'POST', url: '/api/v1/admin/teacher-subject-assignments',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { classId: gradeOne.json().class.id, teacherId: IDS.teacher,
        subjectId: offerings.json().subjects.find((item) => item.code === 'AVIATION').subjectId } });
    assert.equal(wrongGradeAllocation.statusCode, 400);
    assert.equal(wrongGradeAllocation.json().error.code, 'SUBJECT_NOT_OFFERED_FOR_GRADE');

    const entryPayload = { termId: term.json().term.id, assignmentId: allocation.json().assignment.id,
      weekday: 1, periodNumber: 1, startsAt: '08:00', endsAt: '08:40', room: 'Room 1' };
    const entry = await app.inject({ method: 'POST', url: '/api/v1/admin/timetable',
      headers: { authorization: `Bearer ${adminToken}` }, payload: entryPayload });
    assert.equal(entry.statusCode, 201);
    const conflict = await app.inject({ method: 'POST', url: '/api/v1/admin/timetable',
      headers: { authorization: `Bearer ${adminToken}` }, payload: entryPayload });
    assert.equal(conflict.statusCode, 409);
    const overlappingTime = await app.inject({ method: 'POST', url: '/api/v1/admin/timetable',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { ...entryPayload, periodNumber: 2, startsAt: '08:30', endsAt: '09:10' } });
    assert.equal(overlappingTime.statusCode, 409);
    assert.equal(overlappingTime.json().error.code, 'TIMETABLE_TIME_OVERLAP');

    const otherSchoolRead = await app.inject({ method: 'GET', url: `/api/v1/admin/timetable?termId=${term.json().term.id}`,
      headers: { authorization: `Bearer ${secondAdminToken}` } });
    assert.equal(otherSchoolRead.statusCode, 200);
    assert.equal(otherSchoolRead.json().entries.length, 0);
    const teacherSchedule = await app.inject({ method: 'GET', url: '/api/v1/teacher/timetable',
      headers: { authorization: `Bearer ${teacherToken}` } });
    assert.equal(teacherSchedule.statusCode, 200);
    const studentSchedule = await app.inject({ method: 'GET', url: '/api/v1/student/timetable',
      headers: { authorization: `Bearer ${studentToken}` } });
    assert.equal(studentSchedule.statusCode, 200);
    const studentCannotReadTeacherSchedule = await app.inject({ method: 'GET', url: '/api/v1/teacher/timetable',
      headers: { authorization: `Bearer ${studentToken}` } });
    assert.equal(studentCannotReadTeacherSchedule.statusCode, 403);
    const teacherCannotReadStudentSchedule = await app.inject({ method: 'GET', url: '/api/v1/student/timetable',
      headers: { authorization: `Bearer ${teacherToken}` } });
    assert.equal(teacherCannotReadStudentSchedule.statusCode, 403);
    const studentDenied = await app.inject({ method: 'POST', url: '/api/v1/admin/teacher-subject-assignments',
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { classId: IDS.class, teacherId: IDS.teacher, subjectId: coreMath.subjectId } });
    assert.equal(studentDenied.statusCode, 403);
  });

  test('teacher can author and publish class resources and assignments', async () => {
    const resource = await app.inject({ method: 'POST', url: '/api/v1/teacher/resources',
      headers: { authorization: `Bearer ${teacherToken}` }, payload: {
        title: 'Teacher-authored Science Resource', subject: 'Science',
        content: 'Original class resource for authoring integration tests.', isPublished: true
      } });
    assert.equal(resource.statusCode, 201);
    const assignment = await app.inject({ method: 'POST', url: '/api/v1/teacher/assignments',
      headers: { authorization: `Bearer ${teacherToken}` }, payload: {
        title: 'Teacher-authored Assignment', instructions: 'Explain the concept in your own words.', status: 'published'
      } });
    assert.equal(assignment.statusCode, 201);
    const [studentResources, studentAssignments, teacherResources, teacherAssignments] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/student/resources', headers: { authorization: `Bearer ${studentToken}` } }),
      app.inject({ method: 'GET', url: '/api/v1/student/assignments', headers: { authorization: `Bearer ${studentToken}` } }),
      app.inject({ method: 'GET', url: '/api/v1/teacher/resources', headers: { authorization: `Bearer ${teacherToken}` } }),
      app.inject({ method: 'GET', url: '/api/v1/teacher/assignments', headers: { authorization: `Bearer ${teacherToken}` } })
    ]);
    assert.equal(studentResources.json().resources.some((item) => item.id === resource.json().resource.id), true);
    assert.equal(studentAssignments.json().assignments.some((item) => item.id === assignment.json().assignment.id), true);
    assert.equal(teacherResources.json().resources.some((item) => item.id === resource.json().resource.id), true);
    assert.equal(teacherAssignments.json().assignments.some((item) => item.id === assignment.json().assignment.id), true);
  });

  test('database constraints reject cross-school relationships', async () => {
    await assert.rejects(
      pool.query(
        `INSERT INTO users (id, school_id, class_id, display_name, email, password_hash, role)
         VALUES ($1, $2, $3, 'Invalid Cross-School User', $4, 'test-hash', 'student')`,
        [randomUUID(), IDS.school, secondTenant.classId, `invalid-user-${randomUUID()}@test.invalid`]
      ),
      (error) => error.code === '23503'
    );

    await assert.rejects(
      pool.query(
        `INSERT INTO resources (id, school_id, class_id, title, subject, content)
         VALUES ($1, $2, $3, 'Invalid Resource', 'Science', 'Cross-school class reference')`,
        [randomUUID(), IDS.school, secondTenant.classId]
      ),
      (error) => error.code === '23503'
    );

    await assert.rejects(
      pool.query(
        `INSERT INTO assignments (id, school_id, class_id, title, instructions, status, created_by)
         VALUES ($1, $2, $3, 'Invalid Assignment', 'Cross-school creator reference', 'draft', $4)`,
        [randomUUID(), IDS.school, IDS.class, secondTenant.teacherId]
      ),
      (error) => error.code === '23503'
    );

    await assert.rejects(
      pool.query(
        `INSERT INTO notes (school_id, student_id, client_note_id, title, content)
         VALUES ($1, $2, $3, 'Invalid Note', 'Cross-school student reference')`,
        [IDS.school, secondTenant.studentId, randomUUID()]
      ),
      (error) => error.code === '23503'
    );

    await assert.rejects(
      pool.query(
        `INSERT INTO submissions (school_id, assignment_id, student_id, client_submission_id, content, content_sha256, submitted_at)
         VALUES ($1, $2, $3, $4, 'Invalid cross-school submission', repeat('a', 64), now())`,
        [IDS.school, secondTenant.assignmentId, IDS.student, randomUUID()]
      ),
      (error) => error.code === '23503'
    );

    await assert.rejects(
      pool.query(
        `INSERT INTO audit_events (school_id, actor_id, event_type, entity_type)
         VALUES ($1, $2, 'test.invalid', 'user')`,
        [IDS.school, secondTenant.teacherId]
      ),
      (error) => error.code === '23503'
    );
  });

  test('school boundaries isolate resources, assignments, notes, submissions and marking', async () => {
    const [primaryResources, secondResources, primaryAssignments, secondAssignments] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/student/resources', headers: { authorization: `Bearer ${studentToken}` }}),
      app.inject({ method: 'GET', url: '/api/v1/student/resources', headers: { authorization: `Bearer ${secondStudentToken}` }}),
      app.inject({ method: 'GET', url: '/api/v1/student/assignments', headers: { authorization: `Bearer ${studentToken}` }}),
      app.inject({ method: 'GET', url: '/api/v1/student/assignments', headers: { authorization: `Bearer ${secondStudentToken}` }})
    ]);
    assert.equal(primaryResources.json().resources.some((item) => item.id === IDS.resource), true);
    assert.equal(primaryResources.json().resources.some((item) => item.id === secondTenant.resourceId), false);
    assert.deepEqual(secondResources.json().resources.map((item) => item.id), [secondTenant.resourceId]);
    assert.equal(primaryAssignments.json().assignments.some((item) => item.id === IDS.assignment), true);
    assert.equal(primaryAssignments.json().assignments.some((item) => item.id === secondTenant.assignmentId), false);
    assert.deepEqual(secondAssignments.json().assignments.map((item) => item.id), [secondTenant.assignmentId]);

    const clientNoteId = randomUUID();
    const noteWrite = await app.inject({ method: 'POST', url: '/api/v1/student/notes', headers: { authorization: `Bearer ${secondStudentToken}` },
      payload: { clientNoteId, title: 'Tenant two private note', content: 'This note belongs to tenant two.' }});
    assert.equal(noteWrite.statusCode, 200);
    const [primaryNotes, secondNotes] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/student/notes', headers: { authorization: `Bearer ${studentToken}` }}),
      app.inject({ method: 'GET', url: '/api/v1/student/notes', headers: { authorization: `Bearer ${secondStudentToken}` }})
    ]);
    assert.equal(primaryNotes.json().notes.some((item) => item.clientNoteId === clientNoteId), false);
    assert.equal(secondNotes.json().notes.some((item) => item.clientNoteId === clientNoteId), true);

    const clientSubmissionId = randomUUID();
    const secondSubmission = await app.inject({ method: 'POST', url: '/api/v1/student/submissions', headers: {
      authorization: `Bearer ${secondStudentToken}`, 'idempotency-key': clientSubmissionId
    }, payload: { clientSubmissionId, assignmentId: secondTenant.assignmentId,
      content: 'Tenant two submission fixture.', submittedAt: new Date().toISOString() }});
    assert.equal(secondSubmission.statusCode, 201);
    const secondSubmissionId = secondSubmission.json().submission.id;
    const [primaryInbox, secondInbox] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/teacher/submissions', headers: { authorization: `Bearer ${teacherToken}` }}),
      app.inject({ method: 'GET', url: '/api/v1/teacher/submissions', headers: { authorization: `Bearer ${secondTeacherToken}` }})
    ]);
    assert.equal(primaryInbox.json().submissions.some((item) => item.id === secondSubmissionId), false);
    assert.equal(secondInbox.json().submissions.some((item) => item.id === secondSubmissionId), true);

    const blockedMark = await app.inject({ method: 'PATCH', url: `/api/v1/teacher/submissions/${secondSubmissionId}/mark`,
      headers: { authorization: `Bearer ${teacherToken}` }, payload: { score: 8, feedback: 'Wrong school.' }});
    assert.equal(blockedMark.statusCode, 404);
    const allowedMark = await app.inject({ method: 'PATCH', url: `/api/v1/teacher/submissions/${secondSubmissionId}/mark`,
      headers: { authorization: `Bearer ${secondTeacherToken}` }, payload: { score: 8, feedback: 'Correct school.' }});
    assert.equal(allowedMark.statusCode, 200);
  });
}
