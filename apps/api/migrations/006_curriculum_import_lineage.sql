-- Link imported curriculum records to the immutable source-processing batch that created them.
ALTER TABLE curriculum_topics
  ADD COLUMN IF NOT EXISTS import_batch_id UUID REFERENCES curriculum_import_batches(id) ON DELETE SET NULL;

ALTER TABLE curriculum_outcomes
  ADD COLUMN IF NOT EXISTS import_batch_id UUID REFERENCES curriculum_import_batches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS curriculum_topics_import_batch_idx
  ON curriculum_topics(import_batch_id) WHERE import_batch_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS curriculum_outcomes_import_batch_idx
  ON curriculum_outcomes(import_batch_id) WHERE import_batch_id IS NOT NULL;
