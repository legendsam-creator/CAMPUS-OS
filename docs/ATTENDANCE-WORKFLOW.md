# Attendance workflow

## Scope

The current attendance slice supports teacher-led daily class registers, learner attendance history and school-scoped records. It is a development workflow and must use fictional data until the school privacy, identity and operational controls are approved.

## Teacher workflow

1. Sign in with a teacher account assigned to a class.
2. Open **Daily class register** and select the attendance date.
3. Load the active learner roster. Previously recorded marks are returned for correction; unmarked learners remain explicitly unmarked.
4. Mark every active learner as present, absent, late or excused. A short optional note may be recorded.
5. Save the complete register. The API rejects duplicate learners, learners outside the teacher's assigned class and incomplete registers.
6. The server writes the session, learner marks and audit event in one transaction. A successful response includes status totals.
7. Reopen the date to review the saved register.

## Learner workflow

- `GET /api/v1/student/attendance` returns only the authenticated learner's recent attendance records.
- Learners cannot create or alter attendance records.

## API routes

- `GET /api/v1/teacher/attendance/roster?attendanceDate=YYYY-MM-DD`
- `POST /api/v1/teacher/attendance`
- `GET /api/v1/teacher/attendance?attendanceDate=YYYY-MM-DD`
- `GET /api/v1/student/attendance`

## Integrity and authorization

- Teacher access is role-checked and scoped to the teacher account's assigned class.
- The submitted roster is compared with active student accounts in that school and class.
- Database composite foreign keys bind sessions, learners and markers to the same school and class.
- One session exists per school/class/date; one record exists per session/learner.
- Writes and audit events are transactional.
- A register must include every active learner. A partial submission is rejected rather than silently presented as a complete class register.

## Remaining attendance work

The current slice does not yet include attendance corrections with a reason history, guardian notifications, attendance policy configuration, term-level reports, bulk exports, approval of retrospective edits or offline attendance sync. These require explicit retention, privacy and audit rules before implementation.
