# ECF Flow — Examination Cell Management

Production-grade examination management for colleges: seating arrangements, supervision
allocation, question papers, and print-ready Gate Copy, Door Copy, Attendance Sheet and
Seating Chart documents in HTML, PDF, DOCX and XLSX — all derived from one saved seating
plan.

## Features

- Deterministic seating strategies with room-capacity validation and immutable seating versions
- Student import from Excel with column mapping, validation and duplicate detection
- Blocks and rooms with bench / seat capacity derivation
- Supervision allocation from the office teacher-availability workbook
- Question bank and paper composer in the college format
- Uploadable college templates (`.docx`, `.xlsx`, `.pdf`) with placeholder fill
- Role-based access (Administrator, Exam Coordinator, Invigilator, Viewer) with mandatory
  TOTP two-factor authentication, account lockout and a PII-stripped audit log
- Institution branding: name, code and logo are configurable; an uploaded logo takes
  precedence over the ECF mark
- Account emails restricted to Gmail, Yahoo and Outlook; a mobile number is required for
  every new account

## Getting started

```bash
npm install
npm run dev
```

On first launch there are no accounts. Create the first administrator account, enrol
two-factor authentication, then follow the dashboard workflow: create an examination,
import students, configure blocks and rooms, generate seating, and produce the document
pack.

## Build

```bash
npm run typecheck
npm run build:web   # production build -> dist-web
```

## Project structure

```
src/
  app/          routing
  components/   layout, ui, branding, documents, supervision, excel, seating, auth
  pages/        dashboard, examinations, students, rooms, seating, documents,
                templates, qbank, supervision, settings, auth, landing
  services/     excel, seating, documents, security, repositories, db
  stores/       auth, settings, exams, ui
  types/        domain model
  utils/        formatting, seating helpers, account validation
public/         app icon, manifest, robots
```

## Notes

- Every seating-dependent document is derived from a saved `SeatingArrangement` and records
  its `sourceSeatingVersion`. Regenerating a document creates a new version; history is
  never overwritten.
- Feature code accesses persistence only through `src/services/repositories/*`, so the
  storage adapter can be replaced by a central API without changing exam-cell workflows.
- Bundled sample layouts are labelled provisional. Upload the institution's official
  templates for production documents.
