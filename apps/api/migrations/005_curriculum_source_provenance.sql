-- Establish source provenance and a reviewable import ledger for official CBC/CBE material.
CREATE TABLE IF NOT EXISTS curriculum_sources (
  id UUID PRIMARY KEY,
  framework_id UUID NOT NULL REFERENCES curriculum_frameworks(id) ON DELETE CASCADE,
  stage TEXT NOT NULL CHECK (stage IN ('early-years', 'lower-primary', 'upper-primary', 'junior-school', 'senior-school')),
  publisher TEXT NOT NULL,
  title TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  source_version TEXT NOT NULL DEFAULT 'Unversioned catalogue reference',
  published_at DATE,
  retrieved_at TIMESTAMPTZ,
  checksum_sha256 TEXT CHECK (checksum_sha256 IS NULL OR checksum_sha256 ~ '^[a-f0-9]{64}$'),
  license_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (license_status IN ('unknown', 'public_metadata_only', 'open_license', 'permission_required')),
  attribution TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'catalogue_reference'
    CHECK (status IN ('catalogue_reference', 'retrieved', 'parsed', 'in_review', 'approved', 'rejected')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (framework_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS curriculum_sources_stage_status_idx
  ON curriculum_sources(framework_id, stage, status);

CREATE TABLE IF NOT EXISTS curriculum_import_batches (
  id UUID PRIMARY KEY,
  source_id UUID NOT NULL REFERENCES curriculum_sources(id) ON DELETE RESTRICT,
  source_sha256 TEXT NOT NULL CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  parser_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('staged', 'parsed', 'needs_review', 'approved', 'rejected', 'failed')),
  record_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS curriculum_import_batches_source_idx
  ON curriculum_import_batches(source_id, created_at DESC);

ALTER TABLE curriculum_topics
  ADD COLUMN IF NOT EXISTS source_id UUID REFERENCES curriculum_sources(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_locator TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS source_version TEXT NOT NULL DEFAULT '';

ALTER TABLE curriculum_outcomes
  ADD COLUMN IF NOT EXISTS source_id UUID REFERENCES curriculum_sources(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_locator TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS source_version TEXT NOT NULL DEFAULT '';
