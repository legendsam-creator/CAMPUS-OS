import { createHash } from 'node:crypto';

const namespace = Buffer.from('c7a7c4e0f5c74df1aab65c5a2f6eab10', 'hex');

function stableUuid(name) {
  const bytes = createHash('sha1').update(namespace).update(name).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const framework = {
  id: stableUuid('framework:KE-844-SECONDARY'),
  code: 'KE-844-SECONDARY',
  name: 'Kenya Secondary 8-4-4 Curriculum — Starter Map',
  jurisdiction: 'KE',
  version: 'starter-map-v1',
  status: 'draft'
};

const levels = [
  { code: 'FORM-1', name: 'Form 1' },
  { code: 'FORM-2', name: 'Form 2' },
  { code: 'FORM-3', name: 'Form 3' },
  { code: 'FORM-4', name: 'Form 4' }
];

const subjects = [
  { code: 'MAT', name: 'Mathematics', topics: ['Number and numeration', 'Algebraic expressions', 'Geometry and measurement', 'Data handling'] },
  { code: 'ENG', name: 'English', topics: ['Listening and speaking', 'Reading comprehension', 'Grammar and language use', 'Writing and communication'] },
  { code: 'KIS', name: 'Kiswahili', topics: ['Kusikiliza na kuzungumza', 'Kusoma na ufahamu', 'Sarufi na matumizi ya lugha', 'Kuandika na mawasiliano'] },
  { code: 'BIO', name: 'Biology', topics: ['Introduction to Biology', 'Cell structure and organisation', 'Nutrition and transport', 'Ecology and the environment'] },
  { code: 'CHE', name: 'Chemistry', topics: ['Introduction to Chemistry', 'Matter and particles', 'Elements and compounds', 'Chemical reactions'] },
  { code: 'PHY', name: 'Physics', topics: ['Measurement', 'Forces and motion', 'Energy and work', 'Electricity and magnetism'] },
  { code: 'GEO', name: 'Geography', topics: ['Map work and field skills', 'Weather and climate', 'Landforms and processes', 'People and the environment'] },
  { code: 'HIS', name: 'History and Government', topics: ['Historical sources and evidence', 'Early communities and societies', 'Trade, migration and exchange', 'Governance and citizenship'] },
  { code: 'CRE', name: 'Christian Religious Education', topics: ['Scripture and interpretation', 'Faith and moral choices', 'Community and responsibility', 'Religion in society'] },
  { code: 'AGR', name: 'Agriculture', topics: ['Introduction to agriculture', 'Soil and water management', 'Crop production', 'Livestock production'] },
  { code: 'BST', name: 'Business Studies', topics: ['Entrepreneurship', 'The business environment', 'Markets and trade', 'Financial literacy'] },
  { code: 'ICT', name: 'Computer Studies', topics: ['Computer systems', 'Data and information', 'Digital citizenship', 'Programming fundamentals'] },
  { code: 'AVT', name: 'Aviation Technology', topics: ['Introduction to flight', 'Principles of flight', 'Aircraft structures and systems', 'Aviation safety and operations'] },
  { code: 'CNT', name: 'Construction Technology', topics: ['Technical drawing', 'Construction materials', 'Building structures', 'Site measurement and safety'] }
];

export async function seedCurriculum(pool) {
  await pool.query(
    `INSERT INTO curriculum_frameworks (id, code, name, jurisdiction, version, status)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, version = EXCLUDED.version, status = EXCLUDED.status`,
    [framework.id, framework.code, framework.name, framework.jurisdiction, framework.version, framework.status]
  );

  const levelIds = new Map();
  for (let index = 0; index < levels.length; index++) {
    const level = levels[index];
    const id = stableUuid(`level:${level.code}`);
    levelIds.set(level.code, id);
    await pool.query(
      `INSERT INTO curriculum_levels (id, framework_id, code, name, sequence)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sequence = EXCLUDED.sequence`,
      [id, framework.id, level.code, level.name, index + 1]
    );
  }

  const subjectIds = new Map();
  for (let index = 0; index < subjects.length; index++) {
    const subject = subjects[index];
    const id = stableUuid(`subject:${subject.code}`);
    subjectIds.set(subject.code, id);
    await pool.query(
      `INSERT INTO curriculum_subjects (id, framework_id, code, name, sequence)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sequence = EXCLUDED.sequence`,
      [id, framework.id, subject.code, subject.name, index + 1]
    );
  }

  for (const level of levels) {
    for (const subject of subjects) {
      for (let index = 0; index < subject.topics.length; index++) {
        const topicTitle = subject.topics[index];
        const topicCode = `TOPIC-${String(index + 1).padStart(2, '0')}`;
        const topicId = stableUuid(`topic:${level.code}:${subject.code}:${topicCode}`);
        await pool.query(
          `INSERT INTO curriculum_topics (id, framework_id, level_id, subject_id, code, title, description, sequence, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft')
           ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description, sequence = EXCLUDED.sequence`,
          [topicId, framework.id, levelIds.get(level.code), subjectIds.get(subject.code), topicCode, topicTitle,
            `Starter outline for ${topicTitle.toLowerCase()}. Add reviewed, original lesson content and school-approved learning outcomes before publication.`, index + 1]
        );
        const outcomeId = stableUuid(`outcome:${level.code}:${subject.code}:${topicCode}:01`);
        await pool.query(
          `INSERT INTO curriculum_outcomes (id, topic_id, code, description, sequence)
           VALUES ($1, $2, 'OUTCOME-01', $3, 1)
           ON CONFLICT (id) DO UPDATE SET description = EXCLUDED.description`,
          [outcomeId, topicId, `Describe key ideas and give an original example related to ${topicTitle.toLowerCase()}.`]
        );
      }
    }
  }
}

