# CBC/CBE curriculum ingestion

CampusOS separates source retrieval, parsing, staging, review and publication. The current importer implements **structured draft staging**, not automatic PDF extraction or publication.

## Source and rights requirements

- Use the official KICD design for the correct education stage and learning area.
- Keep the original source file unchanged and retain its title, URL, publication/version information and attribution.
- Check the source's copyright/licence terms before reproducing its text. The source registry's `public_metadata_only` value is not a licence to copy a design.
- Do not submit textbook passages or other material without permission.
- Do not publish parser output automatically. All imported topics and outcomes are inserted with draft status and must be reviewed separately.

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
      "title": "<reviewed topic title>",
      "description": "<short topic description>",
      "sequence": 1,
      "sourceLocator": "Page 12, section 2.1",
      "sourceVersion": "<document edition or publication date>",
      "outcomes": [
        {
          "code": "OUTCOME-001",
          "description": "<specific learning outcome>",
          "sequence": 1,
          "sourceLocator": "Page 12, section 2.1.1"
        }
      ]
    }
  ]
}
```

Every topic must refer to an existing level/subject offering in the source's framework. Each outcome is linked to its topic and retains its source locator and version.

## Stage a batch

1. Sign in to CampusOS and obtain the source UUID from `GET /api/v1/curriculum/sources?frameworkId=<framework-uuid>`.
2. Keep the original KICD file and the parser-output JSON on the machine running the API.
3. Run:

```bash
npm run curriculum:import-json -- <source-id> <original-source-file> <parsed-records.json> <source-version> <parser-version>
```

The command applies pending migrations, computes SHA-256 from the original source bytes, validates the manifest and stages records in one database transaction. File paths are resolved from the API workspace working directory; absolute paths avoid ambiguity.

## Safeguards

- Import batches are deduplicated by source UUID, source SHA-256 and parser version.
- Reprocessing with a new parser version does not overwrite existing topics. Missing outcomes can be added without replacing existing outcomes.
- Invalid level/subject relationships or malformed records roll back the entire batch.
- The batch is marked `needs_review`; imported topics remain `draft`.
- Source and batch status, checksums, warnings and record counts are available through the authenticated curriculum source API.
- This command does not download KICD documents, extract PDF text, resolve copyright permissions, approve records or publish learning content. Those are separate controlled workflow stages.
