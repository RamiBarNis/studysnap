# Shared Homework Implementation Plan

**Goal:** One published homework catalogue, with personal progress and sessions per student.
**Architecture:** A new `studybrain_assignments` table is the shared source. `js/shared-homework.js`
(pure functions) projects its rows onto each user's existing tasks. `src/sync.mjs` keeps syncing
the private workspace and loads the catalogue after each confirmed sync.
**Tech stack:** Vanilla JS, Supabase, node:test, Playwright.
**Spec:** `docs/superpowers/specs/2026-12-23-shared-homework-design.md`
**Execution:** inline, on branch `shared-homework`. No production writes or deployment without approval.

## Constraints

- PDFs, submission status and personal evidence never enter the catalogue.
- Existing task IDs never change; a task is linked through `sharedId`. Files and timers depend on IDs.
- Payload version is 3. The old client refuses it, so do not sign in to a real account with the
  new code before release.

## Tasks

- [x] 1. **Task format and merge** (`js/task-backup.js`, `src/sync-merge.mjs`): stable checklist IDs,
      shared fields, preferences, per-exercise merge. Tests: `backup`, `sync`.
- [x] 2. **Catalogue logic** (`js/shared-homework.js`): `canonicalId(url)`, `fromScan(report, rows)`,
      `apply(tasks, rows, prefs, today, keepIds)` returning `{tasks, pending}`,
      `matchTask(tasks, row)`. Tests: `shared-homework`.
- [x] 3. **Task fixes** (`js/app.js`): overdue items, bulb confirmation, saved in-progress status,
      deleted checklist, shared-task details.
- [x] 4. **Timer** (`js/pomodoro.js`): `finish(id)`, remove hard-coded subjects. Tests: `timer`.
- [x] 5. **Database** (`supabase/migrations/20261223170000_shared_assignments.sql`): tables, RLS,
      validation. Tested in an embedded Postgres as admin, student and anonymous.
- [x] 6. **Sync and UI** (`src/sync.mjs`, `src/catalog.mjs`, `index.html`, CSS): version upgrade,
      revision-first polling, sign-in screen, course picker, link decisions, publishing screen.
- [x] 7. **Browser test** (`tests/shared-browser.cjs`): admin and two students against a simulated
      backend, followed by the existing regression suites.
- [x] 8. **Docs and skill**: README and `biu-homework-scan` publishing flow.
- [ ] 9. **Release, needs Arik**: Google status, migration, admin row, backup rehearsal, deployment.
