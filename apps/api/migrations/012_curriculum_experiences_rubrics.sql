-- Structured learning experiences and assessment rubrics with source provenance.
CREATE TABLE IF NOT EXISTS curriculum_learning_experiences (
  id UUID PRIMARY KEY,
  topic_id UUID NOT NULL REFERENCES curriculum_topics(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  description TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  source_id UUID NOT NULL REFERENCES curriculum_sources(id),
  source_locator TEXT NOT NULL,
  source_version TEXT NOT NULL,
  import_batch_id UUID REFERENCES curriculum_import_batches(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'reviewed', 'approved', 'published', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (topic_id, code)
);

CREATE TABLE IF NOT EXISTS curriculum_assessment_rubrics (
  id UUID PRIMARY KEY,
  topic_id UUID NOT NULL REFERENCES curriculum_topics(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  criteria TEXT NOT NULL,
  performance_levels JSONB NOT NULL DEFAULT '[]'::jsonb,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  source_id UUID NOT NULL REFERENCES curriculum_sources(id),
  source_locator TEXT NOT NULL,
  source_version TEXT NOT NULL,
  import_batch_id UUID REFERENCES curriculum_import_batches(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'reviewed', 'approved', 'published', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(performance_levels) IN ('array', 'object')),
  UNIQUE (topic_id, code)
);

CREATE INDEX IF NOT EXISTS curriculum_learning_experiences_topic_idx
  ON curriculum_learning_experiences(topic_id, sequence);
CREATE INDEX IF NOT EXISTS curriculum_assessment_rubrics_topic_idx
  ON curriculum_assessment_rubrics(topic_id, sequence);
