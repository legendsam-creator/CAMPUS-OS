# School academic calendar

The academic calendar is school-scoped and is managed by a school administrator.

## Academic years

- Each school can create named academic years with start and end dates.
- Status values are `planned`, `active` and `closed`.
- A database partial unique index allows at most one active academic year per school.
- Date ranges are inclusive and the end date cannot precede the start date.

API:
- `GET /api/v1/admin/academic-years`
- `POST /api/v1/admin/academic-years`

Example request body:

```json
{
  "name": "Academic Year 2027",
  "startDate": "2027-01-01",
  "endDate": "2027-12-31",
  "status": "planned"
}
```

## Terms

Terms belong to one academic year and are constrained to that year's date range.

- Each term has a name, sequence (1–6), date range and status.
- Term date ranges cannot overlap within the same academic year.
- Term writes lock the parent academic-year row so concurrent requests cannot bypass the overlap check.
- Only one term may be active per academic year.
- An active term requires its academic year to be active.
- School ownership is enforced by a composite foreign key, not only by API filtering.

API:
- `GET /api/v1/admin/academic-years/:academicYearId/terms`
- `POST /api/v1/admin/academic-years/:academicYearId/terms`

Dates are returned as ISO `YYYY-MM-DD` strings, without timezone conversion. Calendar writes and their audit events are committed in the same transaction.

## Scope

This is the academic-year and term foundation. Timetable periods, teacher/subject allocations, room allocation, attendance and calendar editing/closure workflows remain separate implementation work. The current API is not a substitute for a complete school timetable.


## Class attendance (initial API foundation)

Teachers can record attendance for learners in their assigned class using `POST /api/v1/teacher/attendance`. Each record has one of four statuses: `present`, `absent`, `late` or `excused`. Repeated submissions for the same class/date update existing learner records rather than creating duplicate sessions. The API rejects duplicate learner IDs and learners outside the teacher's active class roster.

- `GET /api/v1/teacher/attendance` returns the teacher's class records, optionally filtered by `attendanceDate=YYYY-MM-DD`.
- `GET /api/v1/student/attendance` returns the signed-in learner's recent attendance history.
- Attendance writes and their audit event are committed in one database transaction.
- Composite school/class foreign keys enforce tenant and roster ownership in PostgreSQL.

This is an API foundation only; an attendance-taking interface, administrator reporting, correction/approval workflow and offline attendance queue are not yet implemented.
