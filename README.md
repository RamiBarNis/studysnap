# StudyBrain — university workspace

Course files, homework deadlines, a heart that fills with task completion, and
50-minute focus sessions inside each task. The source directory remains
`/Users/raminisimov/studysnap`; the product is now called **StudyBrain**.
Legacy browser storage keys are intentionally retained so existing tasks/files remain.

## Run

Double-click `start.command`. It prepares a local virtual environment, installs
`requirements.txt`, builds the JavaScript bundle (run `npm install` once first), and starts the server on <http://127.0.0.1:8000>.

Manual setup:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm install
npm run build
.venv/bin/python server.py
```

Keep the terminal open. Use the same browser and address each time: localStorage
and IndexedDB belong to the origin, including hostname and port.

## Account and automatic sync

Sign in with Google on every device; accounts that already have a password can still
use it. There is no email sign-up. Tasks,
PDF attachments, course/library files, course names, exams, Pomodoro history and
the active timer sync automatically.
The old Python/Google session endpoints remain for compatibility but are no
longer used by the app's sign-in interface.

The first account on a browser imports its existing guest data. Each account has
separate localStorage keys and an IndexedDB database; logging out returns to an
empty guest workspace and keeps that account's offline cache. Local edits are
saved immediately, then uploaded after a short debounce. Realtime events trigger
refreshes; foreground, reconnect, and a 60-second fallback also reconcile data. The
workspace is downloaded only when its revision changed.
Closed mobile apps catch up on reopening. This does not install an offline app
shell: an already-open page can continue editing without a network connection.

Sync uses a persisted baseline and optimistic revision checks, merging independent
fields/records and preserving deletes. On simultaneous edits to the same field,
the synchronizing device's edit wins; both versions are retained in the latest
`studybrain-sync-conflict:<user-id>` recovery snapshot. Files use immutable content
hashes, owner-only storage policies, and automatic retries. Removed/replaced local
files are archived in `studybrain-recovery-<user-id>` IndexedDB. Cloud objects are
retained for recovery rather than deleted when removed from a manifest.

Timer controls are atomic and carry a logical timestamp, so an old completion
cannot replace a newer timer start. Completed sessions merge by stable ID. All
workspace/database access is restricted to the authenticated account by RLS.
The private workspace payload is currently limited to 4 MB, and files to 25 MB each.

## Shared homework

`studybrain_assignments` holds one homework list for every signed-in student. Each
student's marks, checklist, archive and study sessions stay in their own private
workspace. Tasks link to a row through `sharedId`; `js/shared-homework.js` holds the
rules and `src/catalog.mjs` the screens. Students get every course by
default (they can hide one from the home page), a link to Lamda, and do not receive homework that was due before they joined.

Only users in `studybrain_admins` can publish; the database enforces this. In the
Files tab the publisher selects a Lamda scan JSON, reviews it and publishes. PDFs and
submission status are never published. Submitted work is marked in the publisher's own
account only. A published item can be hidden and restored, not deleted.

The workspace payload is version 3. Older open tabs refuse it and ask for a refresh.

Setup: run `supabase/migrations/20261223170000_shared_assignments.sql` in the Supabase
SQL editor, then add the publisher with
`insert into public.studybrain_admins select id from auth.users where email = '<email>';`

## Task focus sessions

Open a task and choose “התחל · 50 דקות”. The timer is in the task details, with
pause/resume/reset. “סיום ושמירה” records the minutes studied so far (at least one); reset
discards them. Closing the dialog does not stop it. Refresh reconstructs the
remaining time from the stored deadline, so background tabs do not slow it down.
Starting another task pauses the prior running task and preserves its remaining
time. Finishing a timer does not automatically mark homework completed.
The study planner uses 50-minute blocks with 10-minute breaks; its CTA opens the
first task so the user can start that task's timer.

## Lamda homework skill

Installed at `~/.codex/skills/biu-homework-scan/SKILL.md`.
Invoke `$biu-homework-scan` to open Bar-Ilan Lamda in Chrome, sign in yourself when
needed, and check the next one or two homework assignments in each selected
subject. The skill keeps per-course progress in the Git-ignored
`study-files/moodle-scans/lamda-memory.json` and uses the course assignment
indexes. A broader scan requires an explicit request.
Each requested homework pull also syncs verified assignments and instructor PDFs
to StudyBrain and marks confirmed submissions complete there, even if no new
homework was posted. Explicit read-only checks skip app writes. The skill never
submits anything to Lamda. Reports and pending sync records remain private under
`study-files/moodle-scans/` and are excluded from publication.

## Course files

Download files from <https://lemida.biu.ac.il/>, enter a course name and add files
(up to 25 MB per file). “יצירת מטלה” creates a task from the filename/course.
Download an original and attach it to the chat to work on it together; task export
provides JSON context. Files and tasks are cached locally and automatically synced
when signed in. Wait for “מסונכרן” before clearing browser data; unsynced changes
remain only on that device. No automatic Moodle sync or AI/OCR extraction.

## Verification

```sh
npm test
.venv/bin/python -m unittest discover -s tests -p 'test_*.py'
npm run build && npm run test:browser
```

`test:browser` runs a publisher and several students in Chrome against a simulated
backend. It does not contact the real Supabase project.

Timer tests cover exact duration, pause/reload, task switching, background expiry,
reset and unavailable storage. Auth tests cover CSRF/origin, missing configuration,
invalid credentials/nonce, verified-session lifecycle, and private file/host blocking.
The provider-verification boundary is mocked in unit tests; real Google login
requires the user's Client ID and browser sign-in.

Visual assets and prompts are documented in `assets/README.md`; heart styling is
in `css/heart-theme.css`. `planner.py` remains a standalone historical prototype,
not the app's active scheduler.

## Tabbed workspace

The home view centers the progress heart. Top tabs switch between Home, Tasks,
Exams, Calendar, and Files without stacking their contents. Home is the initial
view on each page load; tabs support arrow/Home/End keyboard navigation.
Exams can be added, edited, and deleted; they persist locally under
`studybrain-exams`. The month calendar combines exams with tasks that have an
explicit ISO due date. Tasks without precise dates are counted beneath the calendar
rather than assigned guessed dates. Clicking an event opens its task or exam.

## GitHub / Vercel

`npm run build` creates a static `dist/` using an explicit asset allowlist.
Vercel uses `vercel.json`; the same Supabase sync bundle runs locally and on the
static deployment. The Google button appears only when its provider is enabled. No server or
private university reports are included in the published output.

The Files tab also offers a manual task-only JSON backup. This is separate from
automatic account sync and does not contain files, exams or timers. Repeated
imports do not duplicate tasks.
Never commit personal backups or Moodle downloads to this public repository.

## Browser sync regression check

`tests/sync-browser.cjs` uses Playwright and installed Chrome with separate browser
contexts against the real configured backend. Supply **two disposable, confirmed
accounts**, never personal accounts: `SYNC_TEST_EMAIL_A`, `SYNC_TEST_EMAIL_B`,
`SYNC_TEST_PASSWORD`, and optionally `SYNC_TEST_URL` (default localhost:8014).
Run `node tests/sync-browser.cjs` after building/serving `dist/`. It modifies those
accounts' fixture workspace data and checks task/PDF transfer, offline merging,
timer/session synchronization, file deletion, account isolation and mobile width.
Delete the fixture users and uploaded objects after testing.
