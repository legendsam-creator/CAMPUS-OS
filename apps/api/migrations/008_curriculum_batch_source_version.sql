ALTER TABLE curriculum_import_batches
  ADD COLUMN IF NOT EXISTS source_version TEXT NOT NULL DEFAULT '';
