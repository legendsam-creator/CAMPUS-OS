-- Prevent duplicate processing of the same source bytes with the same parser build.
CREATE UNIQUE INDEX IF NOT EXISTS curriculum_import_batches_source_digest_parser_key
  ON curriculum_import_batches(source_id, source_sha256, parser_version);
