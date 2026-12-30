import { randomUUID } from 'node:crypto';

const sha256Pattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requiredText(value, field, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new Error(`Invalid curriculum import field: ${field}`);
  }
  return value.trim();
}

function validateRecords(records) {
  if (!Array.isArray(records) || records.length === 0 || records.length > 5000) {
    throw new Error('Curriculum import must contain between 1 and 5000 topic records.');
  }
  const seenTopics = new Set();
  for (const topic of records) {
    requiredText(topic.levelId, 'levelId', 36);
    requiredText(topic.subjectId, 'subjectId', 36);
    requiredText(topic.code, 'topic.code', 120);
    requiredText(topic.title, 'topic.title', 500);
    requiredText(topic.sourceLocator, 'topic.sourceLocator', 500);
    requiredText(topic.sourceVersion, 'topic.sourceVersion', 120);
    if (!Number.isInteger(topic.sequence) || topic.sequence < 1) {
      throw new Error('Curriculum topic sequence must be a positive integer.');
    }
    const key = `${topic.levelId}:${topic.subjectId}:${topic.code}`;
    if (seenTopics.has(key)) throw new Error(`Duplicate curriculum topic in import: ${topic.code}`);
    seenTopics.add(key);
    if (!Array.isArray(topic.outcomes ?? []) || (topic.outcomes ?? []).length > 200) {
      throw new Error(`Invalid outcomes list for curriculum topic: ${topic.code}`);
    }
    const seenOutcomes = new Set();
    for (const outcome of topic.outcomes ?? []) {
      requiredText(outcome.code, 'outcome.code', 120);
      requiredText(outcome.description, 'outcome.description', 5000);
      requiredText(outcome.sourceLocator ?? topic.sourceLocator, 'outcome.sourceLocator', 500);
      if (!Number.isInteger(outcome.sequence) || outcome.sequence < 1) {
        throw new Error('Curriculum outcome sequence must be a positive integer.');
      }
      if (seenOutcomes.has(outcome.code)) throw new Error(`Duplicate outcome in topic ${topic.code}: ${outcome.code}`);
      seenOutcomes.add(outcome.code);
    }
    for (const [field, items] of [['learningExperiences', topic.learningExperiences ?? []], ['assessmentRubrics', topic.assessmentRubrics ?? []]]) {
      if (!Array.isArray(items) || items.length > 100) throw new Error(`Invalid ${field} list for curriculum topic: ${topic.code}`);
      const seen = new Set();
      for (const item of items) {
        requiredText(item.code, `${field}.code`, 120);
        requiredText(field === 'learningExperiences' ? item.description : item.criteria, `${field}.content`, 5000);
        requiredText(item.sourceLocator ?? topic.sourceLocator, `${field}.sourceLocator`, 500);
        if (!Number.isInteger(item.sequence) || item.sequence < 1) throw new Error(`${field} sequence must be a positive integer.`);
        if (seen.has(item.code)) throw new Error(`Duplicate ${field} code in topic ${topic.code}: ${item.code}`);
        seen.add(item.code);
        if (field === 'assessmentRubrics' && item.performanceLevels !== undefined &&
            (!Array.isArray(item.performanceLevels) && (typeof item.performanceLevels !== 'object' || item.performanceLevels === null))) {
          throw new Error('Assessment rubric performanceLevels must be an array or object.');
        }
      }
    }
  }
}

/**
 * Stages parsed KICD curriculum records as drafts.
 * It never publishes content and never overwrites an existing topic/outcome.
 */
export async function stageCurriculumImport(pool, {
  sourceId, sourceSha256, sourceVersion, parserVersion, records, warnings = [], documentId = null
}) {
  if (!uuidPattern.test(sourceId ?? '')) throw new Error('A valid curriculum source ID is required.');
  if (!sha256Pattern.test(sourceSha256 ?? '')) throw new Error('Source checksum must be a lowercase SHA-256 hex digest.');
  requiredText(sourceVersion, 'sourceVersion', 120);
  requiredText(parserVersion, 'parserVersion', 120);
  if (!Array.isArray(warnings) || warnings.length > 200 || warnings.some((item) => typeof item !== 'string' || item.length > 1000)) {
    throw new Error('Import warnings must be an array of short text messages.');
  }
  validateRecords(records);
  if (documentId !== null && !uuidPattern.test(documentId)) throw new Error('A valid curriculum document ID is required.');

  const client = await pool.connect();
  const batchId = randomUUID();
  const counts = { topicsSeen: records.length, topicsInserted: 0, topicsSkipped: 0, outcomesSeen: 0, outcomesInserted: 0, outcomesSkipped: 0, learningExperiencesSeen: 0, learningExperiencesInserted: 0, learningExperiencesSkipped: 0, assessmentRubricsSeen: 0, assessmentRubricsInserted: 0, assessmentRubricsSkipped: 0 };
  try {
    await client.query('BEGIN');
    const source = await client.query(
      'SELECT framework_id, stage FROM curriculum_sources WHERE id = $1 FOR SHARE',
      [sourceId]
    );
    if (!source.rowCount) throw new Error('Curriculum source was not found.');

    if (documentId) {
      const document = await client.query(
        `SELECT id FROM curriculum_documents WHERE id = $1 AND source_id = $2
           AND acquisition_status = 'acquired' AND extraction_status = 'extracted' FOR SHARE`,
        [documentId, sourceId]
      );
      if (!document.rowCount) throw new Error('The linked document must belong to this source, be acquired and have a complete text extraction.');
    }

    const createdBatch = await client.query(
      `INSERT INTO curriculum_import_batches
         (id, source_id, source_sha256, source_version, parser_version, status, warnings, document_id)
       VALUES ($1, $2, $3, $4, $5, 'staged', $6::jsonb, $7)
       ON CONFLICT (source_id, source_sha256, parser_version) DO NOTHING
       RETURNING id`,
      [batchId, sourceId, sourceSha256, sourceVersion.trim(), parserVersion, JSON.stringify(warnings), documentId]
    );
    if (!createdBatch.rowCount) {
      const existing = await client.query(
        `SELECT id, status, source_version, record_counts FROM curriculum_import_batches
         WHERE source_id = $1 AND source_sha256 = $2 AND parser_version = $3`,
        [sourceId, sourceSha256, parserVersion]
      );
      await client.query('COMMIT');
      return {
        batchId: existing.rows[0].id,
        status: existing.rows[0].status,
        sourceVersion: existing.rows[0].source_version,
        recordCounts: existing.rows[0].record_counts,
        warnings,
        duplicate: true
      };
    }

    for (const topic of records) {
      const mapping = await client.query(
        `SELECT 1 FROM curriculum_levels l
         JOIN curriculum_subjects s ON s.framework_id = l.framework_id
         JOIN curriculum_level_subjects ls ON ls.level_id = l.id AND ls.subject_id = s.id
         WHERE l.id = $1 AND s.id = $2 AND l.framework_id = $3 AND l.stage = $4`,
        [topic.levelId, topic.subjectId, source.rows[0].framework_id, source.rows[0].stage]
      );
      if (!mapping.rowCount) throw new Error(`Topic ${topic.code} does not match an offered level/subject in the source framework.`);

      const inserted = await client.query(
        `INSERT INTO curriculum_topics
           (id, framework_id, level_id, subject_id, code, title, description, sequence, status,
            source_id, source_locator, source_version, import_batch_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft', $9, $10, $11, $12)
         ON CONFLICT (level_id, subject_id, code) DO NOTHING
         RETURNING id`,
        [randomUUID(), source.rows[0].framework_id, topic.levelId, topic.subjectId, topic.code,
          topic.title.trim(), (topic.description ?? '').trim(), topic.sequence, sourceId,
          topic.sourceLocator.trim(), topic.sourceVersion.trim(), batchId]
      );
      counts.outcomesSeen += (topic.outcomes ?? []).length;
      let topicId;
      if (inserted.rowCount) {
        counts.topicsInserted++;
        topicId = inserted.rows[0].id;
      } else {
        counts.topicsSkipped++;
        const existingTopic = await client.query(
          'SELECT id FROM curriculum_topics WHERE level_id = $1 AND subject_id = $2 AND code = $3',
          [topic.levelId, topic.subjectId, topic.code]
        );
        topicId = existingTopic.rows[0].id;
      }
      for (const outcome of topic.outcomes ?? []) {
        const result = await client.query(
          `INSERT INTO curriculum_outcomes
             (id, topic_id, code, description, sequence, source_id, source_locator, source_version, import_batch_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (topic_id, code) DO NOTHING
           RETURNING id`,
          [randomUUID(), topicId, outcome.code.trim(), outcome.description.trim(),
            outcome.sequence, sourceId, (outcome.sourceLocator ?? topic.sourceLocator).trim(),
            topic.sourceVersion.trim(), batchId]
        );
        if (result.rowCount) counts.outcomesInserted++;
        else counts.outcomesSkipped++;
      }

      for (const experience of topic.learningExperiences ?? []) {
        counts.learningExperiencesSeen++;
        const result = await client.query(
          `INSERT INTO curriculum_learning_experiences
             (id, topic_id, code, description, sequence, source_id, source_locator, source_version, import_batch_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (topic_id, code) DO NOTHING RETURNING id`,
          [randomUUID(), topicId, experience.code.trim(), experience.description.trim(), experience.sequence,
            sourceId, (experience.sourceLocator ?? topic.sourceLocator).trim(), topic.sourceVersion.trim(), batchId]
        );
        if (result.rowCount) counts.learningExperiencesInserted++;
        else counts.learningExperiencesSkipped++;
      }

      for (const rubric of topic.assessmentRubrics ?? []) {
        counts.assessmentRubricsSeen++;
        const result = await client.query(
          `INSERT INTO curriculum_assessment_rubrics
             (id, topic_id, code, criteria, performance_levels, sequence, source_id, source_locator, source_version, import_batch_id)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10)
           ON CONFLICT (topic_id, code) DO NOTHING RETURNING id`,
          [randomUUID(), topicId, rubric.code.trim(), rubric.criteria.trim(),
            JSON.stringify(rubric.performanceLevels ?? []), rubric.sequence, sourceId,
            (rubric.sourceLocator ?? topic.sourceLocator).trim(), topic.sourceVersion.trim(), batchId]
        );
        if (result.rowCount) counts.assessmentRubricsInserted++;
        else counts.assessmentRubricsSkipped++;
      }
    }

    await client.query(
      `UPDATE curriculum_import_batches
       SET status = 'needs_review', record_counts = $1::jsonb, completed_at = now()
       WHERE id = $2`,
      [JSON.stringify(counts), batchId]
    );
    await client.query(
      `UPDATE curriculum_sources
       SET source_version = $1, checksum_sha256 = $2, retrieved_at = now(),
           status = 'in_review', updated_at = now()
       WHERE id = $3`,
      [sourceVersion.trim(), sourceSha256, sourceId]
    );
    await client.query('COMMIT');
    return { batchId, status: 'needs_review', sourceVersion: sourceVersion.trim(), recordCounts: counts, warnings, duplicate: false };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
