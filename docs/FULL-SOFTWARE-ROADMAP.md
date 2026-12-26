# CampusOS full-software delivery roadmap

## Product direction

CampusOS is a school-local-first learning and school operations platform. The school must be able to run its core service on infrastructure it controls, serve devices over its local network, and continue essential classroom work when the internet is unavailable. A cloud control plane may later simplify software distribution and fleet administration, but it must not become a runtime dependency for lessons, assignments, submissions or local synchronisation.

The first delivery target is a Kenyan secondary-school deployment, with an extensible curriculum model. Curriculum content must be original or properly licensed; the platform must not reproduce copyrighted textbook material without permission.

## User workspaces

### Learner
- Personal learning dashboard and school/class timetable.
- Curriculum browser organised by CBC stage, PP1–PP2, Grades 1–12, learning area and Senior School pathway.
- Downloadable lessons and learning resources, available offline.
- Notebook, saved progress and learning history.
- Assignments, assessments, offline drafts and queued submissions.
- Submission receipts, returned marks and teacher feedback.
- Accessible PWA experience on supported desktop and Android browsers.

### Teacher
- Assigned classes, subjects and learner roster.
- Lesson and resource authoring, review and publishing.
- Assignment and assessment authoring, deadlines and class distribution.
- Submission inbox, marking rubrics, feedback and return workflow.
- Class progress and assessment reports.
- Offline access to previously downloaded teaching resources; safe queued changes where supported.

### School administrator
- School profile, academic years, terms, classes, streams and subjects.
- Staff and learner accounts, invitations, activation, recovery and role assignment.
- Class/subject teacher assignments and timetable management.
- Resource and curriculum publishing controls.
- Audit history, exports, school settings and operational status.
- Strict school-scoped permissions; administrators must not gain access to another school's records.

## Learning and practical modules

- Kenyan curriculum atlas and original learning-content library, with configurable grade/form and subject structures.
- Assessment engine supporting practice questions, quizzes, assignments, marking and progress tracking.
- ICT learning activities and safe, browser-based practice environments.
- Aviation technology learning modules and conceptual simulators.
- Construction technology learning modules and conceptual simulators.
- A modular extension interface so additional subjects and practical labs can be added without rewriting the core platform.

## Offline and synchronisation requirements

- Cache the application shell and explicitly downloaded learning resources.
- Partition all local learner data by authenticated school and user identity.
- Keep notes, drafts and pending submissions locally until the server acknowledges them.
- Use stable client-generated UUIDs and idempotency keys for retryable writes.
- Never display a server-received state until a server receipt is returned.
- Define conflict rules for notes, drafts, content versions and multi-device edits.
- Recover safely after browser restarts, network loss, duplicate requests and partial synchronisation.
- Provide clear storage usage, sync status and recoverable error states.

## Security, privacy and trust

- Enforce role, class and school authorization in every API route.
- Enforce school ownership in PostgreSQL relationships; add and independently verify row-level protections where appropriate.
- Use secure password hashing, short-lived sessions, staff MFA, account recovery and signing-key rotation.
- Protect secrets and production configuration; never commit real credentials.
- Maintain tamper-evident audit events for sensitive administrative and academic actions.
- Define data minimisation, retention, export, correction and deletion workflows.
- Complete Kenyan data-protection and child-data reviews before any real learner information is used.
- Use fictional data only in development and CI.

## School deployment and operations

- Standard PostgreSQL and portable SQL migrations.
- Node.js 22+ API and installable web PWA.
- No Docker requirement for the developer setup or basic school installation.
- School-controlled host and local-network deployment, with explicit firewall guidance.
- Documented install, upgrade, backup, restore, monitoring and disaster-recovery procedures.
- Optional cloud control plane for signed software releases, fleet status and licence administration only.
- No public exposure of development services and no mandatory paid cloud database for school runtime.

## Delivery milestones

### P0 — Reliable foundation and tenant safety
- Ordered, transactional migrations and repeatable setup.
- Account-scoped offline storage and synchronisation.
- Database-level school ownership constraints.
- API authorization and cross-school regression tests.
- Automated build and PostgreSQL-backed CI.

### P1 — School administration and identity
- Admin workspace and secure account/class/subject management.
- Staff and learner lifecycle, recovery and session controls.
- School-scoped academic-year and term management, including active-period constraints, term date validation, overlap prevention and audit events. Timetable and staff allocation remain separate work. Teacher attendance APIs now provide the first attendance workflow foundation.
- Audit and school configuration.
- Daily teacher attendance registers with full active-roster validation, correction by re-saving a dated register, transactional audit events and learner attendance history. See docs/ATTENDANCE-WORKFLOW.md.

### P2 — Complete teaching and learning workflows
- Teacher authoring and publishing workspace.
- Student curriculum and learning dashboard.
- Assessment authoring, marking rubrics and feedback.
- Reliable offline sync and multi-device conflict handling.

### P3 — Kenyan curriculum and content
- Versioned CBC/CBE structure from Early Years through Senior School, including the three Senior School pathways and grade-level learning-area mappings.
- Maintain an attributed, stage-specific KICD source registry, SHA-256-identified and deduplicated import batches, parser/version metadata, warnings and source locators on ingested topics, outcomes, learning experiences and assessment rubrics. Structured import tables and draft-only ingestion now cover all four record types; learner-facing routes withhold unapproved content.
- Build the controlled document retrieval, parsing, human-review and approval workflow for official KICD strands, sub-strands, specific learning outcomes, suggested learning experiences and assessment rubrics; publish only after review and rights checks. The extraction contract and rights gates are specified in docs/CBC-CBE-EXTRACTION-PIPELINE.md; retrieval, PDF/DOCX extraction, OCR and approval tooling remain unimplemented.
- Original, reviewed content for each approved subject/level.
- Content metadata, attribution/licensing and release workflow.
- Search, download packs and offline availability.

### P4 — Practical learning labs
- ICT activities.
- Aviation technology learning and conceptual simulation.
- Construction technology learning and conceptual simulation.
- Safe execution boundaries and accessible alternatives.

### P5 — School operations and reporting
- Teacher-to-class-subject allocation and term-scoped timetable periods are now implemented as a first management slice, with school-scoped ownership and database constraints against class and teacher double-booking. Attendance also has a daily register UI, full-roster API validation and learner history. See docs/TIMETABLE-AND-TEACHER-ALLOCATION.md and docs/ATTENDANCE-WORKFLOW.md. Automated timetable generation, bell schedules, rooms/equipment, qualification checks, substitutions and reporting remain outstanding.
- Exports and operational dashboards.
- Optional control-plane integration without moving core learner data off school infrastructure.

### P6 — Pilot readiness
- Independent security and privacy review.
- Accessibility and supported-device verification.
- Two-account and multi-device offline tests.
- Backup/restore and upgrade drills.
- School agreements, training and operational ownership.
- No production claim until all release gates are evidenced.

## Current repository baseline

The repository currently contains an early student/teacher/administrator vertical slice: React/TypeScript PWA, Fastify API, PostgreSQL, IndexedDB caching, offline notes/submission queue, signed submission receipts, teacher resource/assignment authoring, school class/account management and a CBC/CBE curriculum index for PP1–PP2 and Grades 1–12, with Junior/Senior School stage mapping, Senior School pathways and KICD source links. Detailed topic/outcome content remains an ingestion and review task. The repository now has a KICD source registry, import-batch provenance schema and read-only source-history API, but it does not yet retrieve, parse or publish official curriculum documents. It is not yet the full platform.

The active feature branch `fix/offline-account-isolation` is addressing account-scoped browser storage and database-level school ownership. The account-switch lifecycle fix and relational integrity migration are being validated through CircleCI. This roadmap is a delivery plan, not a claim that the listed modules are already implemented.
