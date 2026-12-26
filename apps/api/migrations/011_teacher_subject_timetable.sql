-- School-scoped teacher/subject assignments and timetable entries.
-- A term ID is unique only inside its school; add the key needed for composite FKs.
CREATE UNIQUE INDEX IF NOT EXISTS school_terms_school_id_id_idx
  ON school_terms(school_id, id);

CREATE TABLE IF NOT EXISTS teacher_subject_assignments (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL,
  class_id UUID NOT NULL,
  teacher_id UUID NOT NULL,
  subject_code TEXT NOT NULL CHECK (length(trim(subject_code)) BETWEEN 1 AND 80),
  subject_name TEXT NOT NULL CHECK (length(trim(subject_name)) BETWEEN 1 AND 160),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, class_id) REFERENCES classes(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, teacher_id) REFERENCES users(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, created_by) REFERENCES users(school_id, id),
  UNIQUE (school_id, id),
  UNIQUE (school_id, id, class_id, teacher_id),
  UNIQUE (school_id, class_id, subject_code),
  CHECK (subject_code = upper(trim(subject_code)))
);

CREATE INDEX IF NOT EXISTS teacher_subject_assignments_teacher_idx
  ON teacher_subject_assignments(school_id, teacher_id, class_id);

CREATE TABLE IF NOT EXISTS timetable_entries (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL,
  term_id UUID NOT NULL,
  assignment_id UUID NOT NULL,
  class_id UUID NOT NULL,
  teacher_id UUID NOT NULL,
  weekday SMALLINT NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  period_number SMALLINT NOT NULL CHECK (period_number BETWEEN 1 AND 16),
  starts_at TIME NOT NULL,
  ends_at TIME NOT NULL,
  room TEXT CHECK (room IS NULL OR length(room) <= 80),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  FOREIGN KEY (school_id, term_id) REFERENCES school_terms(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, assignment_id, class_id, teacher_id)
    REFERENCES teacher_subject_assignments(school_id, id, class_id, teacher_id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, class_id) REFERENCES classes(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, teacher_id) REFERENCES users(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, created_by) REFERENCES users(school_id, id),
  UNIQUE (school_id, id),
  UNIQUE (school_id, term_id, class_id, weekday, period_number),
  UNIQUE (school_id, term_id, teacher_id, weekday, period_number)
);

CREATE INDEX IF NOT EXISTS timetable_entries_class_term_idx
  ON timetable_entries(school_id, class_id, term_id, weekday, period_number);
CREATE INDEX IF NOT EXISTS timetable_entries_teacher_term_idx
  ON timetable_entries(school_id, teacher_id, term_id, weekday, period_number);
