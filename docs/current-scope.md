# CampusOS implementation scope

## Architecture decision

The accepted direction is **school-local-first with an optional cloud control plane**, documented in ADR-010.

A school-controlled host runs the CampusOS API and standard PostgreSQL database. Student and teacher devices use the installable web client and synchronise with that local server over the school network. Core teaching and learning workflows must not require an internet connection or a vendor-managed runtime database.

Managed PostgreSQL, GitHub and hosted CI are development/testing conveniences only. The production data layer remains standard PostgreSQL so a school can operate it locally or migrate providers without application-specific rewrites. Docker is not required for development or deployment.

The optional cloud control plane is a future capability for software distribution, fleet administration and central status. It is not part of the current implementation and must not become a dependency for lessons, assignments or local synchronisation. Specialised hardware and a custom OS remain deferred.

## Implemented in this source slice

- Shared student/teacher PWA.
- Demo login with signed bearer tokens and API-side role/class checks.
- School/class scoped resource and assignment retrieval.
- IndexedDB storage for resources, notes, drafts, pending submissions and returned marks.
- Offline-first note and assignment drafting.
- Submission queue with stable client ID, idempotent server handling and signed receipt.
- Teacher inbox, marking and student retrieval of feedback.
- PostgreSQL migration and fictional Grade 10 demo seed.
- API integration-test source.

## Not implemented or not yet proven

- Full Kenyan curriculum atlas, complete lesson/content authoring and administration workspace.
- Interactive ICT, aviation technology, building/construction and other elective simulators.
- Complete multi-device conflict resolution, per-device sync cursors, server epochs, signed change feed and restore reconciliation.
- Production school identity provider, account recovery, staff MFA, device enrolment or kiosk/lockdown.
- Database row-level security or independently tested tenant isolation; current access checks are in the API layer.
- Optional cloud control plane, update distribution, fleet telemetry or public deployment.
- Real-device Android/browser offline verification, backup/restore drills, threat model, privacy/DPIA and independent security review.

## Development and validation

- Source control: private GitHub repository.
- Automated validation: hosted CI runners; no Docker installation is required on the developer's laptop.
- Database for CI/development: standard PostgreSQL, which may be hosted temporarily for development/testing.
- Runtime target: school-controlled PostgreSQL and CampusOS services on the school network. No managed development database is a runtime dependency.
- Use fictional data only. Never upload real learner or staff data to GitHub, CI logs or development databases.

Treat this build as a development foundation until dependencies install, migrations apply, all API integration tests pass, web build succeeds, real-device offline tests pass and independent security/privacy/operational review is complete.