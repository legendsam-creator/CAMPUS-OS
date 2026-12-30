-- School-scoped attendance sessions and per-learner records.
-- Required as a referenced candidate key for class-bound attendance records.
CREATE UNIQUE INDEX IF NOT EXISTS users_school_class_id_unique_idx
  ON users(school_id, class_id, id);

CREATE TABLE IF NOT EXISTS attendance_sessions (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL,
  class_id UUID NOT NULL,
  attendance_date DATE NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, class_id) REFERENCES classes(school_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, created_by) REFERENCES users(school_id, id),
  UNIQUE (school_id, class_id, id),
  UNIQUE (school_id, class_id, attendance_date)
);

CREATE TABLE IF NOT EXISTS attendance_records (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL,
  class_id UUID NOT NULL,
  session_id UUID NOT NULL,
  student_id UUID NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'late', 'excused')),
  note TEXT CHECK (note IS NULL OR length(note) <= 500),
  marked_by UUID NOT NULL,
  marked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, class_id, session_id)
    REFERENCES attendance_sessions(school_id, class_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, class_id, student_id)
    REFERENCES users(school_id, class_id, id) ON DELETE CASCADE,
  FOREIGN KEY (school_id, marked_by) REFERENCES users(school_id, id),
  UNIQUE (session_id, student_id)
);

CREATE INDEX IF NOT EXISTS attendance_sessions_class_date_idx
  ON attendance_sessions(school_id, class_id, attendance_date DESC);
CREATE INDEX IF NOT EXISTS attendance_records_student_idx
  ON attendance_records(school_id, student_id, marked_at DESC);
