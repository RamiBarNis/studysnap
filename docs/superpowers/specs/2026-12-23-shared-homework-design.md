# Shared homework with personal progress

Status: awaiting approval. Target: Sunday 2026-12-27.

## Goal

Arik pulls homework from Lamda once. Every signed-in student sees it, marks their
own progress and accumulates their own study sessions.

## Decisions

- Anyone with a Google account can enter. No invite code.
- Instructor PDFs are never shared. Students get a link to the assignment in Lamda.
- Arik is the only publisher.
- The existing Supabase project and per-user workspace sync stay in place.

## Data

`studybrain_admins(user_id)`: one row, Arik. Not writable from the app.

`studybrain_assignments`:

| Column | Meaning |
|---|---|
| `id` | Stable Lamda ID, e.g. `lamda:assign:3278565` or `lamda:vpl:3254938` |
| `course`, `title`, `instructions` | Text shown to students |
| `due_date` | Date or null |
| `due_text` | Exact source text, including the time when known |
| `url` | Must start with `https://lemida.biu.ac.il/` |
| `exercises` | Ordered list of `{id, label}`, text only |
| `withdrawn` | Hides a mistaken item without deleting anyone's progress |
| `updated_at` | Set by the database |

RLS: signed-in users read. Only users in `studybrain_admins` insert or update.
Nobody deletes through the app.

Personal state stays in `studybrain_workspace`. Its payload moves to version 3,
which adds the student's selected courses, join date and stable IDs for checklist
items. Version 2 data is upgraded on load. Tabs still running the old code show the
existing "refresh the site" message instead of overwriting version 3 data.

## Student flow

1. A signed-out visitor sees a Google sign-in screen. Existing email accounts keep
   a secondary password sign-in; email sign-up is removed.
2. On first entry the student picks courses. All are selected by default, and the
   choice can be changed later.
3. Shared homework for those courses appears in their task list with a Lamda link.
   Items due before the student joined are not added, so nobody starts overdue.
4. Status, checklist marks, archive and timers are personal. Shared title, course,
   deadline and link are read-only. Shared tasks can be archived, not deleted.
   Students may still add private tasks and private exercises.
5. A catalogue update changes shared fields only. Marks are matched by exercise ID.
   A removed exercise that the student already marked is kept.
6. If the catalogue cannot load, the last cached tasks remain usable.

## Publishing flow

1. The admin sees an extra control that accepts a Lamda scan JSON file.
2. It previews new, changed and unchanged items before publishing.
3. Publishing is limited to items with a verified instructor PDF. The PDF is scanned
   locally for exercise labels; neither the file nor its evidence is uploaded to the
   catalogue. Submission status is excluded.
4. Confirmed submissions are marked in Arik's own workspace only.
5. The `biu-homework-scan` skill is updated to follow this flow.

Arik's existing Lamda tasks are linked by canonical URL, or by a unique
course + title + deadline match. Unclear matches are listed for him to decide.
Existing marks, sessions, files and timers are preserved. A backup is exported first.

## Fixes included

- Overdue unfinished tasks appear in the relevant and to-do lists and in the heart.
- The bulb asks before clearing or completing a partly marked checklist.
- "In progress" survives reload when no exercise is marked.
- A deleted checklist is not recreated by the automatic scan.
- Checklist marks from two devices merge per exercise.
- "Finish and save" records the actual minutes of a partial session. Reset discards.
- Sync checks the revision before downloading a payload; the fallback interval
  becomes 60 seconds. Realtime remains the main update path.
- The two hard-coded default subjects are removed.

## Privacy

Students cannot read each other's data. Arik, as owner of the Supabase project, can
technically access stored data through its dashboard. The sign-in screen says so.

## Verification

- Existing suites, plus unit tests for catalogue merge, version upgrade and each fix.
- RLS checks: a student cannot publish, or read another student's workspace.
- Browser test with one admin and two disposable students: publish, mark different
  items, complete separate sessions, change a deadline, reload, and confirm isolation.
- Migration rehearsed on a copy of Arik's exported data before touching his account.
- A real Google sign-in from an account that is not a listed test user.

## Needed from Arik

- Google Console: the OAuth app must be "In production", not "Testing".
- Supabase dashboard access to run the migration and add the admin row.
- Approval before production deployment.

## Out of scope

Leaderboards, viewing other students' progress, multiple publishers, automatic
scheduled Lamda pulls, heart formula changes and removal of old demo code.
