-- Link each school class and teacher allocation to a grade-specific KICD offering.
ALTER TABLE classes
  ADD COLUMN IF NOT EXISTS curriculum_level_id UUID,
  ADD COLUMN IF NOT EXISTS curriculum_pathway_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS classes_id_curriculum_level_idx
  ON classes(id, curriculum_level_id);
CREATE UNIQUE INDEX IF NOT EXISTS classes_id_curriculum_level_pathway_idx
  ON classes(id, curriculum_level_id, curriculum_pathway_id);

ALTER TABLE classes
  ADD CONSTRAINT classes_curriculum_level_fk
    FOREIGN KEY (curriculum_level_id) REFERENCES curriculum_levels(id) ON DELETE RESTRICT,
  ADD CONSTRAINT classes_curriculum_pathway_fk
    FOREIGN KEY (curriculum_pathway_id) REFERENCES curriculum_pathways(id) ON DELETE RESTRICT;

ALTER TABLE curriculum_level_subjects
  ADD COLUMN IF NOT EXISTS catalogue_status TEXT NOT NULL DEFAULT 'needs_verification'
    CHECK (catalogue_status IN ('verified', 'needs_verification', 'retired')),
  ADD COLUMN IF NOT EXISTS catalogue_version TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS source_locator TEXT NOT NULL DEFAULT '';

ALTER TABLE teacher_subject_assignments
  ADD COLUMN IF NOT EXISTS level_id UUID,
  ADD COLUMN IF NOT EXISTS subject_id UUID;

ALTER TABLE teacher_subject_assignments
  ADD CONSTRAINT teacher_subject_assignment_class_level_fk
    FOREIGN KEY (class_id, level_id) REFERENCES classes(id, curriculum_level_id) NOT VALID,
  ADD CONSTRAINT teacher_subject_assignment_offering_fk
    FOREIGN KEY (level_id, subject_id) REFERENCES curriculum_level_subjects(level_id, subject_id) NOT VALID,
  ADD CONSTRAINT teacher_subject_assignment_catalogue_required
    CHECK (level_id IS NOT NULL AND subject_id IS NOT NULL) NOT VALID;

CREATE UNIQUE INDEX IF NOT EXISTS teacher_subject_assignments_school_class_subject_idx
  ON teacher_subject_assignments(school_id, class_id, subject_id)
  WHERE subject_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS curriculum_level_subjects_catalogue_idx
  ON curriculum_level_subjects(level_id, catalogue_status, offering_type);
