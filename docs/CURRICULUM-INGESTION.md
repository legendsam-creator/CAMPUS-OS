# CBC/CBE curriculum ingestion

CampusOS separates official source discovery, local acquisition, extraction, structured staging, human review and publication. The pipeline commands acquire and extract KICD-linked PDF/DOCX documents; the structured importer still requires a human-prepared JSON manifest.

## Source and rights requirements

- Use the official KICD design for the correct education stage, grade and learning area.
- Keep the original source file unchanged and retain title, canonical URL, publication/version information, checksum and attribution.
- Check the source's copyright/licence terms before reproducing text. A public KICD URL or catalogue entry is not a licence to copy or publish a curriculum design.
- Do not submit textbook passages or other material without permission.
- Do not publish parser output automatically. Imported topics, outcomes, experiences and rubrics are drafts until a designated curriculum reviewer approves the batch and confirms open reuse rights.

## Acquire and extract official documents

The detailed pipeline, allowlist, storage rules, reviewer provisioning and commands are in [CBC-CBE-EXTRACTION-PIPELINE.md](CBC-CBE-EXTRACTION-PIPELINE.md).

```bash
npm run curriculum:discover -- <curriculum-source-id>
npm run curriculum:acquire -- <document-id>
npm run curriculum:extract -- <document-id>
# Optional scanned-PDF fallback (Poppler + Tesseract required)
npm run curriculum:extract -- <document-id> --ocr
```

Original files and extracted text are stored in a private local directory configured by `CURRICULUM_STORAGE_DIR`, not in Git or public web storage. The extractor preserves page separators and records parser warnings; complex tables, images and diagrams require direct human inspection.

## Structured parser output

Create a UTF-8 JSON manifest containing `records` and optional `warnings`. The following is a schema illustration only; its wording is not KICD curriculum content:

```json
{
  "warnings": ["Review extracted headings against the original design."],
  "records": [
    {
      "levelId": "<existing curriculum level UUID>",
      "subjectId": "<existing curriculum subject UUID>",
      "code": "SOURCE-TOPIC-001",
      "title": "<verified topic title>",
      "description": "<short verified topic description>",
      "sequence": 1,
      "sourceLocator": "Page 12, section 2.1",
      "sourceVersion": "<document edition or publication date>",
      "outcomes": [
        {
          "code": "OUTCOME-001",
          "description": "<verified specific learning outcome>",
          "sequence": 1,
          "sourceLocator": "Page 12, section 2.1.1"
        }
      ]
    }
  ]
}
```

Every topic must refer to an existing level/subject offering in the source's framework. Each child record retains its source locator and version. Never invent a missing outcome, learning experience or assessment criterion.

## Stage a batch

Run with the original acquired source file, not the extracted text file, so the importer computes the original file's SHA-256:

```bash
npm run curriculum:import-json -- <source-id> <original-source-file> <parsed-records.json> <source-version> <parser-version> <document-id>
```

The document ID binds the import batch to a record whose source matches and whose acquisition and extraction are complete. It may be omitted only when staging an isolated draft for internal testing; batches without a linked document cannot be approved or published. The command applies migrations, validates the manifest and stages all records in one transaction.

## Safeguards

- Import batches are deduplicated by source UUID, source SHA-256 and parser version.
- Reprocessing with a new parser version does not overwrite existing topics. Missing child records can be appended without replacing existing records.
- Invalid level/subject relationships or malformed records roll back the entire batch.
- The batch is marked `needs_review`; topics and child records remain unpublished.
- Reviewer access is restricted to the explicit `curriculum_reviewers` allowlist and school administrators.
- Publishing requires an explicit source-rights decision of `open_license`, a reviewed document and a batch approval. The reviewer ledger stores decisions and notes.
- Learner-facing topic, outcome, learning-experience and rubric endpoints expose only published records.

The importer does not automatically decide rights, normalize source text into curriculum JSON, approve records or publish content. Those remain controlled human decisions.