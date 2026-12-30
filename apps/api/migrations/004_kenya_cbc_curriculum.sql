-- Replace the retired Forms 1–4 8-4-4 starter map with Kenya's CBC/CBE progression.
ALTER TABLE curriculum_levels
  ADD COLUMN IF NOT EXISTS stage TEXT NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';

ALTER TABLE curriculum_subjects
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'learning_area',
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS curriculum_pathways (
  id UUID PRIMARY KEY,
  framework_id UUID NOT NULL REFERENCES curriculum_frameworks(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sequence INTEGER NOT NULL,
  UNIQUE (framework_id, code)
);

CREATE TABLE IF NOT EXISTS curriculum_subject_pathways (
  subject_id UUID NOT NULL REFERENCES curriculum_subjects(id) ON DELETE CASCADE,
  pathway_id UUID NOT NULL REFERENCES curriculum_pathways(id) ON DELETE CASCADE,
  PRIMARY KEY (subject_id, pathway_id)
);

CREATE TABLE IF NOT EXISTS curriculum_level_subjects (
  level_id UUID NOT NULL REFERENCES curriculum_levels(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES curriculum_subjects(id) ON DELETE CASCADE,
  offering_type TEXT NOT NULL CHECK (offering_type IN ('core', 'core_choice', 'learning_area', 'optional', 'pathway_elective')),
  official_design_url TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (level_id, subject_id)
);
CREATE INDEX IF NOT EXISTS curriculum_level_subjects_subject_idx ON curriculum_level_subjects(subject_id, level_id);

-- Retire the old draft and remove its fabricated topic/outcome placeholders.
UPDATE curriculum_frameworks
SET status = 'retired'
WHERE code = 'KE-844-SECONDARY';

DELETE FROM curriculum_levels
WHERE framework_id IN (SELECT id FROM curriculum_frameworks WHERE code = 'KE-844-SECONDARY');

DELETE FROM curriculum_subjects
WHERE framework_id IN (SELECT id FROM curriculum_frameworks WHERE code = 'KE-844-SECONDARY');
