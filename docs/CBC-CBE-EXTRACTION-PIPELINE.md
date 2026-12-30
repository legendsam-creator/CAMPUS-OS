# CBC/CBE document acquisition, extraction and human review

## Source-of-truth rules

Use current official KICD curriculum designs and addenda for the Kenyan CBC/CBE structure and learning outcomes. The KICD catalogue, curriculum design PDFs and approved supplementary-material lists are different source types. An approved textbook list is not itself a curriculum design.

Record the exact document title, stage/grade, learning area, edition/version, publication date where available, canonical KICD URL, retrieval date, SHA-256 checksum, page/section locator and rights/attribution status. Do not infer curriculum content from textbooks or fill missing learning outcomes from memory.

Official catalogues:

- [Regular curriculum designs](https://kicd.ac.ke/cbc-materials/curriculum-designs/).
- [Lower Primary designs](https://kicd.ac.ke/cbc-materials/lower-primary/).
- [Upper Primary designs](https://kicd.ac.ke/cbc-materials/curriculum-designs/upper-primary-designs/).
- [Junior School designs](https://kicd.ac.ke/cbc-materials/curriculum-designs/junior-school-designs/).
- [Senior School designs](https://kicd.ac.ke/cbc-materials/curriculum-designs/senior-school-designs/).
- [Approved CBC course materials](https://kicd.ac.ke/cbc-materials/approved-cbc-course-materials/).

## Grade-level subject offering catalogue

Teacher allocations now reference a `curriculum_level_subjects` row, not a manually typed subject name. The grade-level catalogue is seeded from the KICD catalogue references above and records the verification date, grade/subject locator and official design URL.

The current snapshot distinguishes PP1/PP2, Grades 1–3, 4–6, 7–9 and Senior School Grades 10–12. Grade 7–9 and Senior School offerings are mapped from the grade-specific KICD online catalogue. Senior School pathways are STEM, Social Sciences, and Arts & Sports Science. Pathway electives and mathematics options are checked against the class pathway at allocation time. A subject not offered for the class grade is rejected by the API.

Catalogue entries are a controlled snapshot, not a claim that every learning outcome or pathway selection rule has been completely transcribed. Recheck KICD sources when the catalogue changes. Do not infer that a learner takes every Senior School elective: the school's pathway and learner subject choices remain relevant.

## Pipeline stages and commands

The commands run in the API workspace and require `DATABASE_URL`. The repository root exposes matching `npm run curriculum:*` scripts.

1. **Discover** links from a registered KICD source. The source UUID comes from `GET /api/v1/curriculum/sources?frameworkId=<framework-uuid>`.

   ```bash
   npm run curriculum:discover -- <curriculum-source-id>
   ```

   Discovery reads the source's registered HTTPS KICD catalogue page and stores matching PDF/DOCX/Google Drive document links as `discovered`. It does not claim that a file has been downloaded. Inspect document records with:

   ```sql
   SELECT id, title, canonical_url, level_id, subject_id, acquisition_status
   FROM curriculum_documents
   WHERE source_id = '<source-id>'
   ORDER BY title;
   ```

2. **Acquire** one discovered document:

   ```bash
   npm run curriculum:acquire -- <document-id>
   ```

   Discovery reads the catalogue's document anchors, including KICD's Google Drive `/file/d/<id>/preview` links, and normalizes them to download endpoints. Downloads are limited to HTTPS KICD and Google document hosts linked from the registered catalogue; every redirect is revalidated, including Google Docs download subdomains. Only PDF and DOCX payloads are accepted; maximum file size is 80 MB. The service verifies the PDF magic header or DOCX ZIP local-file signature, stores a UUID-named original in private local storage and records byte size, MIME type and SHA-256. Unit tests cover live catalogue link shape, subject matching, redirect allowlisting, size limits and file signatures.

When both `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (preferred; legacy `SUPABASE_SERVICE_ROLE_KEY` is also accepted) are set on the API server, acquisition uploads the original to the private Supabase bucket `curriculum-private` instead of relying on local storage. The database records the Supabase document ID, bucket, object path and checksum in the local document metadata. The Supabase secret key is server-only; never put it in `VITE_*` variables or browser code. New `sb_secret_*` keys are sent only in the `apikey` header; legacy service-role JWTs use the bearer header. If these variables are absent, the CLI retains its local-storage development fallback.

3. **Extract** the acquired document:

   ```bash
   npm run curriculum:extract -- <document-id>
   ```

   PDF text is extracted page by page with PDF.js. The layout-aware pass sorts positioned text fragments into reading-order lines and preserves large horizontal gaps as tab-separated columns; DOCX text is extracted with Mammoth. Text is stored in a separate `.txt` file, and extraction runs record parser/version, page count and warnings. This improves review of many tabular layouts but is not a reliable table parser: reviewers must compare every table, diagram and multi-column page with the original. For image-only PDF pages, optionally use:

   ```bash
   npm run curriculum:extract -- <document-id> --ocr
   ```

   OCR fallback requires locally installed Poppler `pdftoppm` and Tesseract with English language data. OCR is marked in extraction warnings; it is not a substitute for human comparison with the source. OCR is limited to 120 pages per run. The current extractor does not preserve full table layout, images, diagrams or page coordinates; reviewers must verify those against the original. When Supabase is configured, extracted page text, page hashes, extraction-run metadata and per-page comparison states are also written to the Supabase curriculum tables. Extracted pages with readable text are marked `review_required`, not `match`; pages with little text are marked `unreadable`. This is a review queue signal, not an automated proof that the extracted page matches the original.

4. **Review the source document.** A reviewer uses the CampusOS administration console to preview extracted text, check the original KICD document and record a decision. A document cannot be approved for structured import until it has been acquired and fully extracted. Scanned pages with missing text remain in `review_required` until resolved.

5. **Normalize and stage.** A human prepares a structured JSON manifest using only explicitly stated content and exact source locators. Then run:

   ```bash
   npm run curriculum:import-json -- <source-id> <original-file> <parsed-records.json> <source-version> <parser-version> <document-id>
   ```

   The importer validates the source framework/stage and grade-subject offering, writes topics, outcomes, learning experiences and assessment rubrics as drafts, preserves existing records and links the batch to the extracted source document. Re-import deduplication uses source checksum and parser version.

6. **Review and publish.** A curriculum reviewer checks the staged batch against the original source, records a decision and publishes only if the source and document reuse-rights status are explicitly `open_license`. A KICD page being publicly viewable does not establish an open licence. If reuse rights are unknown, `public_metadata_only` or `permission_required`, the content cannot be published. Rejection keeps topics unpublished and marks imported child records rejected; changes requested leaves the batch in review.

## Private storage and access control

Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (preferred; legacy `SUPABASE_SERVICE_ROLE_KEY` is also accepted) in the API runtime to enable private Supabase Storage. The bucket defaults to `curriculum-private`; override with `SUPABASE_CURRICULUM_BUCKET` only if the target bucket has matching private access policies and PDF/DOCX MIME restrictions. The Supabase secret key bypasses RLS and must remain server-side, stored in the deployment platform's encrypted secret store. Never add it to Git, frontend `VITE_*` variables, logs or client bundles. If Supabase variables are absent, the CLI uses `CURRICULUM_STORAGE_DIR` as a local development fallback. Set that directory outside the web root, keep it ignored by Git and restrict filesystem access.

The database stores document metadata and storage keys, not the original binary. Back up the database and the private document directory together. A missing local file makes its acquisition/extraction record incomplete.

## Reviewer provisioning

Only accounts explicitly listed in `curriculum_reviewers` and holding the school administrator role can use the review endpoints. Provision the initial reviewer through a controlled database migration or operator-approved SQL, for example:

```sql
INSERT INTO curriculum_reviewers (user_id, granted_by, is_active)
SELECT id, id, true
FROM users
WHERE email = lower('<approved-reviewer-email>') AND role = 'admin'
ON CONFLICT (user_id) DO UPDATE SET is_active = true;
```

Do not grant reviewer status to every school administrator. The review ledger records source-rights decisions, document decisions and batch decisions with reviewer identity and notes.

## Review APIs

- `GET /api/v1/admin/curriculum/review-queue`
- `GET /api/v1/admin/curriculum/documents/:documentId/preview`
- `POST /api/v1/admin/curriculum/documents/:documentId/review`
- `PATCH /api/v1/admin/curriculum/sources/:sourceId/rights`
- `POST /api/v1/admin/curriculum/import-batches/:batchId/review`

The source-rights endpoint requires an HTTPS evidence URL and review notes. It records an auditable rights attestation; reviewers must only mark `open_license` when the cited evidence actually permits the intended reuse.

## Current limitations

The pipeline discovers document links and acquires PDF/DOCX files from the registered KICD catalogues, extracts text and provides a human review/publish gate. It does not automatically produce correct structured curriculum JSON, understand all complex tables/diagrams, resolve legal permissions or guarantee complete coverage of all KICD learning areas. Curriculum content must remain unpublished until verified against the exact official design and reuse rights are confirmed.