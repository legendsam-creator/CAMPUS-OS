# Teacher/subject allocation and timetable

## Data model

Migrations `011_teacher_subject_timetable.sql` and `013_grade_subject_offerings.sql` add:

- `teacher_subject_assignments`: a school-owned mapping of class, active teacher and a KICD curriculum subject ID and grade-level offering. Subject code/name are copied from the catalogue, not entered by the administrator.
- `timetable_entries`: a term-scoped weekday/period with start/end times, optional room and a reference to a valid teacher/subject allocation.

The database uses composite school-scoped foreign keys. A class can have only one allocation for a subject code. A class cannot have two entries in the same period, and a teacher cannot be booked in two classes in the same period for the same term. API writes also serialize timetable changes by school/term/day and reject time overlaps for either the class or teacher, even when different period numbers are supplied.

## Administrator workflow

1. Create the academic year and terms first.
2. Create teacher accounts and classes.
3. Set a Senior School class pathway where applicable. Then load `GET /api/v1/admin/classes/:classId/subject-offerings` and allocate a teacher to one of the verified offerings using `POST /api/v1/admin/teacher-subject-assignments` with `classId`, `teacherId` and `subjectId`.
4. Review allocations with `GET /api/v1/admin/teacher-subject-assignments`.
5. Add timetable periods using `POST /api/v1/admin/timetable`, referencing an allocation and a non-closed term.
6. Read the timetable using `GET /api/v1/admin/timetable?termId=...`.

Weekday values are ISO-style: Monday = 1 through Sunday = 7. Period numbers are 1–16. Times use 24-hour `HH:MM`.

Teachers and learners can read their own timetable for the currently active term through `GET /api/v1/teacher/timetable` and `GET /api/v1/student/timetable`. The teacher route returns only periods allocated to that teacher; the learner route returns only the authenticated learner's class timetable.

## Current limitations

This is the first allocation and timetable foundation, not a complete scheduling engine. It binds allocations to grade-level KICD offerings and validates Senior School pathway restrictions, but it does not yet enforce teacher qualification/registration eligibility, bell schedules, breaks, room capacity/equipment, parallel teaching groups, substitution, timetable versioning or automated conflict resolution. KICD offering mappings must be rechecked whenever the official catalogue changes.
