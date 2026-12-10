# StudyBrain verification — 2026-11-13

- 5 Node timer tests passed: exact 50-minute duration, persisted elapsed time,
  pause/resume, task switching, task-scoped reset, expiry, corrupt/unavailable storage.
- 6 Python auth/server tests passed: CSRF/origin rejection, missing configuration,
  invalid identity, nonce mismatch, verified-session logout, private file/host blocking.
- Google signature verifier is mocked at the provider boundary in auth tests.
  Live Google sign-in remains untested until an OAuth Web Client ID is supplied.
- Skill frontmatter/instruction validator passed for `biu-homework-scan`.
  Authenticated Lamda traversal was not invoked in this change.
- In-app browser: Google setup dialog correctly reports missing Client ID;
  task opens at 50:00; start continues across modal close and page reload;
  pause showed 49:35; reset restored 50:00. No JS error logs observed.
- Mobile 390px: document width 375px, no horizontal overflow. Task modal scrolls
  internally to reach reset and retains the completion footer.
- Existing main-origin tasks/files were not changed. Browser tests used the
  localhost origin's explicitly named design-test tasks; its timer was reset.
- Screenshot: `output/design/studybrain-task-timer.png`.
- Server is running on 127.0.0.1:8000 with Google configuration absent.

## Tabbed workspace update

Browser checks: default Home shows central heart with no task/file panels; Tasks,
Exams, Calendar and Files switch correctly. Added a test exam dated November 25,
verified it in the calendar and after reload; created a task dated November 20 and
opened its 50-minute timer from the calendar. Month navigation advanced to December.
No JS error logs observed. At 390px the document width was 375px (no page overflow).
Calendar has intentional internal horizontal scrolling on narrow screens.
Test data was confined to the existing localhost test origin; main origin untouched.
Screenshot: `output/design/heart-home-tabs.png`.

## Reliability review — 2026-11-13

Fixed task IDs being interpolated as raw HTML attributes, malformed saved tasks
breaking the interface, invalid imported calendar dates, and false success after
storage failures. Failed task additions/completion changes roll back in memory.
Corrupt persisted data is preserved and writes are blocked instead of overwriting it.
Completing a task pauses its timer. Downloads attach the link to the document for
browser compatibility. Planner copy now describes the complete backlog rather
than promising to finish all semester tasks tonight; overnight times show day offsets.

Validation: 9 Node tests passed, static build passed. Chrome test origin :8001:
created a task, ran its timer across refresh, completed/reopened it, verified 100%
heart completion and timer pause, created/edited an exam and verified persistence
and calendar placement. At 390px, page width was 390px without horizontal overflow.
Personal main-origin tasks were not changed. File upload/import UI could not be
verified because the Chrome extension has file access disabled; backup parsing
and merge behavior were tested separately. No Google login/cloud sync claim.

## Automatic account sync — 2026-11-24

Implemented Supabase account-scoped offline caches, automatic reconciliation with
compare-and-swap revisions, Realtime notifications, reconnect/foreground refresh,
and a 15-second fallback. Sync includes tasks, task PDFs, library/course files,
course names, exams, active timers and deduplicated completed sessions. First
login imports the browser's legacy guest workspace. Google OAuth is not enabled
in the project; the app uses the existing email/password login and only shows
Google when the provider is configured.

Validation: 19 Node unit tests and 6 Python/server tests passed. Real Chrome
contexts with two disposable confirmed Supabase users verified automatic task
and PDF byte transfer, shared active timer, offline concurrent field merging,
completion deduplication across reloads, exams/courses, attachment deletion,
account separation and logout/account switching. 390px mobile layout has no
horizontal page overflow. Access checks confirmed another account cannot read a
workspace, download its objects, or upload into its storage folder. No personal
workspace records were used by these checks.

Database migration enables Realtime for the existing RLS-protected workspace and
adds an owner-only private file bucket. Supabase security advisors reported no
new data-access findings; the existing disabled leaked-password protection
warning remains. Recovery snapshots retain latest pre-apply and conflicting
versions; removed/replaced local files are archived in a separate IndexedDB.

Production: https://studybrain-chi.vercel.app
Browser regression entry point: tests/sync-browser.cjs (disposable accounts only).
Actual iPhone/iPad hardware and Google OAuth were not tested. Closed mobile apps
refresh when reopened; offline editing requires an already-open app page.

The complete browser regression also passed against the production alias after
deployment, with no page errors. Fixture objects were removed through Storage,
test sessions revoked, and both disposable auth users deleted after verification.
