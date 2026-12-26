CREATE TABLE IF NOT EXISTS curriculum_frameworks (
  id UUID PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  jurisdiction TEXT NOT NULL,
  version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'retired')) DEFAULT 'draft',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS curriculum_levels (
  id UUID PRIMARY KEY,
  framework_id UUID NOT NULL REFERENCES curriculum_frameworks(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  UNIQUE (framework_id, code),
  UNIQUE (framework_id, id)
);

CREATE TABLE IF NOT EXISTS curriculum_subjects (
  id UUID PRIMARY KEY,
  framework_id UUID NOT NULL REFERENCES curriculum_frameworks(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  UNIQUE (framework_id, code),
  UNIQUE (framework_id, id)
);

CREATE TABLE IF NOT EXISTS curriculum_topics (
  id UUID PRIMARY KEY,
  framework_id UUID NOT NULL,
  level_id UUID NOT NULL,
  subject_id UUID NOT NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sequence INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'reviewed', 'published')) DEFAULT 'draft',
  FOREIGN KEY (framework_id, level_id) REFERENCES curriculum_levels(framework_id, id) ON DELETE CASCADE,
  FOREIGN KEY (framework_id, subject_id) REFERENCES curriculum_subjects(framework_id, id) ON DELETE CASCADE,
  UNIQUE (level_id, subject_id, code)
);
CREATE INDEX IF NOT EXISTS curriculum_topics_lookup_idx ON curriculum_topics(level_id, subject_id, sequence);

CREATE TABLE IF NOT EXISTS curriculum_outcomes (
  id UUID PRIMARY KEY,
  topic_id UUID NOT NULL REFERENCES curriculum_topics(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  description TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  UNIQUE (topic_id, code)
);

ALTER TABLE resources
  ADD COLUMN curriculum_topic_id UUID REFERENCES curriculum_topics(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS resources_curriculum_topic_idx ON resources(curriculum_topic_id);
