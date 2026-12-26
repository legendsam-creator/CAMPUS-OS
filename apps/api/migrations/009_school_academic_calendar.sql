-- School-scoped academic calendar with database-enforced ownership.
CREATE TABLE IF NOT EXISTS academic_years (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  UNIQUE (school_id, id),
  UNIQUE (school_id, name)
);

CREATE UNIQUE INDEX IF NOT EXISTS academic_years_one_active_per_school_idx
  ON academic_years(school_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS school_terms (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL,
  academic_year_id UUID NOT NULL,
  name TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence BETWEEN 1 AND 6),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  FOREIGN KEY (school_id, academic_year_id)
    REFERENCES academic_years(school_id, id) ON DELETE CASCADE,
  UNIQUE (school_id, academic_year_id, id),
  UNIQUE (school_id, academic_year_id, sequence),
  UNIQUE (school_id, academic_year_id, name)
);

CREATE UNIQUE INDEX IF NOT EXISTS school_terms_one_active_per_year_idx
  ON school_terms(school_id, academic_year_id) WHERE status = 'active';

CREATE INDEX IF NOT EXISTS school_terms_date_lookup_idx
  ON school_terms(school_id, start_date, end_date);
