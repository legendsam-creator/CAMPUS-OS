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
  id: stableUuid('framework:KE-CBC-CBE'),
  code: 'KE-CBC-CBE',
  name: 'Kenya Competency-Based Curriculum (CBC/CBE)',
  jurisdiction: 'KE',
  version: 'KICD catalogue snapshot 2026-12-26',
  status: 'active'
};

const sourceUrls = {
  earlyYears: 'https://kicd.ac.ke/cbc-materials/curriculum-designs/',
  lowerPrimary: 'https://kicd.ac.ke/cbc-materials/lower-primary/',
  upperPrimary: 'https://kicd.ac.ke/cbc-materials/curriculum-designs/upper-primary-designs/',
  junior: 'https://kicd.ac.ke/cbc-materials/curriculum-designs/junior-school-designs/',
  senior: 'https://kicd.ac.ke/cbc-materials/curriculum-designs/senior-school-designs/'
};

const sourceDefinitions = [
  { stage: 'early-years', title: 'KICD Early Years curriculum designs', url: sourceUrls.earlyYears },
  { stage: 'lower-primary', title: 'KICD Lower Primary curriculum designs', url: sourceUrls.lowerPrimary },
  { stage: 'upper-primary', title: 'KICD Upper Primary curriculum designs', url: sourceUrls.upperPrimary },
  { stage: 'junior-school', title: 'KICD Junior School curriculum designs', url: sourceUrls.junior },
  { stage: 'senior-school', title: 'KICD Senior School curriculum designs', url: sourceUrls.senior }
];

const levelDefinitions = [
  { code: 'PP1', name: 'Pre-Primary 1', stage: 'early-years', description: 'Early Years Education · Pre-Primary' },
  { code: 'PP2', name: 'Pre-Primary 2', stage: 'early-years', description: 'Early Years Education · Pre-Primary' },
  ...[1, 2, 3].map((grade) => ({ code: `GRADE-${grade}`, name: `Grade ${grade}`, stage: 'lower-primary', description: 'Primary Education · Lower Primary' })),
  ...[4, 5, 6].map((grade) => ({ code: `GRADE-${grade}`, name: `Grade ${grade}`, stage: 'upper-primary', description: 'Primary Education · Upper Primary' })),
  ...[7, 8, 9].map((grade) => ({ code: `GRADE-${grade}`, name: `Grade ${grade}`, stage: 'junior-school', description: 'Junior School · Broad curriculum and pathway exploration' })),
  ...[10, 11, 12].map((grade) => ({ code: `GRADE-${grade}`, name: `Grade ${grade}`, stage: 'senior-school', description: 'Senior School · Pathway-based specialisation' }))
];

const pathways = [
  { code: 'STEM', name: 'Science, Technology, Engineering and Mathematics', description: 'Pure sciences, applied sciences and technical studies.' },
  { code: 'SOCIAL_SCIENCES', name: 'Social Sciences', description: 'Languages, literature, humanities and business studies.' },
  { code: 'ARTS_SPORTS_SCIENCE', name: 'Arts and Sports Science', description: 'Creative expression, performing arts, visual arts and sports.' }
];

const subjectDefinitions = [
  // Early Years: KICD learning areas.
  { code: 'LANGUAGE_ACTIVITIES', name: 'Language Activities', category: 'learning_area', stages: ['early-years'] },
  { code: 'MATHEMATICS_ACTIVITIES', name: 'Mathematics Activities', category: 'learning_area', stages: ['early-years'] },
  { code: 'CREATIVE_ARTS', name: 'Creative Arts', category: 'learning_area', stages: ['early-years'] },
  { code: 'ENVIRONMENTAL_ACTIVITIES', name: 'Environmental Activities', category: 'learning_area', stages: ['early-years', 'lower-primary'] },
  { code: 'CRE', name: 'Christian Religious Education', category: 'religious_education', stages: ['early-years', 'lower-primary', 'upper-primary', 'junior-school', 'senior-school'], pathways: ['SOCIAL_SCIENCES'] },
  { code: 'HRE', name: 'Hindu Religious Education', category: 'religious_education', stages: ['early-years', 'lower-primary', 'upper-primary', 'junior-school', 'senior-school'], pathways: ['SOCIAL_SCIENCES'] },
  { code: 'IRE', name: 'Islamic Religious Education', category: 'religious_education', stages: ['early-years', 'lower-primary', 'upper-primary', 'junior-school', 'senior-school'], pathways: ['SOCIAL_SCIENCES'] },

  // Lower Primary: Grade 1–3.
  { code: 'ENGLISH', name: 'English', category: 'core', stages: ['lower-primary', 'upper-primary', 'junior-school', 'senior-school'] },
  { code: 'KISWAHILI', name: 'Kiswahili', category: 'learning_area', stages: ['lower-primary', 'upper-primary', 'junior-school'] },
  { code: 'MATHEMATICS', name: 'Mathematics', category: 'learning_area', stages: ['lower-primary', 'upper-primary', 'junior-school'] },
  { code: 'CREATIVE_ACTIVITIES', name: 'Creative Activities', category: 'learning_area', stages: ['lower-primary', 'upper-primary'] },
  { code: 'INDIGENOUS_LANGUAGE', name: 'Indigenous Language', category: 'optional', stages: ['lower-primary', 'upper-primary', 'junior-school', 'senior-school'], pathways: ['SOCIAL_SCIENCES'] },

  // Upper Primary: Grade 4–6.
  { code: 'AGRICULTURE_NUTRITION', name: 'Agriculture and Nutrition', category: 'learning_area', stages: ['upper-primary'] },
  { code: 'SOCIAL_STUDIES', name: 'Social Studies', category: 'learning_area', stages: ['upper-primary', 'junior-school'] },
  { code: 'SCIENCE_TECHNOLOGY', name: 'Science and Technology', category: 'learning_area', stages: ['upper-primary'] },
  { code: 'ARABIC', name: 'Arabic', category: 'optional', stages: ['upper-primary', 'junior-school', 'senior-school'], pathways: ['SOCIAL_SCIENCES'] },
  { code: 'FRENCH', name: 'French', category: 'optional', stages: ['upper-primary', 'junior-school', 'senior-school'], pathways: ['SOCIAL_SCIENCES'] },
  { code: 'GERMAN', name: 'German', category: 'optional', stages: ['upper-primary', 'junior-school', 'senior-school'], pathways: ['SOCIAL_SCIENCES'] },
  { code: 'MANDARIN', name: 'Mandarin Chinese', category: 'optional', stages: ['upper-primary', 'junior-school', 'senior-school'], pathways: ['SOCIAL_SCIENCES'] },

  // Junior School: Grade 7–9.
  { code: 'INTEGRATED_SCIENCE', name: 'Integrated Science', category: 'learning_area', stages: ['junior-school'] },
  { code: 'AGRICULTURE', name: 'Agriculture', category: 'learning_area', stages: ['junior-school', 'senior-school'], pathways: ['STEM'] },
  { code: 'PRE_TECHNICAL_STUDIES', name: 'Pre-Technical Studies', category: 'learning_area', stages: ['junior-school'] },
  { code: 'CREATIVE_ARTS_SPORTS', name: 'Creative Arts and Sports', category: 'learning_area', stages: ['junior-school'] },

  // Senior School: four core learning areas (mathematics is a pathway-dependent choice).
  { code: 'KISWAHILI_KSL', name: 'Kiswahili', category: 'core', stages: ['senior-school'] },
  { code: 'COMMUNITY_SERVICE_LEARNING', name: 'Community Service Learning (CSL)', category: 'core', stages: ['senior-school'] },
  { code: 'CORE_MATHEMATICS', name: 'Core Mathematics', category: 'core_choice', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'ESSENTIAL_MATHEMATICS', name: 'Essential Mathematics', category: 'core_choice', stages: ['senior-school'], pathways: ['SOCIAL_SCIENCES', 'ARTS_SPORTS_SCIENCE'] },

  // Senior School STEM: pure sciences, applied sciences and technical studies.
  { code: 'BIOLOGY', name: 'Biology', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'CHEMISTRY', name: 'Chemistry', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'PHYSICS', name: 'Physics', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'GENERAL_SCIENCE', name: 'General Science', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'COMPUTER_STUDIES', name: 'Computer Studies', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'HOME_SCIENCE', name: 'Home Science', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'INFORMATION_COMMUNICATION_TECHNOLOGY', name: 'Information Communication Technology', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'AVIATION', name: 'Aviation', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'BUILDING_CONSTRUCTION', name: 'Building Construction', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'ELECTRICITY', name: 'Electricity', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'MARINE_FISHERIES_TECHNOLOGY', name: 'Marine and Fisheries Technology', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'MEDIA_TECHNOLOGY', name: 'Media Technology', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'METALWORK', name: 'Metalwork', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'POWER_MECHANICS', name: 'Power Mechanics', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },
  { code: 'WOODWORK', name: 'Woodwork', category: 'pathway_elective', stages: ['senior-school'], pathways: ['STEM'] },

  // Senior School Social Sciences.
  { code: 'LITERATURE_ENGLISH', name: 'Literature in English', category: 'pathway_elective', stages: ['senior-school'], pathways: ['SOCIAL_SCIENCES'] },
  { code: 'FASIHI_KISWAHILI', name: 'Fasihi ya Kiswahili', category: 'pathway_elective', stages: ['senior-school'], pathways: ['SOCIAL_SCIENCES'] },
  { code: 'SIGN_LANGUAGE', name: 'Sign Language', category: 'pathway_elective', stages: ['senior-school'], pathways: ['SOCIAL_SCIENCES'] },
  { code: 'BUSINESS_STUDIES', name: 'Business Studies', category: 'pathway_elective', stages: ['senior-school'], pathways: ['SOCIAL_SCIENCES'] },
  { code: 'HISTORY_CITIZENSHIP', name: 'History and Citizenship', category: 'pathway_elective', stages: ['senior-school'], pathways: ['SOCIAL_SCIENCES'] },
  { code: 'GEOGRAPHY', name: 'Geography', category: 'pathway_elective', stages: ['senior-school'], pathways: ['SOCIAL_SCIENCES'] },

  // Senior School Arts and Sports Science.
  { code: 'SPORTS_RECREATION', name: 'Sports and Recreation', category: 'pathway_elective', stages: ['senior-school'], pathways: ['ARTS_SPORTS_SCIENCE'] },
  { code: 'PHYSICAL_EDUCATION', name: 'Physical Education', category: 'pathway_elective', stages: ['senior-school'], pathways: ['ARTS_SPORTS_SCIENCE'] },
  { code: 'MUSIC_DANCE', name: 'Music and Dance', category: 'pathway_elective', stages: ['senior-school'], pathways: ['ARTS_SPORTS_SCIENCE'] },
  { code: 'THEATRE_FILM', name: 'Theatre and Film', category: 'pathway_elective', stages: ['senior-school'], pathways: ['ARTS_SPORTS_SCIENCE'] },
  { code: 'FINE_ARTS', name: 'Fine Arts', category: 'pathway_elective', stages: ['senior-school'], pathways: ['ARTS_SPORTS_SCIENCE'] }
];

function designUrl(stage) {
  return ({
    'early-years': sourceUrls.earlyYears,
    'lower-primary': sourceUrls.lowerPrimary,
    'upper-primary': sourceUrls.upperPrimary,
    'junior-school': sourceUrls.junior,
    'senior-school': sourceUrls.senior
  })[stage];
}

function offeringsForLevel(level) {
  const grade = level.code;
  const byGrade = {
    PP1: ['LANGUAGE_ACTIVITIES', 'MATHEMATICS_ACTIVITIES', 'CREATIVE_ARTS', 'ENVIRONMENTAL_ACTIVITIES', 'CRE', 'HRE', 'IRE'],
    PP2: ['LANGUAGE_ACTIVITIES', 'MATHEMATICS_ACTIVITIES', 'CREATIVE_ARTS', 'ENVIRONMENTAL_ACTIVITIES', 'CRE', 'HRE', 'IRE'],
    'GRADE-1': ['ENGLISH', 'KISWAHILI', 'MATHEMATICS', 'ENVIRONMENTAL_ACTIVITIES', 'CREATIVE_ACTIVITIES', 'CRE', 'HRE', 'IRE', 'INDIGENOUS_LANGUAGE'],
    'GRADE-2': ['ENGLISH', 'KISWAHILI', 'MATHEMATICS', 'ENVIRONMENTAL_ACTIVITIES', 'CREATIVE_ACTIVITIES', 'CRE', 'HRE', 'IRE', 'INDIGENOUS_LANGUAGE'],
    'GRADE-3': ['ENGLISH', 'KISWAHILI', 'MATHEMATICS', 'ENVIRONMENTAL_ACTIVITIES', 'CREATIVE_ACTIVITIES', 'CRE', 'HRE', 'IRE', 'INDIGENOUS_LANGUAGE'],
    'GRADE-4': ['ENGLISH', 'KISWAHILI', 'MATHEMATICS', 'AGRICULTURE_NUTRITION', 'SOCIAL_STUDIES', 'CREATIVE_ACTIVITIES', 'SCIENCE_TECHNOLOGY', 'CRE', 'HRE', 'IRE', 'INDIGENOUS_LANGUAGE', 'ARABIC', 'FRENCH', 'GERMAN', 'MANDARIN'],
    'GRADE-5': ['ENGLISH', 'KISWAHILI', 'MATHEMATICS', 'AGRICULTURE_NUTRITION', 'SOCIAL_STUDIES', 'CREATIVE_ACTIVITIES', 'SCIENCE_TECHNOLOGY', 'CRE', 'HRE', 'IRE', 'INDIGENOUS_LANGUAGE', 'ARABIC', 'FRENCH', 'GERMAN', 'MANDARIN'],
    'GRADE-6': ['ENGLISH', 'KISWAHILI', 'MATHEMATICS', 'AGRICULTURE_NUTRITION', 'SOCIAL_STUDIES', 'CREATIVE_ACTIVITIES', 'SCIENCE_TECHNOLOGY', 'CRE', 'HRE', 'IRE', 'INDIGENOUS_LANGUAGE', 'ARABIC', 'FRENCH', 'GERMAN', 'MANDARIN'],
    'GRADE-7': ['ENGLISH', 'KISWAHILI', 'MATHEMATICS', 'INTEGRATED_SCIENCE', 'SOCIAL_STUDIES', 'AGRICULTURE', 'PRE_TECHNICAL_STUDIES', 'CREATIVE_ARTS_SPORTS', 'CRE', 'HRE', 'IRE', 'ARABIC', 'FRENCH', 'GERMAN', 'INDIGENOUS_LANGUAGE', 'MANDARIN'],
    'GRADE-8': ['ENGLISH', 'KISWAHILI', 'MATHEMATICS', 'INTEGRATED_SCIENCE', 'SOCIAL_STUDIES', 'AGRICULTURE', 'PRE_TECHNICAL_STUDIES', 'CREATIVE_ARTS_SPORTS', 'CRE', 'HRE', 'IRE', 'ARABIC', 'FRENCH', 'GERMAN', 'INDIGENOUS_LANGUAGE', 'MANDARIN'],
    'GRADE-9': ['ENGLISH', 'KISWAHILI', 'MATHEMATICS', 'INTEGRATED_SCIENCE', 'SOCIAL_STUDIES', 'AGRICULTURE', 'PRE_TECHNICAL_STUDIES', 'CREATIVE_ARTS_SPORTS', 'HRE', 'IRE', 'ARABIC', 'FRENCH', 'GERMAN', 'INDIGENOUS_LANGUAGE', 'MANDARIN'],
    'GRADE-10': ['ENGLISH', 'KISWAHILI_KSL', 'COMMUNITY_SERVICE_LEARNING', 'CORE_MATHEMATICS', 'ESSENTIAL_MATHEMATICS',
      'AGRICULTURE', 'HOME_SCIENCE', 'COMPUTER_STUDIES', 'INFORMATION_COMMUNICATION_TECHNOLOGY',
      'FINE_ARTS', 'MUSIC_DANCE', 'PHYSICAL_EDUCATION', 'SPORTS_RECREATION', 'THEATRE_FILM',
      'ARABIC', 'FRENCH', 'GERMAN', 'MANDARIN', 'BUSINESS_STUDIES', 'GEOGRAPHY', 'HISTORY_CITIZENSHIP',
      'FASIHI_KISWAHILI', 'INDIGENOUS_LANGUAGE', 'LITERATURE_ENGLISH',
      'BIOLOGY', 'CHEMISTRY', 'GENERAL_SCIENCE', 'PHYSICS', 'CRE', 'HRE', 'IRE',
      'AVIATION', 'BUILDING_CONSTRUCTION', 'ELECTRICITY', 'MARINE_FISHERIES_TECHNOLOGY',
      'MEDIA_TECHNOLOGY', 'METALWORK', 'POWER_MECHANICS', 'WOODWORK'],
    'GRADE-11': ['ENGLISH', 'KISWAHILI_KSL', 'COMMUNITY_SERVICE_LEARNING', 'CORE_MATHEMATICS', 'ESSENTIAL_MATHEMATICS',
      'AGRICULTURE', 'HOME_SCIENCE', 'COMPUTER_STUDIES', 'INFORMATION_COMMUNICATION_TECHNOLOGY',
      'FINE_ARTS', 'MUSIC_DANCE', 'PHYSICAL_EDUCATION', 'SPORTS_RECREATION', 'THEATRE_FILM',
      'ARABIC', 'FRENCH', 'GERMAN', 'MANDARIN', 'BUSINESS_STUDIES', 'GEOGRAPHY', 'HISTORY_CITIZENSHIP',
      'FASIHI_KISWAHILI', 'INDIGENOUS_LANGUAGE', 'LITERATURE_ENGLISH',
      'BIOLOGY', 'CHEMISTRY', 'GENERAL_SCIENCE', 'PHYSICS', 'CRE', 'HRE', 'IRE',
      'AVIATION', 'BUILDING_CONSTRUCTION', 'ELECTRICITY', 'MARINE_FISHERIES_TECHNOLOGY',
      'MEDIA_TECHNOLOGY', 'METALWORK', 'POWER_MECHANICS', 'WOODWORK'],
    'GRADE-12': ['ENGLISH', 'KISWAHILI_KSL', 'COMMUNITY_SERVICE_LEARNING', 'CORE_MATHEMATICS', 'ESSENTIAL_MATHEMATICS',
      'AGRICULTURE', 'HOME_SCIENCE', 'COMPUTER_STUDIES', 'INFORMATION_COMMUNICATION_TECHNOLOGY',
      'FINE_ARTS', 'MUSIC_DANCE', 'PHYSICAL_EDUCATION', 'SPORTS_RECREATION', 'THEATRE_FILM',
      'ARABIC', 'FRENCH', 'GERMAN', 'MANDARIN', 'BUSINESS_STUDIES', 'GEOGRAPHY', 'HISTORY_CITIZENSHIP',
      'FASIHI_KISWAHILI', 'INDIGENOUS_LANGUAGE', 'LITERATURE_ENGLISH',
      'BIOLOGY', 'CHEMISTRY', 'GENERAL_SCIENCE', 'PHYSICS', 'CRE', 'HRE', 'IRE',
      'AVIATION', 'BUILDING_CONSTRUCTION', 'ELECTRICITY', 'MARINE_FISHERIES_TECHNOLOGY',
      'MEDIA_TECHNOLOGY', 'METALWORK', 'POWER_MECHANICS', 'WOODWORK']
  };
  return byGrade[grade] ?? [];
}

function offeringType(subject, stage) {
  if (stage === 'senior-school') {
    if (subject.category === 'core') return 'core';
    if (subject.category === 'core_choice') return 'core_choice';
    return 'pathway_elective';
  }
  if (subject.category === 'optional' || subject.category === 'religious_education') return 'optional';
  return 'learning_area';
}

export async function seedCurriculum(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO curriculum_frameworks (id, code, name, jurisdiction, version, status)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, version = EXCLUDED.version, status = EXCLUDED.status`,
      [framework.id, framework.code, framework.name, framework.jurisdiction, framework.version, framework.status]
    );

    for (const source of sourceDefinitions) {
      await client.query(
        'INSERT INTO curriculum_sources (id, framework_id, stage, publisher, title, canonical_url, source_version, license_status, attribution, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (framework_id, canonical_url) DO UPDATE SET title = EXCLUDED.title, stage = EXCLUDED.stage, updated_at = now()',
        [stableUuid('source:' + source.stage), framework.id, source.stage, 'Kenya Institute of Curriculum Development', source.title, source.url, 'Unversioned catalogue reference', 'public_metadata_only', 'Kenya Institute of Curriculum Development (KICD). Consult the linked official design for terms and permitted reuse.', 'catalogue_reference']
      );
    }

    await client.query(
      "UPDATE curriculum_frameworks SET status = 'retired' WHERE code = 'KE-844-SECONDARY' AND id <> $1",
      [framework.id]
    );
    await client.query(
      "DELETE FROM curriculum_levels WHERE framework_id IN (SELECT id FROM curriculum_frameworks WHERE code = 'KE-844-SECONDARY')"
    );
    await client.query(
      "DELETE FROM curriculum_subjects WHERE framework_id IN (SELECT id FROM curriculum_frameworks WHERE code = 'KE-844-SECONDARY')"
    );

    const pathwayIds = new Map();
    for (let index = 0; index < pathways.length; index++) {
      const pathway = pathways[index];
      const id = stableUuid(`pathway:${pathway.code}`);
      pathwayIds.set(pathway.code, id);
      await client.query(
        `INSERT INTO curriculum_pathways (id, framework_id, code, name, description, sequence)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sequence = EXCLUDED.sequence`,
        [id, framework.id, pathway.code, pathway.name, pathway.description, index + 1]
      );
    }

    const levelIds = new Map();
    for (let index = 0; index < levelDefinitions.length; index++) {
      const level = levelDefinitions[index];
      const id = stableUuid(`level:${level.code}`);
      levelIds.set(level.code, id);
      await client.query(
        `INSERT INTO curriculum_levels (id, framework_id, code, name, sequence, stage, description)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sequence = EXCLUDED.sequence,
           stage = EXCLUDED.stage`,
        [id, framework.id, level.code, level.name, index + 1, level.stage, level.description]
      );
    }

    const subjectByCode = new Map(subjectDefinitions.map((subject) => [subject.code, subject]));
    const subjectIds = new Map();
    for (let index = 0; index < subjectDefinitions.length; index++) {
      const subject = subjectDefinitions[index];
      const id = stableUuid(`subject:${subject.code}`);
      subjectIds.set(subject.code, id);
      await client.query(
        `INSERT INTO curriculum_subjects (id, framework_id, code, name, sequence, category, description)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sequence = EXCLUDED.sequence,
           category = EXCLUDED.category`,
        [id, framework.id, subject.code, subject.name, index + 1, subject.category,
          'Learning area listed in the KICD curriculum catalogue. Follow the linked grade-level curriculum design for detailed strands, sub-strands and expected learning outcomes.']
      );
      for (const pathwayCode of subject.pathways ?? []) {
        await client.query(
          'INSERT INTO curriculum_subject_pathways (subject_id, pathway_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [id, pathwayIds.get(pathwayCode)]
        );
      }
    }

    for (const level of levelDefinitions) {
      const levelId = levelIds.get(level.code);
      for (const code of offeringsForLevel(level)) {
        const subject = subjectByCode.get(code);
        const subjectId = subjectIds.get(code);
        const note = level.stage === 'senior-school'
          ? (subject.category === 'core' ? 'Compulsory core learning area.' :
            subject.category === 'core_choice' ? 'Select the mathematics option appropriate to pathway and readiness.' :
            'One of three learner-selected electives; normally at least two electives are selected from the chosen pathway.')
          : (subject.category === 'optional' || subject.category === 'religious_education'
            ? 'Availability and learner choice follow the applicable KICD grade-level design and school provision.'
            : 'Refer to the linked KICD grade-level design for current learning outcomes and assessment guidance.');
        await client.query(
          `INSERT INTO curriculum_level_subjects
             (level_id, subject_id, offering_type, official_design_url, notes, catalogue_status, catalogue_version, source_locator)
           VALUES ($1, $2, $3, $4, $5, 'verified', $6, $7)
           ON CONFLICT (level_id, subject_id) DO UPDATE SET
             offering_type = EXCLUDED.offering_type,
             official_design_url = EXCLUDED.official_design_url,
             notes = EXCLUDED.notes,
             catalogue_status = EXCLUDED.catalogue_status,
             catalogue_version = EXCLUDED.catalogue_version,
             source_locator = EXCLUDED.source_locator`,
          [levelId, subjectId, offeringType(subject, level.stage), designUrl(level.stage), note,
            'KICD online curriculum catalogue checked 2026-12-26', `${level.name} > ${subject.name}`]
        );
      }
    }
    await client.query(
      `UPDATE classes c SET curriculum_level_id = l.id
       FROM curriculum_levels l
       JOIN curriculum_frameworks f ON f.id = l.framework_id
       WHERE f.code = 'KE-CBC-CBE' AND lower(trim(c.grade)) = lower(trim(l.name))
         AND c.curriculum_level_id IS DISTINCT FROM l.id`
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
