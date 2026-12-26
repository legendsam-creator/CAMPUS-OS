-- Official KICD document acquisition, extraction runs and controlled human review.
CREATE TABLE IF NOT EXISTS curriculum_documents (
  id UUID PRIMARY KEY,
  source_id UUID NOT NULL REFERENCES curriculum_sources(id) ON DELETE RESTRICT,
  level_id UUID REFERENCES curriculum_levels(id) ON DELETE SET NULL,
  subject_id UUID REFERENCES curriculum_subjects(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  discovered_from TEXT NOT NULL,
  source_version TEXT NOT NULL DEFAULT '',
  published_at DATE,
  mime_type TEXT,
  byte_size BIGINT CHECK (byte_size IS NULL OR byte_size BETWEEN 0 AND 83886080),
  checksum_sha256 TEXT CHECK (checksum_sha256 IS NULL OR checksum_sha256 ~ '^[a-f0-9]{64}$'),
  storage_key TEXT,
  rights_status TEXT NOT NULL DEFAULT 'unknown' CHECK (rights_status IN ('unknown', 'metadata_only', 'open_license', 'permission_required')),
  attribution TEXT NOT NULL DEFAULT '',
  acquisition_status TEXT NOT NULL DEFAULT 'discovered' CHECK (acquisition_status IN ('discovered', 'acquired', 'blocked', 'failed')),
  extraction_status TEXT NOT NULL DEFAULT 'pending' CHECK (extraction_status IN ('pending', 'extracted', 'review_required', 'failed')),
  extracted_text_key TEXT,
  parser_name TEXT,
  parser_version TEXT,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  retrieved_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_id, canonical_url, source_version)
);
ALTER TABLE curriculum_documents
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending', 'approved', 'rejected', 'changes_requested')),
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS curriculum_documents_source_idx ON curriculum_documents(source_id, created_at DESC);
CREATE INDEX IF NOT EXISTS curriculum_documents_review_idx ON curriculum_documents(acquisition_status, extraction_status, created_at DESC);

CREATE TABLE IF NOT EXISTS curriculum_extraction_runs (
  id UUID PRIMARY KEY,
  document_id UUID NOT NULL REFERENCES curriculum_documents(id) ON DELETE CASCADE,
  parser_name TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'needs_ocr', 'failed')),
  extracted_text_key TEXT,
  page_count INTEGER CHECK (page_count IS NULL OR page_count >= 0),
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS curriculum_extraction_runs_document_idx ON curriculum_extraction_runs(document_id, started_at DESC);

ALTER TABLE curriculum_import_batches
  ADD COLUMN IF NOT EXISTS document_id UUID REFERENCES curriculum_documents(id) ON DELETE SET NULL;

ALTER TABLE curriculum_outcomes
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'reviewed', 'approved', 'published', 'rejected'));

CREATE TABLE IF NOT EXISTS curriculum_reviewers (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS curriculum_reviews (
  id UUID PRIMARY KEY,
  source_id UUID REFERENCES curriculum_sources(id) ON DELETE RESTRICT,
  document_id UUID REFERENCES curriculum_documents(id) ON DELETE RESTRICT,
  import_batch_id UUID REFERENCES curriculum_import_batches(id) ON DELETE RESTRICT,
  reviewer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'changes_requested')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(source_id, document_id, import_batch_id) = 1)
);
CREATE INDEX IF NOT EXISTS curriculum_reviews_batch_idx ON curriculum_reviews(import_batch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS curriculum_reviews_document_idx ON curriculum_reviews(document_id, created_at DESC);