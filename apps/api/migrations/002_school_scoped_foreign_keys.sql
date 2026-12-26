-- Enforce school ownership at the relational layer, not only in API query filters.
-- These composite keys prevent cross-school references even if a future route omits a tenant check.

ALTER TABLE classes
  ADD CONSTRAINT classes_school_id_id_key UNIQUE (school_id, id);

ALTER TABLE users
  ADD CONSTRAINT users_school_id_id_key UNIQUE (school_id, id);

ALTER TABLE resources
  ADD CONSTRAINT resources_school_id_id_key UNIQUE (school_id, id);

ALTER TABLE assignments
  ADD CONSTRAINT assignments_school_id_id_key UNIQUE (school_id, id);

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_class_id_fkey;
ALTER TABLE resources DROP CONSTRAINT IF EXISTS resources_class_id_fkey;
ALTER TABLE assignments DROP CONSTRAINT IF EXISTS assignments_class_id_fkey;
ALTER TABLE assignments DROP CONSTRAINT IF EXISTS assignments_created_by_fkey;
ALTER TABLE notes DROP CONSTRAINT IF EXISTS notes_student_id_fkey;
ALTER TABLE submissions DROP CONSTRAINT IF EXISTS submissions_assignment_id_fkey;
ALTER TABLE submissions DROP CONSTRAINT IF EXISTS submissions_student_id_fkey;
ALTER TABLE submissions DROP CONSTRAINT IF EXISTS submissions_marked_by_fkey;
ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_actor_id_fkey;

ALTER TABLE users
  ADD CONSTRAINT users_school_class_fk
  FOREIGN KEY (school_id, class_id)
  REFERENCES classes (school_id, id)
  ON DELETE SET NULL (class_id);

ALTER TABLE resources
  ADD CONSTRAINT resources_school_class_fk
  FOREIGN KEY (school_id, class_id)
  REFERENCES classes (school_id, id)
  ON DELETE CASCADE;

ALTER TABLE assignments
  ADD CONSTRAINT assignments_school_class_fk
  FOREIGN KEY (school_id, class_id)
  REFERENCES classes (school_id, id)
  ON DELETE CASCADE,
  ADD CONSTRAINT assignments_school_creator_fk
  FOREIGN KEY (school_id, created_by)
  REFERENCES users (school_id, id);

ALTER TABLE notes
  ADD CONSTRAINT notes_school_student_fk
  FOREIGN KEY (school_id, student_id)
  REFERENCES users (school_id, id)
  ON DELETE CASCADE;

ALTER TABLE submissions
  ADD CONSTRAINT submissions_school_assignment_fk
  FOREIGN KEY (school_id, assignment_id)
  REFERENCES assignments (school_id, id),
  ADD CONSTRAINT submissions_school_student_fk
  FOREIGN KEY (school_id, student_id)
  REFERENCES users (school_id, id),
  ADD CONSTRAINT submissions_school_marker_fk
  FOREIGN KEY (school_id, marked_by)
  REFERENCES users (school_id, id);

ALTER TABLE audit_events
  ADD CONSTRAINT audit_events_school_actor_fk
  FOREIGN KEY (school_id, actor_id)
  REFERENCES users (school_id, id);
