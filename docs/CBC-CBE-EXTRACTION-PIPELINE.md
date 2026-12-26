# CBC/CBE document extraction pipeline

## Source-of-truth rules

The Kenyan CBC/CBE curriculum structure and learning outcomes must come from current official KICD curriculum designs and addenda. The KICD catalogue and approved supplementary-material lists are not interchangeable: a list of approved course books is not itself a curriculum design. Record the exact document title, stage/grade, version, publication date where available, canonical KICD URL, retrieval date, SHA-256 checksum, page/section locator and rights/attribution status.

Official starting catalogues:

- Senior School designs: https://kicd.ac.ke/cbc-materials/curriculum-designs/senior-school-designs/
- Junior School designs: https://kicd.ac.ke/cbc-materials/curriculum-designs/junior-school-designs/
- Regular curriculum designs: https://kicd.ac.ke/cbc-materials/curriculum-designs/regular-curriculum-designs/
- Approved CBC course materials: https://kicd.ac.ke/cbc-materials/approved-cbc-course-materials/

## Pipeline stages

1. **Discover** — identify the authoritative design/addendum for a stage, grade and learning area. Store the canonical URL and bibliographic metadata.
2. **Acquire** — retrieve only from an official source, retain the original file and compute SHA-256. Do not treat a URL or a catalogue listing as proof that a file was downloaded.
3. **Rights gate** — record licence/permission status and attribution. If reuse rights are unclear, permit metadata and internal review only; do not publish copied text.
4. **Extract** — extract text and page structure while preserving headings, tables, numbering and page coordinates. Record parser name/version and warnings. OCR is a fallback for image-only pages and must be marked as OCR-derived.
5. **Normalize** — map only explicit curriculum structures into the import JSON contract: level, learning area, strand/topic, sub-strand, specific learning outcome, suggested learning experience and assessment rubric. Preserve exact page/section locators.
6. **Validate** — check the source framework/stage, grade-subject offering, sequence, required fields, duplicate codes and source locators. Never invent missing outcomes or infer content from textbooks.
7. **Stage** — use `npm run curriculum:import-json`. The importer is idempotent by source checksum and parser version, writes drafts, records counts/warnings and does not overwrite existing topics or outcomes.
8. **Review** — a curriculum reviewer compares every staged item with the cited KICD page/section, checks rights and records corrections. No automatic publication.
9. **Approve and publish** — only reviewed, rights-cleared content may move into the learner catalogue. Retain version history and provenance.

## Existing implementation

- KICD source registry for Early Years, Lower Primary, Upper Primary, Junior School and Senior School.
- Source provenance fields and SHA-256 import-batch deduplication.
- Versioned structured JSON import with framework/stage/grade-subject validation, source locators, warnings and draft-only writes for topics, learning outcomes, learning experiences and assessment rubrics. Re-imports append missing records but do not overwrite existing records.
- Curriculum browser exposes the catalogue and source/import history.

## Not yet implemented

Automated KICD document retrieval, durable original-document storage, PDF/DOCX extraction, OCR, parser orchestration, reviewer assignment, approval/publishing controls and a complete verified topic/outcome dataset. The current importer accepts already-extracted structured JSON; it is not a PDF extractor. Learner-facing API routes return learning experiences and rubrics only after both the record and its parent topic have been approved/published. Do not mark a stage or subject complete until its official designs have been inventoried, extracted, reviewed and rights-checked.
