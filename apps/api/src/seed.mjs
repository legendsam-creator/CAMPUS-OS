import bcrypt from 'bcryptjs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createPool } from './db.mjs';
import { seedCurriculum } from './curriculum.mjs';

export const IDS = {
  school: '10000000-0000-4000-8000-000000000001',
  class: '20000000-0000-4000-8000-000000000001',
  student: '30000000-0000-4000-8000-000000000001',
  teacher: '30000000-0000-4000-8000-000000000002',
  admin: '30000000-0000-4000-8000-000000000003',
  resource: '40000000-0000-4000-8000-000000000001',
  assignment: '50000000-0000-4000-8000-000000000001'
};

export async function seedDemoData(pool, env = process.env) {
  const studentEmail = env.DEMO_STUDENT_EMAIL ?? 'student@campusos.demo';
  const teacherEmail = env.DEMO_TEACHER_EMAIL ?? 'teacher@campusos.demo';
  const adminEmail = env.DEMO_ADMIN_EMAIL ?? 'admin@campusos.demo';
  const studentPassword = env.DEMO_STUDENT_PASSWORD ?? 'CampusStudent-Demo-Only-2026!';
  const teacherPassword = env.DEMO_TEACHER_PASSWORD ?? 'CampusTeacher-Demo-Only-2026!';
  const adminPassword = env.DEMO_ADMIN_PASSWORD ?? 'CampusAdmin-Demo-Only-2026!';
  const [studentHash, teacherHash, adminHash] = await Promise.all([
    bcrypt.hash(studentPassword, 12), bcrypt.hash(teacherPassword, 12), bcrypt.hash(adminPassword, 12)
  ]);

  await pool.query(
    `INSERT INTO schools (id, name, slug) VALUES ($1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, slug = EXCLUDED.slug`,
    [IDS.school, 'CampusOS Demonstration Secondary School', 'campusos-demo']
  );
  await pool.query(
    `INSERT INTO classes (id, school_id, name, grade) VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, grade = EXCLUDED.grade`,
    [IDS.class, IDS.school, 'Grade 10A', 'Grade 10']
  );
  await pool.query(
    `INSERT INTO users (id, school_id, class_id, display_name, email, password_hash, role)
     VALUES ($1, $2, $3, $4, $5, $6, 'student')
     ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name,
       password_hash = EXCLUDED.password_hash, school_id = EXCLUDED.school_id,
       class_id = EXCLUDED.class_id, role = EXCLUDED.role, is_active = true`,
    [IDS.student, IDS.school, IDS.class, 'Jane Doe (Demo Student)', studentEmail.toLowerCase(), studentHash]
  );
  await pool.query(
    `INSERT INTO users (id, school_id, class_id, display_name, email, password_hash, role)
     VALUES ($1, $2, $3, $4, $5, $6, 'teacher')
     ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name,
       password_hash = EXCLUDED.password_hash, school_id = EXCLUDED.school_id,
       class_id = EXCLUDED.class_id, role = EXCLUDED.role, is_active = true`,
    [IDS.teacher, IDS.school, IDS.class, 'Mr. Patrick Jane (Demo Teacher)', teacherEmail.toLowerCase(), teacherHash]
  );
  await pool.query(
    `INSERT INTO users (id, school_id, class_id, display_name, email, password_hash, role)
     VALUES ($1, $2, NULL, $3, $4, $5, 'admin')
     ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name,
       password_hash = EXCLUDED.password_hash, school_id = EXCLUDED.school_id,
       class_id = NULL, role = 'admin', is_active = true`,
    [IDS.admin, IDS.school, 'CampusOS Demo Administrator', adminEmail.toLowerCase(), adminHash]
  );
  await pool.query(
    `INSERT INTO resources (id, school_id, class_id, title, subject, content, version, is_published)
     VALUES ($1, $2, $3, $4, $5, $6, 1, true)
     ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, content = EXCLUDED.content,
       is_published = true, updated_at = now()`,
    [IDS.resource, IDS.school, IDS.class, 'Introduction to Forces', 'Physics',
      'A force is a push or pull that can change an object’s motion. Forces are measured in newtons (N). Remember: balanced forces do not change an object’s velocity; unbalanced forces cause acceleration.']
  );
  await pool.query(
    `INSERT INTO assignments (id, school_id, class_id, title, instructions, due_at, status, created_by)
     VALUES ($1, $2, $3, $4, $5, now() + interval '7 days', 'published', $6)
     ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title,
       instructions = EXCLUDED.instructions, status = 'published', due_at = now() + interval '7 days'`,
    [IDS.assignment, IDS.school, IDS.class, 'Forces: Short Written Exercise',
      'Explain the difference between balanced and unbalanced forces. Give one everyday example of each.', IDS.teacher]
  );
  await seedCurriculum(pool);
  await pool.query(
    `UPDATE classes c SET curriculum_pathway_id = p.id
     FROM curriculum_pathways p JOIN curriculum_frameworks f ON f.id = p.framework_id
     WHERE c.id = $1 AND f.code = 'KE-CBC-CBE' AND p.code = 'STEM'`,
    [IDS.class]
  );
  return { ...IDS, studentEmail, teacherEmail, adminEmail };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const pool = createPool();
  try {
    const seeded = await seedDemoData(pool);
    console.log('Seeded fictional CampusOS accounts and learning data:', seeded);
    console.log('These credentials are for local demonstration only.');
  } catch (error) {
    console.error('Seed failed:', error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
