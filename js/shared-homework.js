/* Shared homework: turn Lamda scans into catalogue rows, and catalogue rows into
   each student's own tasks. Pure functions; no storage or network access. */
(function (root) {
  'use strict';
  var backup = typeof module !== 'undefined' ? require('./task-backup.js') : root.StudyBrainBackup;
  var ORIGIN = 'https://lemida.biu.ac.il';
  var SHARED_FIELDS = ['course', 'title', 'due_date', 'due_text', 'url'];

  function canonicalId(value) {
    var match = /^https:\/\/lemida\.biu\.ac\.il\/mod\/(assign|vpl)\/view\.php\?(?:[^#\s]*&)?id=(\d+)(?:[&#]|$)/.exec(String(value || ''));
    return match ? 'lamda:' + match[1] + ':' + match[2] : '';
  }
  function canonicalUrl(id) {
    var parts = id.split(':');
    return ORIGIN + '/mod/' + parts[1] + '/view.php?id=' + parts[2];
  }
  // Hebrew titles mix quote marks and dashes, and some end with the deadline.
  function plain(value) {
    return String(value || '').replace(/["'`׳״“”‘’\u200e\u200f]/g, '').replace(/[.\s]*(?:להגשה\s+)?עד\s+\d{1,2}\.\d{1,2}\.\d{4}\s*$/, '').replace(/[–—-]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function dueOf(assignment) {
    var raw = typeof assignment.dueAt === 'string' ? assignment.dueAt : '';
    var match = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(raw);
    if (!match) return {date: null, text: String(assignment.dueText || '').slice(0, 200)};
    var date = match[1], time = match[2] || '';
    if (time) {
      var parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Jerusalem', hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'})
        .formatToParts(new Date(raw)).map(function (p) { return [p.type, p.value]; }));
      date = parts.year + '-' + parts.month + '-' + parts.day;
      time = parts.hour + ':' + parts.minute;
    }
    return {date: date, text: date.split('-').reverse().join('.') + (time ? ', ' + time : '')};
  }
  function exercisesFrom(labels) {
    var seen = new Set();
    return labels.map(function (label) { return String(label).trim().slice(0, 200); })
      .filter(function (label) { return label && !seen.has(label) && seen.add(label); })
      .slice(0, 100).map(function (label) { return {id: backup.exerciseId(label), label: label}; });
  }

  // Only an item with a visible instructor PDF can be new. Later scans may move the
  // deadline of a published item even when they did not reopen its PDF.
  function fromScan(report, published) {
    if (!report || !Array.isArray(report.assignments)) throw Error('קובץ הסריקה אינו תקין.');
    var existing = new Map((published || []).map(function (row) { return [row.id, row]; }));
    var result = {items: [], submitted: [], skipped: []}, seen = new Set();
    report.assignments.forEach(function (a) {
      if (!a || typeof a.title !== 'string' || typeof a.course !== 'string') return;
      var id = canonicalId(a.url);
      if (!id || seen.has(id) || (a.kind || 'homework') !== 'homework') return;
      seen.add(id);
      var due = dueOf(a), old = existing.get(id);
      var row = {id: id, course: a.course.trim(), title: a.title.trim(), due_date: due.date, due_text: due.text, url: canonicalUrl(id)};
      var done = a.status === 'submitted' || a.status === 'completed';
      if (done) result.submitted.push(row);
      var verified = a.instructorPdf === 'visible' && Array.isArray(a.attachments) && a.attachments.length > 0;
      if (old) {
        // An unknown date in a partial scan must not erase a known deadline.
        if (!row.due_date && old.due_date) { row.due_date = old.due_date; row.due_text = old.due_text; }
        row.instructions = old.instructions; row.exercises = old.exercises; row.withdrawn = old.withdrawn;
        var changed = SHARED_FIELDS.filter(function (key) { return (row[key] || '') !== (old[key] || ''); });
        result.items.push({change: changed.length ? 'changed' : 'same', fields: changed, row: row, old: old});
      } else if (verified) {
        row.instructions = done ? '' : String(a.instructions || '').trim().slice(0, 2000);
        row.exercises = []; row.withdrawn = false;
        result.items.push({change: 'new', fields: [], row: row});
      } else if (!done) result.skipped.push(row);
    });
    return result;
  }

  // An exact link is a Lamda URL, or one unlinked task with the same course, title
  // and deadline. Anything looser is returned for the person to decide.
  function matchTask(tasks, row) {
    var linked = tasks.find(function (t) { return t.sharedId === row.id; });
    if (linked) return {task: linked, candidates: []};
    var free = tasks.filter(function (t) { return !t.sharedId; });
    var byUrl = free.filter(function (t) {
      return [t.url, t.source].concat(String(t.description || '').split(/\s+/)).some(function (v) { return canonicalId(v) === row.id; });
    });
    if (byUrl.length === 1) return {task: byUrl[0], candidates: []};
    if (byUrl.length) return {task: null, candidates: byUrl};
    var sameCourse = free.filter(function (t) { return plain(t.subject) === plain(row.course) && !canonicalId(t.source) && !canonicalId(t.url); });
    var due = row.due_date || 'No deadline';
    var exact = sameCourse.filter(function (t) { return plain(t.title) === plain(row.title) && t.due === due; });
    if (exact.length === 1) return {task: exact[0], candidates: []};
    return {task: null, candidates: sameCourse.filter(function (t) {
      return plain(t.title) === plain(row.title) || (row.due_date && t.due === row.due_date);
    })};
  }

  function mergeExercises(task, row) {
    var old = task.subtasks || [], used = new Set();
    var shared = (row.exercises || []).map(function (exercise) {
      var match = old.find(function (s) { return s.id === exercise.id && !used.has(s); }) ||
        old.find(function (s) { return plain(s.label) === plain(exercise.label) && !used.has(s); });
      if (match) used.add(match);
      // A finished task stays finished when an exercise is added to it later.
      return {id: exercise.id, label: exercise.label, done: match ? match.done : !!task.completed, shared: true};
    });
    var ids = new Set(shared.map(function (s) { return s.id; }));
    var personal = old.filter(function (s) { return !used.has(s) && !ids.has(s.id) && (!s.shared || s.done); })
      .map(function (s) { return {id: s.id, label: s.label, done: s.done}; });
    return shared.concat(personal).slice(0, 100);
  }

  function project(task, row) {
    var next = Object.assign({}, task, {
      sharedId: row.id, title: row.title, url: row.url, due: row.due_date || 'No deadline', dueDate: row.due_date || 'No deadline',
      // Same course written with other quote marks: keep the name the study hours already use.
      subject: plain(task.subject) === plain(row.course) ? task.subject : row.course,
      description: row.instructions || task.description || '', subtasks: mergeExercises(task, row)
    });
    if (row.due_text) next.dueText = row.due_text; else delete next.dueText;
    if (row.withdrawn) next.withdrawn = true; else delete next.withdrawn;
    return next;
  }

  function untouched(task) {
    return !task.completed && !task.archived && task.status !== 'in_progress' &&
      !(task.subtasks || []).some(function (s) { return s.done || !s.shared; });
  }

  /* keepIds: tasks with files or timers, which must never disappear. */
  function apply(tasks, rows, prefs, today, keepIds) {
    prefs = prefs || {};
    var hidden = prefs.hidden || {}, separate = prefs.separate || {}, keep = keepIds || new Set();
    var next = tasks.slice(), pending = [];
    rows.forEach(function (row) {
      var match = matchTask(next, row), task = match.task;
      var unwanted = row.withdrawn || hidden[row.course];
      if (task) {
        var index = next.indexOf(task);
        if (unwanted && task.sharedId && untouched(task) && !keep.has(task.id)) { next.splice(index, 1); return; }
        if (hidden[row.course] && !task.sharedId) return;
        next[index] = project(task, row);
        return;
      }
      if (unwanted) return;
      if (match.candidates.length && !separate[row.id]) { pending.push({row: row, candidates: match.candidates}); return; }
      if (row.due_date && prefs.joined && row.due_date < prefs.joined) return;
      next.push(project({id: row.id, title: row.title, subject: row.course, due: 'No deadline', dueDate: 'No deadline', priority: 'medium',
        estMinutes: 30, completed: false, archived: false, status: 'not_started', source: 'למדה', description: '', subtasks: []}, row));
    });
    return {tasks: next, pending: pending};
  }

  var api = {canonicalId: canonicalId, fromScan: fromScan, matchTask: matchTask, apply: apply, exercisesFrom: exercisesFrom};
  if (typeof module !== 'undefined') module.exports = api; else root.StudyBrainShared = api;
})(typeof window !== 'undefined' ? window : this);
