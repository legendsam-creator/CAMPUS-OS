# CampusOS

CampusOS is a school-first digital learning environment. This repository contains an early working software slice, not a production school platform.

## Accepted architecture

CampusOS is **school-local-first** (ADR-010). Each school can run the API and standard PostgreSQL database on infrastructure it controls. Student and teacher devices use an installable web app, cache downloaded resources and locally created work, and synchronise with the school's server when connected.

An optional cloud control plane may later support software distribution and central fleet administration. It is not required for lessons, assignments or local synchronisation and is not implemented in this slice. Managed PostgreSQL and hosted CI may be used for development/testing only; they are not runtime dependencies. The application uses standard PostgreSQL to avoid provider lock-in. Custom hardware and a custom OS are deferred.

See docs/ADR-010-school-local-first.md, docs/FULL-SOFTWARE-ROADMAP.md, docs/ACADEMIC-CALENDAR.md, docs/ATTENDANCE-WORKFLOW.md, docs/TIMETABLE-AND-TEACHER-ALLOCATION.md, docs/CURRICULUM-INGESTION.md and docs/CBC-CBE-EXTRACTION-PIPELINE.md for architecture, delivery scope and operational workflows.

## Implemented

- Student, teacher and school administrator PWA workspaces.
- Fastify API with JWT authentication and server-side role/class checks.
- PostgreSQL schema for schools, classes, users, resources, assignments, notes, submissions, audit events and a versioned curriculum catalogue.
- IndexedDB caching for resources, notes, drafts, pending submissions and returned marks.
- Offline submission queue, idempotency protection, signed server receipts and per-record retry isolation so one failed queued item does not block other work.
- Teacher inbox, marking, class resource/assignment authoring and student feedback retrieval.
- School administrator overview, class and account management, plus school-scoped academic-year and term setup with active-period, date-range and overlap constraints, and teacher daily attendance registers with full-roster validation, audit events and learner attendance history; teacher-to-class-subject allocation; and term-scoped timetable periods with class/teacher conflict constraints.
- Kenya CBC/CBE curriculum index covering PP1–PP2 and Grades 1–12, with grade-level learning areas, Senior School pathways and links to official KICD curriculum designs. The catalogue does not invent syllabus topics or learning outcomes.
- Attributed KICD source registry, SHA-256 import-batch provenance, parser-version tracking and a structured draft-only curriculum import service for topics, learning outcomes, learning experiences and assessment rubrics. Imported records retain source locators and remain drafts; existing records are not overwritten. See docs/CURRICULUM-INGESTION.md.
- Fictional Grade 10 demo seed and API integration-test source.

## Not yet implemented

PDF/document retrieval and extraction, full reviewed Kenyan curriculum content approval and original learning library; complete school administration and teacher workflows; ICT, aviation technology and construction simulators; complete multi-device conflict resolution; production identity/recovery and staff MFA; device management; database row-level security and independent tenant-isolation audit; automated timetable generation, curriculum-linked teacher/subject eligibility and room/resource conflict management; optional cloud control plane; public deployment; real-device offline verification.

This is a development foundation. Use fictional data only.

## Requirements and setup

- Node.js 22 or newer
- npm
- A reachable standard PostgreSQL database

**Docker is not required.** The setup script does not install or start a database. Copy .env.example to .env, set DATABASE_URL to a reachable PostgreSQL connection, and replace JWT_SECRET and RECEIPT_SIGNING_SECRET with different random values of at least 32 characters. Keep .env private; it is ignored by Git.

API_HOST defaults to 127.0.0.1, so development services are local to the computer. For a school-controlled server that must accept connections from the school LAN, set API_HOST=0.0.0.0 only after configuring the host firewall and approved network access. Never expose the development API directly to the public internet. The Vite development and preview servers bind to localhost by default.

Run setup-campusos.ps1 from the repository root. It installs npm dependencies, applies the migration and seeds fictional demo records. Then run npm run dev:api and npm run dev:web in separate terminals and open http://localhost:5173. API health: http://localhost:4100/health.

For cloud development/testing, a managed PostgreSQL connection string may be used. For the eventual school runtime, use a school-controlled PostgreSQL server. Do not use a development database for real learner data.

## Demo workflow

Sign in while connected to download class resources. Go offline, open cached resources, save notes and draft an assignment. Submit offline; the app records a pending item without claiming server receipt. Reconnect and sync to receive a server receipt. A teacher can review the class inbox, mark work and return feedback for the student.

## API routes

POST /api/v1/auth/login; GET /api/v1/me; GET /api/v1/curriculum/frameworks; GET /api/v1/curriculum/sources; GET /api/v1/curriculum/levels; GET /api/v1/curriculum/subjects (requires frameworkId and levelId); GET /api/v1/curriculum/topics; GET /api/v1/curriculum/topics/:topicId/outcomes; GET /api/v1/curriculum/topics/:topicId/learning-experiences; GET /api/v1/curriculum/topics/:topicId/assessment-rubrics; GET /api/v1/student/resources; GET /api/v1/student/assignments; GET/POST /api/v1/student/notes; GET/POST /api/v1/student/submissions; GET/POST /api/v1/teacher/resources; GET/POST /api/v1/teacher/assignments; GET /api/v1/teacher/submissions; PATCH /api/v1/teacher/submissions/:submissionId/mark; GET /api/v1/admin/overview; GET/POST /api/v1/admin/academic-years; GET/POST /api/v1/admin/academic-years/:academicYearId/terms; GET /api/v1/teacher/attendance/roster; POST/GET /api/v1/teacher/attendance; GET /api/v1/student/attendance; GET/POST /api/v1/admin/teacher-subject-assignments; GET/POST /api/v1/admin/timetable; GET /api/v1/teacher/timetable; GET /api/v1/student/timetable; GET/POST /api/v1/admin/classes; GET/POST /api/v1/admin/users.

## Validation

With DATABASE_URL configured, run npm run test:api and npm run build. The integration tests are skipped when DATABASE_URL is absent; a skipped suite is not a passing integration test.

Before a school pilot, complete tenant-isolation/RLS, threat-model, Kenyan data-protection and child-data reviews, key management, backup/restore drills, accessibility checks, content licensing, real-device offline tests, school agreements and operational ownership.