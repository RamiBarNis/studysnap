/* StudyBrain — app logic (no framework, no build step).
   State lives in memory; theme, last view, and tasks persist in window.StudyBrainStorage. */
(function () {
  "use strict";

  var MOCK = window.MOCK;
  var icon = window.icon;
  var TASKS_KEY = "studysnap-tasks";

  var state = {
    tasks: [],
    filter: "active",
    search: "",
    courseFilter: "",
    resourceFilter: "All",
    detectedAdded: false,
    activeTaskId: null,
    setupExercisesTaskId: null,
    lastFocusedEl: null
  };

  var damagedStorage = false;
  function saveTasks() {
    if (damagedStorage) { toast("הנתונים השמורים פגומים. השמירה נעצרה כדי לא לדרוס אותם.", "flag"); return false; }
    try {
      window.StudyBrainStorage.setItem(TASKS_KEY, JSON.stringify({
        tasks: state.tasks,
        detectedAdded: state.detectedAdded
      }));
      return true;
    } catch (e) { toast("לא ניתן לשמור את השינוי בדפדפן. בדוק מקום פנוי ונסה שוב.", "flag"); return false; }
  }

  function normalizeTaskList(tasks) {
    return (Array.isArray(tasks) ? tasks : []).map(function (t) {
      if (!t || typeof t !== "object") return t;
      var subs = Array.isArray(t.subtasks) ? t.subtasks : [];
      if (subs.length > 0) {
        var doneCount = subs.filter(function (s) { return s && s.done; }).length;
        if (t.completed && doneCount === 0) {
          subs.forEach(function (s) { if (s) s.done = true; });
          t.status = "completed";
        } else {
          syncTaskFromSubtasks(t);
        }
      } else {
        t.status = t.completed ? "completed" : (t.status === "in_progress" ? "in_progress" : "not_started");
      }
      return t;
    });
  }

  function loadSavedTasks() {
    try {
      var raw = window.StudyBrainStorage.getItem(TASKS_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      if (!saved || !Array.isArray(saved.tasks)) throw Error("Invalid saved tasks");
      if (Array.isArray(saved.tasks)) {
        state.tasks = normalizeTaskList(window.StudyBrainBackup.parse(saved));
        state.detectedAdded = !!saved.detectedAdded;
      }
    } catch (e) { damagedStorage = true; toast("לא ניתן לטעון את המטלות השמורות. הנתונים המקוריים נשמרו ללא שינוי.", "flag"); }
  }

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- Static icon placeholders ---------- */
  function hydrateIcons(root) {
    $all("[data-icon]", root).forEach(function (el) {
      el.innerHTML = icon(el.getAttribute("data-icon"));
    });
  }

  /* ---------- Theme ---------- */
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    try { window.StudyBrainStorage.setItem("studysnap-theme", theme); } catch (e) { /* private mode */ }
    $all(".theme-toggle").forEach(function (btn) {
      btn.innerHTML = icon(theme === "dark" ? "sun" : "moon");
      btn.setAttribute("aria-label", theme === "dark" ? "Switch to light mode" : "Switch to dark mode");
    });
  }

  function initTheme() {
    var saved = null;
    try { saved = window.StudyBrainStorage.getItem("studysnap-theme"); } catch (e) { /* ignore */ }
    var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(saved || (prefersDark ? "dark" : "light"));
    $all(".theme-toggle").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
        applyTheme(next);
      });
    });
  }

  function initViews() {
    $all("[data-action='go-app']").forEach(function (el) {
      el.addEventListener("click", function (e) { e.preventDefault(); if (window.StudyBrainWorkspace) window.StudyBrainWorkspace.show("home"); window.scrollTo(0, 0); });
    });
    $("#quick-add-task").addEventListener("click", openAddTaskModal);
  }

  /* ---------- Toast ---------- */
  function toast(message, iconName) {
    var root = $("#toast-root");
    var el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = icon(iconName || "check-circle") + escapeHtml(message);
    root.appendChild(el);
    setTimeout(function () {
      el.style.transition = "opacity 250ms ease";
      el.style.opacity = "0";
      setTimeout(function () { el.remove(); }, 260);
    }, 3200);
  }

  /* ---------- Subject chip ---------- */
  function displaySubject(name) {
    return !name || name === "General" ? "כללי" : name;
  }

  function subjectChip(name) {
    return '<span class="chip">' + escapeHtml(displaySubject(name)) + "</span>";
  }

  /* ---------- Task status bulb & exercise checklist helpers ---------- */
  var MAX_EXERCISES = 100;

  function getTaskStatus(task) {
    if (!task) return "not_started";
    var subs = Array.isArray(task.subtasks) ? task.subtasks : [];
    if (subs.length > 0) {
      var doneCount = subs.filter(function (s) { return s && s.done; }).length;
      if (doneCount === subs.length) return "completed";
      if (doneCount > 0) return "in_progress";
      if (task.status === "in_progress") return "in_progress";
      return "not_started";
    }
    if (task.completed) return "completed";
    if (task.status === "in_progress") return "in_progress";
    return "not_started";
  }

  function statusInfo(status) {
    if (status === "completed") {
      return { label: "הושלמה", next: "not_started", nextLabel: "לא התחלתי" };
    }
    if (status === "in_progress") {
      return { label: "במהלך ביצוע", next: "completed", nextLabel: "הושלמה" };
    }
    return { label: "לא התחלתי", next: "in_progress", nextLabel: "במהלך ביצוע" };
  }

  function statusPill(status) {
    var info = statusInfo(status);
    return '<span class="task-status-pill status-' + status + '">' + escapeHtml(info.label) + "</span>";
  }

  function bulbButtonHtml(task, compact) {
    var status = getTaskStatus(task);
    var info = statusInfo(status);
    return (
      '<button class="task-bulb bulb-' + status + (compact ? " is-compact" : "") + '" type="button" ' +
        'data-cycle-status="' + escapeHtml(task.id) + '" ' +
        'title="' + escapeHtml(info.label + " · לחץ לשינוי ל״" + info.nextLabel + "״") + '" ' +
        'aria-label="מצב המטלה ״' + escapeHtml(task.title) + '״: ' + escapeHtml(info.label) + '. לחץ לשינוי ל״' + escapeHtml(info.nextLabel) + '״">' +
        '<span class="bulb-glow" aria-hidden="true"></span>' +
        '<span class="bulb-icon" aria-hidden="true">' + icon("lightbulb") + "</span>" +
      "</button>"
    );
  }

  // The ID comes from the label so two devices creating the same checklist agree.
  function newExercise(label, existing) {
    var id = window.StudyBrainBackup.exerciseId(label);
    if (existing.some(function (s) { return s.id === id; })) id = "p:" + crypto.randomUUID();
    return { id: id, label: label, done: false };
  }

  function buildExerciseList(count, existing) {
    var n = Math.max(0, Math.min(MAX_EXERCISES, Math.floor(Number(count) || 0)));
    var prev = Array.isArray(existing) ? existing.slice() : [];
    if (n === prev.length) return prev;
    if (n < prev.length) return prev.slice(0, n);
    var next = prev.slice();
    for (var i = prev.length + 1; i <= n; i++) {
      next.push(newExercise("תרגיל " + i, next));
    }
    return next;
  }

  function nextExerciseLabel(subtasks) {
    var subs = Array.isArray(subtasks) ? subtasks : [];
    var maxNum = subs.length;
    subs.forEach(function (s) {
      var m = s && typeof s.label === "string" && s.label.match(/(\d+)/);
      if (m) {
        var val = Number(m[1]);
        if (val > maxNum) maxNum = val;
      }
    });
    return "תרגיל " + (maxNum + 1);
  }

  function syncTaskFromSubtasks(task) {
    var subs = Array.isArray(task.subtasks) ? task.subtasks : [];
    if (!subs.length) return false;
    var doneCount = subs.filter(function (s) { return s && s.done; }).length;
    var becameComplete = false;
    if (doneCount === subs.length) {
      becameComplete = !task.completed;
      task.completed = true;
      task.status = "completed";
    } else if (doneCount > 0) {
      task.completed = false;
      task.status = "in_progress";
    } else {
      // "In progress" can be chosen before the first exercise is marked.
      task.status = !task.completed && task.status === "in_progress" ? "in_progress" : "not_started";
      task.completed = false;
    }
    return becameComplete;
  }

  function todayIso() {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jerusalem" }).format(new Date());
  }

  // Finished work leaves the current lists after its deadline; unfinished work never does.
  function isCurrentDue(task) {
    if (!task || !task.due || task.due === "No deadline") return true;
    if (getTaskStatus(task) !== "completed") return true;
    if (/^\d{4}-\d{2}-\d{2}$/.test(task.due)) {
      return task.due >= todayIso();
    }
    return true;
  }

  function formatDueMeta(due, completed) {
    if (!due || due === "No deadline") return { html: "ללא מועד הגשה", cls: "" };
    if (/^\d{4}-\d{2}-\d{2}$/.test(due)) {
      var today = todayIso();
      var formatted = '<bdi dir="ltr">' + due.split("-").reverse().join(".") + "</bdi>";
      var days = Math.round((Date.parse(due) - Date.parse(today)) / 86400000);
      if (days === 0) return { html: "להגשה היום", cls: completed ? "" : " due-today" };
      if (days === 1) return { html: "להגשה מחר", cls: completed ? "" : " due-soon" };
      if (days < 0 && !completed) return { html: "באיחור · " + formatted, cls: " due-overdue" };
      return { html: "להגשה: " + formatted, cls: "" };
    }
    return { html: "להגשה: " + escapeHtml(due), cls: due === "Today" && !completed ? " due-today" : "" };
  }

  /* ---------- Checklist ---------- */
  function statusFilteredTasks() {
    return state.tasks.filter(function (t) {
      if (state.filter === "archived") return !!t.archived;
      if (t.archived) return false;
      var st = getTaskStatus(t);
      if (state.filter === "active") return isCurrentDue(t);
      if (state.filter === "todo") return isCurrentDue(t) && st !== "completed";
      if (state.filter === "in_progress") return isCurrentDue(t) && st === "in_progress";
      if (state.filter === "done") return st === "completed";
      return true;
    });
  }

  function visibleTasks() {
    var query = state.search.trim().toLowerCase();
    var course = state.courseFilter;
    return statusFilteredTasks().filter(function (t) {
      if (course && displaySubject(t.subject) !== course) return false;
      if (query) {
        var hay = (t.title + " " + displaySubject(t.subject) + " " + (t.description || "")).toLowerCase();
        if (hay.indexOf(query) === -1) return false;
      }
      return true;
    });
  }

  function updateTaskCourseFilter() {
    var select = $("#task-course-filter");
    if (!select) return;
    var courses = Array.from(new Set(state.tasks.filter(function (t) {
      return state.filter === "archived" ? !!t.archived : !t.archived;
    }).map(function (t) {
      return displaySubject(t.subject);
    }))).sort(function (a, b) { return a.localeCompare(b, "he"); });
    if (state.courseFilter && courses.indexOf(state.courseFilter) === -1) {
      state.courseFilter = "";
    }
    select.innerHTML = '<option value="">כל הקורסים</option>' + courses.map(function (c) {
      return '<option value="' + escapeHtml(c) + '">' + escapeHtml(c) + "</option>";
    }).join("");
    select.value = state.courseFilter;
  }

  function dueKey(task) {
    return /^\d{4}-\d{2}-\d{2}$/.test(task.due) ? task.due : "9999";
  }

  function byDue(a, b) {
    return dueKey(a).localeCompare(dueKey(b)) || a.title.localeCompare(b.title, "he");
  }

  function renderUpcoming(tasks) {
    var list = $("#home-deadline-list");
    var today = todayIso();
    var upcoming = tasks.filter(function (task) {
      return dueKey(task) !== "9999" && task.due >= today;
    }).sort(byDue).slice(0, 4);
    var colors = ["mint", "blue", "violet", "cyan"];
    list.innerHTML = upcoming.map(function (task, index) {
      var days = Math.round((Date.parse(task.due) - Date.parse(today)) / 86400000);
      var relative = days === 0 ? "היום" : days === 1 ? "מחר" : "בעוד " + days + " ימים";
      return '<li><button type="button" class="deadline-card deadline-' + colors[index] +
        '" data-open="' + escapeHtml(task.id) + '"><strong>' + escapeHtml(task.title) +
        '</strong><span>' + escapeHtml(displaySubject(task.subject)) + '</span><span class="deadline-meta">' +
        '<time datetime="' + task.due + '" dir="ltr">' + task.due.split("-").reverse().join(".") +
        '</time><span>' + relative + '</span></span></button></li>';
    }).join("") || '<li class="card-sub">אין הגשות קרובות כרגע.</li>';
  }

  function renderProgress() {
    var relevantTasks = state.tasks.filter(function (t) { return !t.archived && isCurrentDue(t); });
    var openTasks = relevantTasks.filter(function (t) { return getTaskStatus(t) !== "completed"; });
    var doneTasksCount = relevantTasks.length - openTasks.length;
    renderUpcoming(openTasks);
    var left = openTasks.length;
    var pct = Math.max(0, 100 - left * 10);
    var countLabel = left === 1 ? "מטלה אחת לביצוע" : left + " מטלות לביצוע";
    var summaryLabel = doneTasksCount > 0
      ? countLabel + " · " + (doneTasksCount === 1 ? "מטלה אחת הושלמה" : doneTasksCount + " הושלמו")
      : countLabel;
    var hasSubFilter = !!(state.search.trim() || state.courseFilter);
    if (hasSubFilter) {
      var shown = visibleTasks().length;
      var total = statusFilteredTasks().length;
      $("#progress-label").textContent = "מוצגות " + shown + " מתוך " + total + " מטלות · " + summaryLabel;
    } else {
      $("#progress-label").textContent = summaryLabel;
    }
    $("#heart-left").textContent = countLabel;
    var heart = $("#heart-stage");
    var wasFull = heart.getAttribute("aria-valuenow") === "100";
    heart.style.setProperty("--heart-fill", pct + "%");
    heart.setAttribute("aria-valuenow", String(pct));
    if (left > 0 || !wasFull) heart.classList.toggle("is-complete", left === 0);
    $("#heart-percent").textContent = pct;
    window.dispatchEvent(new Event("studybrain-tasks-changed"));
  }

  function renderTaskExercisesInline(t, status) {
    var subs = Array.isArray(t.subtasks) ? t.subtasks : [];
    var isSettingUp = state.setupExercisesTaskId === t.id;
    if (subs.length > 0) {
      var doneSub = subs.filter(function (s) { return s && s.done; }).length;
      var pct = Math.round((doneSub / subs.length) * 100);
      var pillsHtml = subs.map(function (s, idx) {
        return (
          '<button type="button" class="exercise-pill' + (s.done ? " is-done" : "") + '" ' +
            'data-exercise-task="' + escapeHtml(t.id) + '" data-exercise-idx="' + idx + '" ' +
            'role="checkbox" aria-checked="' + Boolean(s.done) + '">' +
            '<span class="exercise-box" aria-hidden="true">' + icon("check") + "</span>" +
            '<span class="exercise-label">' + escapeHtml(s.label || ("תרגיל " + (idx + 1))) + "</span>" +
          "</button>"
        );
      }).join("");
      return (
        '<div class="task-exercises" aria-label="צ׳ק ליסט תרגילים במטלה">' +
          '<div class="task-exercises-head">' +
            '<span class="task-exercises-label">' + icon("list-checks") + " תרגילים במטלה (" + doneSub + "/" + subs.length + ")</span>" +
            '<button type="button" class="exercise-add-btn" data-add-exercise="' + escapeHtml(t.id) + '" aria-label="הוספת תרגיל נוסף למטלה">' +
              icon("plus") + " תרגיל" +
            "</button>" +
          "</div>" +
          '<div class="exercise-pills">' + pillsHtml + "</div>" +
          '<div class="task-exercise-progress" aria-hidden="true"><span class="task-exercise-progress-fill fill-' + status + '" style="width:' + pct + '%"></span></div>' +
        "</div>"
      );
    }
    if (isSettingUp) {
      return (
        '<div class="task-exercises task-exercises-setup">' +
          '<label class="exercise-setup-label" for="setup-ex-' + escapeHtml(t.id) + '">כמה תרגילים במטלה?</label>' +
          '<div class="exercise-setup-row">' +
            '<input id="setup-ex-' + escapeHtml(t.id) + '" class="form-input exercise-setup-input" type="number" min="1" max="100" value="5" data-setup-input="' + escapeHtml(t.id) + '" />' +
            '<button type="button" class="btn btn-primary btn-sm" data-confirm-setup="' + escapeHtml(t.id) + '">צור צ׳ק ליסט</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-cancel-setup>ביטול</button>' +
          "</div>" +
        "</div>"
      );
    }
    return (
      '<div class="task-exercises task-exercises-empty">' +
        '<button type="button" class="exercise-setup-trigger" data-setup-exercises="' + escapeHtml(t.id) + '">' +
          icon("plus") + " הוסף צ׳ק ליסט מספרי תרגילים" +
        "</button>" +
      "</div>"
    );
  }

  function renderTasks() {
    updateTaskCourseFilter();
    var list = $("#task-list");
    var bySubject = $("#task-sort").value === "subject";
    var tasks = visibleTasks().sort(function (a, b) {
      return (bySubject ? displaySubject(a.subject).localeCompare(displaySubject(b.subject), "he") : 0) || byDue(a, b);
    });
    var hasSubFilter = !!(state.search.trim() || state.courseFilter);
    if (!tasks.length) {
      var emptyMsg = hasSubFilter
        ? "לא נמצאו מטלות התואמות לחיפוש או לקורס שנבחר."
        : state.filter === "archived"
          ? "אין מטלות בארכיון."
          : state.filter === "in_progress"
            ? "אין כרגע מטלות במהלך ביצוע."
            : state.filter === "done"
              ? "המטלות שהשלמת יופיעו כאן."
              : state.filter === "active"
                ? "אין כרגע מטלות רלוונטיות."
                : "הכול פנוי. אפשר להוסיף את המטלה הבאה.";
      list.innerHTML =
        '<li class="empty-state">' + icon("check-circle") +
        "<p>" + emptyMsg + "</p>" +
        (hasSubFilter ? '<button type="button" class="btn btn-ghost btn-sm" id="task-clear-filters">איפוס סינון</button>' : "") +
        "</li>";
      renderProgress();
      return;
    }
    list.innerHTML = tasks.map(function (t, i) {
      var status = getTaskStatus(t);
      var isCompleted = status === "completed";
      var dueMeta = formatDueMeta(t.due, isCompleted);
      var subj = displaySubject(t.subject);
      return (
        (bySubject && (!i || displaySubject(tasks[i - 1].subject) !== subj)
          ? '<li class="task-course-heading"><h2>' + escapeHtml(subj) + '</h2></li>' : "") +
        '<li class="task-item status-' + status + (isCompleted ? " done" : "") + '" data-id="' + escapeHtml(t.id) + '">' +
          '<div class="task-item-main">' +
            bulbButtonHtml(t, false) +
            '<div class="task-body">' +
              '<button class="task-title-btn" type="button" data-open="' + escapeHtml(t.id) + '">' + escapeHtml(t.title) + "</button>" +
              '<div class="task-meta">' +
                subjectChip(t.subject) +
                statusPill(status) +
                '<span class="meta-bit' + dueMeta.cls + '">' + icon("calendar") + dueMeta.html + "</span>" +
              "</div>" +
            "</div>" +
            '<button class="icon-btn task-open" type="button" data-open="' + escapeHtml(t.id) + '" aria-label="פתיחת פרטי המטלה: ' + escapeHtml(t.title) + '">' +
              icon("chevron-right") +
            "</button>" +
          "</div>" +
          renderTaskExercisesInline(t, status) +
        "</li>"
      );
    }).join("");
    renderProgress();
  }

  function setTaskCompleted(id, completed) {
    var t = state.tasks.find(function (x) { return x.id === id; });
    if (!t || t.completed === completed) return false;
    var previous = JSON.parse(JSON.stringify(t));
    t.completed = completed;
    t.status = completed ? "completed" : "not_started";
    if (t.completed) {
      t.subtasks.forEach(function (s) { s.done = true; });
    } else {
      t.subtasks.forEach(function (s) { s.done = false; });
    }
    if (!saveTasks()) { Object.assign(t, previous); return false; }
    if (t.completed) window.StudyBrainTimer.pause(t.id);
    renderTasks();
    renderPlan();
    return true;
  }

  function confirmTaskChange(title, name, confirmLabel, onConfirm) {
    var dialog = $("#task-completion-dialog");
    if (dialog.open) return;
    $("#task-completion-title").textContent = title;
    $("#task-completion-name").textContent = name;
    $("#task-completion-confirm").textContent = confirmLabel;
    dialog.returnValue = "";
    dialog.addEventListener("close", function () {
      if (dialog.returnValue === "complete") onConfirm();
    }, {once: true});
    dialog.showModal();
  }

  // Changing the whole task overwrites exercise marks, so ask before losing them.
  function requestStatusCycle(id, onChange) {
    var t = state.tasks.find(function (x) { return x.id === id; });
    if (!t) return;
    var next = statusInfo(getTaskStatus(t)).next;
    var done = t.subtasks.filter(function (s) { return s.done; }).length;
    function change() { if (cycleTaskStatus(id) && onChange) onChange(); }
    if (next === "completed" && done > 0 && done < t.subtasks.length) {
      confirmTaskChange("לסמן את כל התרגילים כהושלמו?", t.title + " · סומנו " + done + " מתוך " + t.subtasks.length, "כן, הכול הושלם", change);
    } else if (next === "not_started" && done > 0) {
      confirmTaskChange("לנקות את כל סימוני התרגילים?", t.title + " · " + done + " סימונים יימחקו", "כן, לנקות", change);
    } else change();
  }

  function cycleTaskStatus(id) {
    var t = state.tasks.find(function (x) { return x.id === id; });
    if (!t) return false;
    var previous = JSON.parse(JSON.stringify(t));
    var current = getTaskStatus(t);
    var next = statusInfo(current).next;
    t.status = next;
    if (next === "completed") {
      t.completed = true;
      t.subtasks.forEach(function (s) { s.done = true; });
    } else if (next === "in_progress") {
      t.completed = false;
    } else {
      t.completed = false;
      t.subtasks.forEach(function (s) { s.done = false; });
    }
    if (!saveTasks()) { Object.assign(t, previous); return false; }
    if (t.completed) window.StudyBrainTimer.pause(t.id);
    renderTasks();
    renderPlan();
    if (state.activeTaskId === id) openTaskModal(id);
    if (next === "completed") {
      toast("המטלה הושלמה: " + t.title, "check-circle");
    }
    return true;
  }

  function toggleTaskExercise(taskId, idx, fromModal) {
    var t = state.tasks.find(function (x) { return x.id === taskId; });
    if (!t || !Array.isArray(t.subtasks) || !t.subtasks[idx]) return false;
    var previous = JSON.parse(JSON.stringify(t));
    t.subtasks[idx].done = !t.subtasks[idx].done;
    if (!t.subtasks.some(function (s) { return s.done; })) t.status = "not_started";
    var becameComplete = syncTaskFromSubtasks(t);
    if (!saveTasks()) { Object.assign(t, previous); return false; }
    if (t.completed) window.StudyBrainTimer.pause(t.id);
    renderTasks();
    renderPlan();
    if (fromModal) {
      openTaskModal(taskId, idx);
    } else {
      var pill = document.querySelector('[data-exercise-task="' + CSS.escape(taskId) + '"][data-exercise-idx="' + idx + '"]');
      if (pill) pill.focus();
    }
    if (becameComplete) {
      toast("כל התרגילים סומנו! המטלה הושלמה", "check-circle");
    }
    return true;
  }

  function addTaskExercise(taskId, customLabel, fromModal) {
    var t = state.tasks.find(function (x) { return x.id === taskId; });
    if (!t) return false;
    if (t.subtasks.length >= 100) { toast("ניתן להוסיף עד 100 תרגילים למטלה.", "flag"); return false; }
    var previous = JSON.parse(JSON.stringify(t));
    var label = (customLabel && customLabel.trim()) || nextExerciseLabel(t.subtasks);
    t.subtasks.push(newExercise(label.slice(0, 500), t.subtasks));
    syncTaskFromSubtasks(t);
    if (!saveTasks()) { Object.assign(t, previous); return false; }
    renderTasks();
    renderPlan();
    if (fromModal) openTaskModal(taskId);
    return true;
  }

  function setupTaskExercises(taskId, count) {
    var t = state.tasks.find(function (x) { return x.id === taskId; });
    if (!t) return false;
    var n = Math.max(1, Math.min(MAX_EXERCISES, Math.floor(Number(count) || 0)));
    if (!n) return false;
    var previous = JSON.parse(JSON.stringify(t));
    t.subtasks = buildExerciseList(n, []);
    if (t.completed) {
      t.subtasks.forEach(function (s) { s.done = true; });
    }
    state.setupExercisesTaskId = null;
    if (!saveTasks()) { Object.assign(t, previous); return false; }
    renderTasks();
    renderPlan();
    if (state.activeTaskId === taskId) openTaskModal(taskId);
    return true;
  }

  function removeTaskExercise(taskId, idx) {
    var t = state.tasks.find(function (x) { return x.id === taskId; });
    if (!t || !Array.isArray(t.subtasks) || !t.subtasks[idx] || t.subtasks[idx].shared) return false;
    var previous = JSON.parse(JSON.stringify(t));
    t.subtasks.splice(idx, 1);
    if (t.subtasks.length > 0) syncTaskFromSubtasks(t);
    else t.noAutoScan = true;
    if (!saveTasks()) { Object.assign(t, previous); return false; }
    if (t.completed) window.StudyBrainTimer.pause(t.id);
    renderTasks();
    renderPlan();
    if (state.activeTaskId === taskId) openTaskModal(taskId);
    return true;
  }

  function requestTaskToggle(id, onChange) {
    var t = state.tasks.find(function (x) { return x.id === id; });
    if (!t) return;
    function change(completed) { if (setTaskCompleted(id, completed)) onChange(); }
    if (!t.completed) confirmTaskChange("סיימת את המטלה?", t.title, "כן, סיימתי", function () { change(true); });
    else if (t.subtasks.length) confirmTaskChange("לנקות את כל סימוני התרגילים?", t.title, "כן, לנקות", function () { change(false); });
    else change(false);
  }

  function initChecklist() {
    $("#task-list").addEventListener("click", function (e) {
      var clearBtn = e.target.closest("#task-clear-filters");
      if (clearBtn) {
        state.search = "";
        state.courseFilter = "";
        if ($("#task-search")) $("#task-search").value = "";
        if ($("#task-course-filter")) $("#task-course-filter").value = "";
        renderTasks();
        if ($("#task-search")) $("#task-search").focus();
        return;
      }
      var cycleBtn = e.target.closest("[data-cycle-status]");
      if (cycleBtn) {
        var taskId = cycleBtn.getAttribute("data-cycle-status");
        requestStatusCycle(taskId, function () {
          var updatedBtn = document.querySelector('#task-list [data-cycle-status="' + CSS.escape(taskId) + '"]');
          if (updatedBtn) updatedBtn.focus();
        });
        return;
      }
      var exBtn = e.target.closest("[data-exercise-task]");
      if (exBtn) {
        toggleTaskExercise(exBtn.getAttribute("data-exercise-task"), Number(exBtn.getAttribute("data-exercise-idx")), false);
        return;
      }
      var addExBtn = e.target.closest("[data-add-exercise]");
      if (addExBtn) {
        addTaskExercise(addExBtn.getAttribute("data-add-exercise"), "", false);
        return;
      }
      var setupTrigger = e.target.closest("[data-setup-exercises]");
      if (setupTrigger) {
        var setupId = setupTrigger.getAttribute("data-setup-exercises");
        state.setupExercisesTaskId = setupId;
        renderTasks();
        var setupInput = document.querySelector('[data-setup-input="' + CSS.escape(setupId) + '"]');
        if (setupInput) { setupInput.focus(); setupInput.select(); }
        return;
      }
      var confirmSetup = e.target.closest("[data-confirm-setup]");
      if (confirmSetup) {
        var cId = confirmSetup.getAttribute("data-confirm-setup");
        var cInput = document.querySelector('[data-setup-input="' + CSS.escape(cId) + '"]');
        setupTaskExercises(cId, cInput ? cInput.value : 5);
        return;
      }
      if (e.target.closest("[data-cancel-setup]")) {
        state.setupExercisesTaskId = null;
        renderTasks();
        return;
      }
      var toggle = e.target.closest("[data-toggle]");
      if (toggle) {
        var index = $all("#task-list [data-toggle]").indexOf(toggle);
        requestTaskToggle(toggle.getAttribute("data-toggle"), function () {
          var checks = $all("#task-list [data-toggle]");
          var next = checks[Math.min(index, checks.length - 1)] || $("#panel-tasks [data-filter][aria-pressed='true']");
          if (next) next.focus();
        });
        return;
      }
      var open = e.target.closest("[data-open]");
      if (open) openTaskModal(open.getAttribute("data-open"));
    });
    $("#task-list").addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        var setupInput = e.target.closest("[data-setup-input]");
        if (setupInput) {
          e.preventDefault();
          setupTaskExercises(setupInput.getAttribute("data-setup-input"), setupInput.value);
        }
      } else if (e.key === "Escape" && state.setupExercisesTaskId) {
        state.setupExercisesTaskId = null;
        renderTasks();
      }
    });
    $all(".filter-btn[data-filter]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.filter = btn.getAttribute("data-filter");
        $all(".filter-btn[data-filter]").forEach(function (b) {
          b.setAttribute("aria-pressed", String(b === btn));
        });
        renderTasks();
      });
    });
    var searchInput = $("#task-search");
    if (searchInput) {
      searchInput.addEventListener("input", function () {
        state.search = searchInput.value;
        renderTasks();
      });
    }
    var courseFilter = $("#task-course-filter");
    if (courseFilter) {
      courseFilter.addEventListener("change", function () {
        state.courseFilter = courseFilter.value;
        renderTasks();
      });
    }
    $("#add-task-btn").addEventListener("click", openAddTaskModal);
    var scanPdfsBtn = $("#scan-pdfs-btn");
    if (scanPdfsBtn) {
      scanPdfsBtn.addEventListener("click", function () {
        autoScanTasksWithPdfs(true);
      });
    }
    var sort = $("#task-sort");
    try { if (window.StudyBrainStorage.getItem("studybrain-task-sort") === "subject") sort.value = "subject"; } catch (_) {}
    sort.addEventListener("change", function () {
      try { window.StudyBrainStorage.setItem("studybrain-task-sort", sort.value); } catch (_) {}
      renderTasks();
    });
    $("#home-deadline-list").addEventListener("click", function (event) {
      var card = event.target.closest("[data-open]");
      if (card) openTaskModal(card.dataset.open);
    });
    $("#show-all-tasks").addEventListener("click", function () {
      $("#tab-tasks").click();
      $("#panel-tasks").scrollIntoView({block: "start"});
    });
    renderTasks();
  }

  /* ---------- הוספת מטלה modal ---------- */
  function resolveDueDate(due) {
    var now = new Date();
    var months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    var d = new Date(now);
    if (due === "Today") return months[now.getMonth()] + " " + now.getDate();
    if (due === "Tomorrow") { d.setDate(d.getDate() + 1); return months[d.getMonth()] + " " + d.getDate(); }
    if (due === "This Friday") {
      var fri = (5 - d.getDay() + 7) % 7 || 7; d.setDate(d.getDate() + fri);
      return months[d.getMonth()] + " " + d.getDate();
    }
    if (due === "Next Monday") {
      var mon = (1 - d.getDay() + 7) % 7 || 7; d.setDate(d.getDate() + mon);
      return months[d.getMonth()] + " " + d.getDate();
    }
    return due;
  }

  function openAddTaskModal(event, task, preset) {
    if (!$("#modal-overlay")) state.lastFocusedEl = document.activeElement;

    $("#modal-root").innerHTML =
      '<div class="modal-overlay" id="modal-overlay">' +
        '<div class="modal" dir="rtl" role="dialog" aria-modal="true" aria-labelledby="add-modal-title">' +
          '<div class="modal-header">' +
            '<h2 id="add-modal-title">' + (task ? "עריכת מטלה" : "מטלה חדשה") + '</h2>' +
            '<button class="icon-btn" type="button" id="modal-close" aria-label="סגירה">' + icon("x") + "</button>" +
          "</div>" +
          '<form id="task-form" class="modal-form" novalidate>' +
            '<div class="modal-body">' +
              '<div class="form-group">' +
                '<label class="form-label" for="at-title">שם המטלה</label>' +
                '<input class="form-input" type="text" id="at-title" maxlength="300" required placeholder="למשל: תרגיל 2 באלגברה" autocomplete="off" />' +
                '<p class="form-error" id="at-error" role="alert"></p>' +
              "</div>" +
              '<div class="form-row">' +
                '<div class="form-group">' +
                  '<label class="form-label" for="at-subject">קורס</label>' +
                  '<input class="form-input" id="at-subject" dir="auto" list="course-suggestions" maxlength="200" placeholder="שם הקורס" autocomplete="off" />' +
                "</div>" +
                '<div class="form-group">' +
                  '<label class="form-label" for="at-due">להגשה עד</label>' +
                  '<input class="form-input" type="date" id="at-due" />' +
                "</div>" +
              "</div>" +
              '<div class="form-group">' +
                '<label class="form-label" for="at-exercises-count">מספר תרגילים במטלה (לצ׳ק ליסט)</label>' +
                '<div class="exercise-count-row">' +
                  '<input class="form-input" type="number" id="at-exercises-count" min="0" max="100" step="1" placeholder="למשל: 5" />' +
                  '<div class="exercise-quick-picks" role="group" aria-label="בחירה מהירה של כמות תרגילים">' +
                    '<button type="button" class="exercise-quick-btn" data-ex-preset="3">3</button>' +
                    '<button type="button" class="exercise-quick-btn" data-ex-preset="4">4</button>' +
                    '<button type="button" class="exercise-quick-btn" data-ex-preset="5">5</button>' +
                    '<button type="button" class="exercise-quick-btn" data-ex-preset="6">6</button>' +
                    '<button type="button" class="exercise-quick-btn" data-ex-preset="8">8</button>' +
                    '<button type="button" class="exercise-quick-btn" data-ex-preset="10">10</button>' +
                  "</div>" +
                "</div>" +
                '<p class="form-hint">יוצר אוטומטית צ׳ק ליסט של תרגיל 1 עד המספר שבחרת. אפשר לשנות או להוסיף גם אחר כך.</p>' +
              "</div>" +
            "</div>" +
            '<div class="modal-footer">' +
              '<button class="btn btn-ghost" type="button" id="modal-cancel">ביטול</button>' +
              '<button class="btn btn-primary" type="submit" id="modal-save">' + (task ? "שמירת שינויים" : icon("plus") + " הוספת מטלה") + "</button>" +
            "</div>" +
          "</form>" +
        "</div>" +
      "</div>";

    document.body.classList.add("modal-open");
    $("#view-app").inert = true;
    var overlay = $("#modal-overlay");
    overlay.addEventListener("click", function (e) { if (e.target === overlay) closeModal(); });
    $("#modal-close").addEventListener("click", closeModal);
    $("#modal-cancel").addEventListener("click", closeModal);
    document.addEventListener("keydown", onModalKeydown);

    var titleEl = $("#at-title");
    var errorEl = $("#at-error");
    var exercisesInput = $("#at-exercises-count");
    if (task) {
      titleEl.value = task.title;
      $("#at-subject").value = task.subject === "General" ? "" : task.subject;
      $("#at-due").value = /^\d{4}-\d{2}-\d{2}$/.test(task.due) ? task.due : "";
      exercisesInput.value = task.subtasks && task.subtasks.length ? String(task.subtasks.length) : "";
    } else if (preset && preset.subject) {
      $("#at-subject").value = preset.subject;
    }

    $all("[data-ex-preset]", overlay).forEach(function (btn) {
      btn.addEventListener("click", function () {
        exercisesInput.value = btn.getAttribute("data-ex-preset");
      });
    });

    titleEl.addEventListener("input", function () {
      if (titleEl.value.trim()) {
        titleEl.classList.remove("invalid");
        titleEl.removeAttribute("aria-invalid");
        titleEl.removeAttribute("aria-describedby");
        errorEl.textContent = "";
      }
    });

    $("#task-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var title = titleEl.value.trim();
      if (!title) {
        titleEl.classList.add("invalid");
        titleEl.setAttribute("aria-invalid", "true");
        titleEl.setAttribute("aria-describedby", "at-error");
        errorEl.textContent = "יש להזין שם למטלה.";
        titleEl.focus();
        return;
      }
      titleEl.classList.remove("invalid");
      titleEl.removeAttribute("aria-invalid");
      titleEl.removeAttribute("aria-describedby");
      errorEl.textContent = "";
      if (!$("#at-due").reportValidity()) return;
      if (!exercisesInput.reportValidity()) return;
      var due = $("#at-due").value || "No deadline";
      var rawCount = exercisesInput.value.trim();
      var nextSubtasks = rawCount === ""
        ? (task ? task.subtasks.slice() : [])
        : buildExerciseList(Number(rawCount), task ? task.subtasks : []);
      var newTask = {
        id: task ? task.id : crypto.randomUUID(),
        title: title,
        subject: $("#at-subject").value.trim() || "כללי",
        due: due,
        dueDate: resolveDueDate(due),
        priority: (task && task.priority) || "medium",
        estMinutes: task ? task.estMinutes : 30,
        completed: task ? task.completed : false,
        status: task ? getTaskStatus(task) : "not_started",
        source: (task && task.source) || $("#modal-save").dataset.source || "Added manually",
        description: task ? task.description : "",
        subtasks: nextSubtasks
      };
      if (task && task.subtasks.length && !nextSubtasks.length) newTask.noAutoScan = true;
      if (newTask.subtasks.length > 0) {
        syncTaskFromSubtasks(newTask);
      }
      var previous = state.tasks;
      state.tasks = task ? previous.map(function (item) {
        return item.id === task.id ? Object.assign({}, item, newTask) : item;
      }) : previous.concat(newTask);
      if (!saveTasks()) { state.tasks = previous; return; }
      renderTasks();
      renderPlan();
      closeModal();
      toast((task ? "המטלה עודכנה: " : "נוספה מטלה: ") + title, "list-checks");
    });

    titleEl.focus();
  }

  /* ---------- Task details modal ---------- */
  function openTaskModal(id, focusSubtaskIdx) {
    var t = state.tasks.find(function (x) { return x.id === id; });
    if (!t) return;
    if (!$("#modal-overlay")) state.lastFocusedEl = document.activeElement;
    state.activeTaskId = id;

    var status = getTaskStatus(t);
    var isCompleted = status === "completed";
    var doneSub = t.subtasks.filter(function (s) { return s && s.done; }).length;
    var subtasksHtml = t.subtasks.map(function (s, i) {
      return (
        '<div class="modal-exercise-row">' +
          '<button class="subtask' + (s.done ? " done" : "") + '" type="button" data-subtask="' + i + '" role="checkbox" aria-checked="' + Boolean(s.done) + '">' +
            '<span class="task-check">' + icon("check") + "</span>" +
            "<span>" + escapeHtml(s.label || ("תרגיל " + (i + 1))) + "</span>" +
          "</button>" +
          (s.shared ? "" : '<button class="icon-btn modal-exercise-remove" type="button" data-remove-subtask="' + i + '" aria-label="הסרת ' + escapeHtml(s.label || ("תרגיל " + (i + 1))) + '">' +
            icon("x") +
          "</button>") +
        "</div>"
      );
    }).join("");

    var dueDisplay = t.sharedId && t.dueText
      ? '<bdi dir="ltr">' + escapeHtml(t.dueText) + "</bdi>"
      : t.due === "No deadline"
      ? "לא נקבע"
      : /^\d{4}-\d{2}-\d{2}$/.test(t.due)
        ? '<bdi dir="ltr">' + t.due.split("-").reverse().join(".") + "</bdi>"
        : escapeHtml(t.due);

    $("#modal-root").innerHTML =
      '<div class="modal-overlay" id="modal-overlay">' +
        '<div class="modal" dir="rtl" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
          '<div class="modal-header">' +
            '<div class="modal-title-wrap">' +
              bulbButtonHtml(t, true) +
              '<h2 id="modal-title">' + escapeHtml(t.title) + "</h2>" +
            "</div>" +
            '<button class="icon-btn" type="button" id="modal-close" aria-label="סגירת פרטי המטלה">' + icon("x") + "</button>" +
          "</div>" +
          '<div class="modal-body">' +
            '<div class="modal-tags">' + subjectChip(t.subject) + statusPill(status) + "</div>" +
            (t.url ? '<p><a class="btn btn-primary btn-sm" id="modal-lamda" href="' + escapeHtml(t.url) + '" target="_blank" rel="noopener noreferrer">' + icon("external-link") + " פתיחה בלמדה</a></p>" : "") +
            (t.withdrawn ? '<p class="card-sub">המטלה הוסרה מהרשימה המשותפת. ההתקדמות שלך נשמרה.</p>' : "") +
            '<p class="modal-desc">' + escapeHtml(t.description) + "</p>" +
            '<div class="modal-facts">' +
              '<div class="fact">להגשה עד<strong>' + dueDisplay + "</strong></div>" +
              '<div class="fact">התקדמות תרגילים<strong>' + (t.subtasks.length ? doneSub + " מתוך " + t.subtasks.length : "ללא תרגילים") + "</strong></div>" +
            "</div>" +
            '<section class="modal-exercises-section" aria-label="צ׳ק ליסט תרגילים">' +
              '<div class="modal-exercises-head">' +
                '<h3 class="subtasks-title">' + icon("list-checks") + " צ׳ק ליסט תרגילים</h3>" +
                '<button type="button" class="btn btn-ghost btn-sm" id="modal-quick-add-exercise">' + icon("plus") + " " + escapeHtml(nextExerciseLabel(t.subtasks)) + "</button>" +
              "</div>" +
              (subtasksHtml || '<p class="card-sub modal-exercises-empty">עדיין אין תרגילים בצ׳ק ליסט. הוסף תרגילים כדי לעקוב אחרי ההתקדמות והנורה תשתנה אוטומטית.</p>') +
              '<div class="modal-exercise-add-bar">' +
                '<input class="form-input" type="text" id="modal-new-exercise-label" maxlength="120" placeholder="הוספת תרגיל (למשל: תרגיל 4ב)" autocomplete="off" />' +
                '<button type="button" class="btn btn-primary btn-sm" id="modal-add-exercise-btn">' + icon("plus") + " הוספה</button>" +
              "</div>" +
            "</section>" +
            '<section id="task-attachments" class="task-documents" aria-label="קובצי המטלה"></section>' +
            '<section id="task-focus" class="task-focus" aria-label="טיימר למטלה"></section>' +
            '<div class="task-actions" role="group" aria-label="פעולות מטלה">' +
            (t.sharedId ? "" : '<button class="btn btn-ghost" type="button" id="modal-edit">עריכה</button>') +
            '<button class="btn btn-ghost" type="button" id="modal-archive">' + (t.archived ? "שחזור מהארכיון" : "העברה לארכיון") + '</button>' +
            (t.sharedId ? "" : '<button class="btn btn-ghost" type="button" id="modal-delete">מחיקה</button>' +
            '<button class="btn btn-ghost btn-danger-confirm" type="button" id="modal-delete-confirm" hidden>אישור מחיקה</button>') +
            '<button class="btn ' + (isCompleted ? "btn-ghost" : "btn-primary") + '" type="button" id="modal-complete">' +
              icon("check") + (isCompleted ? " החזרה לביצוע" : " סימון כהושלם") +
            "</button>" +
          "</div>" +
          "</div>" +
        "</div>" +
      "</div>";

    document.body.classList.add("modal-open");
    $("#view-app").inert = true;
    var overlay = $("#modal-overlay");
    overlay.addEventListener("click", function (e) { if (e.target === overlay) closeModal(); });
    $("#modal-close").addEventListener("click", closeModal);
    var modalBulb = overlay.querySelector("[data-cycle-status]");
    if (modalBulb) {
      modalBulb.addEventListener("click", function () { requestStatusCycle(id); });
    }
    $("#modal-complete").addEventListener("click", function () {
      requestTaskToggle(id, closeModal);
    });
    if (!t.sharedId) $("#modal-edit").addEventListener("click", function () {
      openAddTaskModal(null, state.tasks.find(function (x) { return x.id === id; }) || t);
    });
    $("#modal-archive").addEventListener("click", function () {
      // A sync may have replaced the task while this dialog was open.
      t = state.tasks.find(function (x) { return x.id === id; });
      if (!t) { closeModal(); return; }
      var previous = t.archived;
      t.archived = !previous;
      if (!saveTasks()) { t.archived = previous; return; }
      if (t.archived) window.StudyBrainTimer.pause(id);
      renderTasks();
      renderPlan();
      closeModal();
    });
    if (!t.sharedId) $("#modal-delete").addEventListener("click", function () {
      $("#modal-delete").hidden = true;
      $("#modal-delete-confirm").hidden = false;
      $("#modal-delete-confirm").focus();
    });
    if (!t.sharedId) $("#modal-delete-confirm").addEventListener("click", function () {
      var previous = state.tasks;
      state.tasks = previous.filter(function (item) { return item.id !== id; });
      if (!saveTasks()) { state.tasks = previous; return; }
      window.StudyBrainTimer.pause(id);
      renderTasks();
      renderPlan();
      closeModal();
      toast("המטלה נמחקה", "check-circle");
    });
    mountTaskAttachments($("#task-attachments"), id);
    window.StudyBrainTimer.mount($("#task-focus"), t.id);
    var aiBtn = $("#modal-ai");
    if (aiBtn) {
      aiBtn.addEventListener("click", function () {
        closeModal();
        renderAI(id);
        var section = $(".ai-section");
        if (section) section.scrollIntoView({ behavior: "smooth", block: "start" });
        toast("AI explanation loaded for \u201c" + t.title + "\u201d", "sparkles");
      });
    }
    $all("[data-subtask]", overlay).forEach(function (btn) {
      btn.addEventListener("click", function () {
        toggleTaskExercise(id, Number(btn.getAttribute("data-subtask")), true);
      });
    });
    $all("[data-remove-subtask]", overlay).forEach(function (btn) {
      btn.addEventListener("click", function () {
        removeTaskExercise(id, Number(btn.getAttribute("data-remove-subtask")));
      });
    });
    var quickAddEx = $("#modal-quick-add-exercise");
    if (quickAddEx) {
      quickAddEx.addEventListener("click", function () {
        addTaskExercise(id, "", true);
      });
    }
    var newExInput = $("#modal-new-exercise-label");
    var addExBtn = $("#modal-add-exercise-btn");
    function submitModalExercise() {
      addTaskExercise(id, newExInput ? newExInput.value : "", true);
    }
    if (addExBtn) addExBtn.addEventListener("click", submitModalExercise);
    if (newExInput) {
      newExInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); submitModalExercise(); }
      });
    }
    document.addEventListener("keydown", onModalKeydown);
    var focusTarget = typeof focusSubtaskIdx === "number"
      ? overlay.querySelector('[data-subtask="' + focusSubtaskIdx + '"]')
      : null;
    (focusTarget || $("#modal-close")).focus();
  }

  /* ---------- Automatic PDF exercise scanner ---------- */
  var pdfScannerPromise = null;
  var pdfScanInFlight = false;
  var pdfAutoScanTried = new Set();
  var pdfAutoScanTimer = null;

  function ensurePdfScanner() {
    if (window.StudyBrainPdfScanner) return Promise.resolve(window.StudyBrainPdfScanner);
    if (!pdfScannerPromise) {
      var scannerUrl = new URL("js/pdf-scanner.js?v=forest-2", document.baseURI).href;
      pdfScannerPromise = import(scannerUrl).then(function (mod) {
        return window.StudyBrainPdfScanner || (mod && mod.default) || mod;
      }).catch(function (err) {
        pdfScannerPromise = null;
        throw err;
      });
    }
    return pdfScannerPromise;
  }

  function applyExercisesToTask(task, exercises) {
    if (!task || !Array.isArray(exercises) || !exercises.length) return false;
    var wasCompleted = !!task.completed;
    // A shared checklist belongs to the catalogue; scanning must not replace it.
    if (task.subtasks.some(function (s) { return s.shared; })) return false;
    task.subtasks = exercises.slice(0, MAX_EXERCISES).reduce(function (list, label) {
      var item = newExercise(String(label).slice(0, 500), list);
      item.done = wasCompleted;
      return list.concat(item);
    }, []);
    delete task.noAutoScan;
    syncTaskFromSubtasks(task);
    return true;
  }

  async function scanSingleTaskPdf(taskId, specificBlob, statusEl) {
    var t = state.tasks.find(function (x) { return x.id === taskId; });
    if (!t) return 0;
    if (statusEl) statusEl.textContent = "סורק את ה־PDF לאיתור תרגילים…";
    try {
      var scanner = await ensurePdfScanner();
      var exercises = [];
      if (specificBlob) {
        exercises = await scanner.scanBlob(specificBlob, t.description || "");
      } else if (window.StudyBrainAttachments) {
        var res = await scanner.scanTask(t, window.StudyBrainAttachments);
        exercises = res.exercises || [];
      }
      if (!exercises.length) {
        if (statusEl) statusEl.textContent = "לא זוהו מספרי תרגילים אוטומטית ב־PDF זה. ניתן להוסיף ידנית למעלה.";
        return 0;
      }
      var previous = JSON.parse(JSON.stringify(t));
      if (!applyExercisesToTask(t, exercises)) {
        if (statusEl) statusEl.textContent = "הצ׳ק ליסט של המטלה מגיע מהרשימה המשותפת.";
        return 0;
      }
      if (!saveTasks()) { Object.assign(t, previous); return 0; }
      renderTasks();
      renderPlan();
      if (state.activeTaskId === taskId) openTaskModal(taskId);
      toast("נמצאו " + exercises.length + " תרגילים ב־PDF ונוספו לצ׳ק ליסט", "sparkles");
      return exercises.length;
    } catch (_) {
      if (statusEl) statusEl.textContent = "לא ניתן לסרוק את ה־PDF כרגע.";
      return 0;
    }
  }

  async function autoScanTasksWithPdfs(manualTrigger) {
    if (pdfScanInFlight || damagedStorage || !window.StudyBrainAttachments) return;
    var candidates = state.tasks.filter(function (t) {
      return !t.archived && !t.noAutoScan && (!Array.isArray(t.subtasks) || t.subtasks.length === 0);
    });
    if (!candidates.length) {
      if (manualTrigger) toast("לכל המטלות כבר יש צ׳ק ליסט תרגילים.", "check-circle");
      return;
    }
    // Scan current/relevant assignments first
    candidates.sort(function (a, b) {
      return Number(isCurrentDue(b)) - Number(isCurrentDue(a)) || byDue(a, b);
    });

    var scanBtn = $("#scan-pdfs-btn");
    pdfScanInFlight = true;
    if (manualTrigger && scanBtn) {
      scanBtn.disabled = true;
      scanBtn.classList.add("is-scanning");
      scanBtn.innerHTML = icon("sparkles") + " סורק PDF…";
    }

    var updatedCount = 0;
    var totalFoundExercises = 0;
    try {
      // Check which candidates actually have PDFs (or description hints) before loading pdf.js
      var workItems = [];
      for (var i = 0; i < candidates.length; i++) {
        var task = candidates[i];
        var files = [];
        try { files = await window.StudyBrainAttachments.list(task.id); } catch (_) { files = []; }
        var pdfFiles = (Array.isArray(files) ? files : []).filter(function (f) {
          if (!f || !f.blob) return false;
          var name = String(f.name || "").toLowerCase();
          var type = String(f.blob.type || "").toLowerCase();
          return type === "application/pdf" || name.endsWith(".pdf");
        });
        var sig = task.id + ":" + pdfFiles.map(function (f) { return f.id; }).join(",");
        if (!manualTrigger && pdfAutoScanTried.has(sig)) continue;
        if (!pdfFiles.length && !(task.description && /(שאלות|תרגילים)\s*\d/.test(task.description))) continue;
        workItems.push({ task: task, pdfFiles: pdfFiles, sig: sig });
      }

      if (!workItems.length) {
        if (manualTrigger) toast("לא נמצאו מטלות עם PDF שממתינות לסריקה.", "check-circle");
        return;
      }

      var scanner = await ensurePdfScanner();
      for (var w = 0; w < workItems.length; w++) {
        var item = workItems[w];
        pdfAutoScanTried.add(item.sig);
        // Re-check task still exists and still has no checklist
        var liveTask = state.tasks.find(function (x) { return x.id === item.task.id; });
        if (!liveTask || (Array.isArray(liveTask.subtasks) && liveTask.subtasks.length > 0)) continue;
        if (manualTrigger && scanBtn) {
          scanBtn.innerHTML = icon("sparkles") + " סורק (" + (w + 1) + "/" + workItems.length + ")…";
        }
        var exercises = [];
        for (var fIdx = 0; fIdx < item.pdfFiles.length; fIdx++) {
          try {
            exercises = await scanner.scanBlob(item.pdfFiles[fIdx].blob, liveTask.description || "");
            if (exercises.length > 0) break;
          } catch (_) { /* skip unreadable pdf */ }
        }
        if (!exercises.length && liveTask.description) {
          exercises = scanner.extractExercisesFromText(liveTask.description);
        }
        if (exercises.length > 0) {
          applyExercisesToTask(liveTask, exercises);
          updatedCount++;
          totalFoundExercises += exercises.length;
        }
      }

      if (updatedCount > 0) {
        if (saveTasks()) {
          renderTasks();
          renderPlan();
          if (state.activeTaskId) openTaskModal(state.activeTaskId);
          toast("נסרקו קובצי PDF ונוספו " + totalFoundExercises + " תרגילים ל־" + updatedCount + (updatedCount === 1 ? " מטלה" : " מטלות"), "sparkles");
        }
      } else if (manualTrigger) {
        toast("הסריקה הסתיימה — לא זוהו תרגילים ממוספרים נוספים בקבצים.", "check-circle");
      }
    } catch (_) {
      if (manualTrigger) toast("שגיאה בסריקת קובצי ה־PDF.", "flag");
    } finally {
      pdfScanInFlight = false;
      if (scanBtn) {
        scanBtn.disabled = false;
        scanBtn.classList.remove("is-scanning");
        scanBtn.innerHTML = icon("sparkles") + " סריקת PDF";
      }
    }
  }

  function scheduleAutoPdfScan(delayMs) {
    if (pdfAutoScanTimer) clearTimeout(pdfAutoScanTimer);
    pdfAutoScanTimer = setTimeout(function () {
      pdfAutoScanTimer = null;
      autoScanTasksWithPdfs(false);
    }, typeof delayMs === "number" ? delayMs : 600);
  }

  function mountTaskAttachments(area, id) {
    area.innerHTML = '<div class="task-documents-head"><h3>' + icon("file-text") + ' קובצי המטלה</h3>' +
      '<label class="btn btn-ghost btn-sm task-pdf-picker">' + icon("upload") + ' צירוף PDF' +
      '<input id="task-pdf" type="file" aria-label="צירוף PDF למטלה" accept=".pdf,application/pdf"></label></div>' +
      '<p role="status" class="card-sub"></p><ul></ul>';
    var input = area.querySelector("input");
    var list = area.querySelector("ul");
    var status = area.querySelector('[role="status"]');
    var attachments = window.StudyBrainAttachments;
    async function render() {
      var files = await attachments.list(id);
      list.replaceChildren();
      if (!files.length) {
        var empty = document.createElement("li");
        empty.className = "card-sub";
        empty.textContent = "אין קובץ מצורף";
        list.append(empty);
      }
      files.forEach(function (file) {
        var row = document.createElement("li");
        var download = document.createElement("button");
        download.type = "button";
        download.className = "btn btn-ghost btn-sm task-pdf-download";
        download.textContent = file.name;
        download.setAttribute("aria-label", "הורדה: " + file.name);
        download.onclick = function () {
          var url = URL.createObjectURL(file.blob);
          var link = document.createElement("a");
          link.href = url;
          link.download = file.name;
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
        };
        var scanBtn = document.createElement("button");
        scanBtn.type = "button";
        scanBtn.className = "btn btn-ghost btn-sm task-pdf-scan";
        scanBtn.innerHTML = icon("sparkles") + " סריקת תרגילים";
        scanBtn.setAttribute("aria-label", "סריקת תרגילים מתוך " + file.name);
        scanBtn.onclick = async function () {
          scanBtn.disabled = true;
          try {
            await scanSingleTaskPdf(id, file.blob, status);
          } finally {
            scanBtn.disabled = false;
          }
        };
        var remove = document.createElement("button");
        remove.type = "button";
        remove.className = "btn btn-ghost btn-sm";
        remove.textContent = "הסרה";
        remove.setAttribute("aria-label", "הסרת " + file.name);
        remove.onclick = async function () {
          try { await attachments.remove(file.id); await render(); }
          catch (_) { status.textContent = "לא ניתן להסיר את הקובץ."; }
        };
        row.append(download, scanBtn, remove);
        list.append(row);
      });
    }
    input.onchange = async function () {
      var file = input.files[0];
      if (!file) return;
      input.disabled = true;
      try {
        await attachments.add(id, file);
        await render();
        status.textContent = "ה־PDF נשמר במכשיר הזה.";
        var t = state.tasks.find(function (x) { return x.id === id; });
        if (t && (!Array.isArray(t.subtasks) || t.subtasks.length === 0)) {
          await scanSingleTaskPdf(id, file, status);
        }
      } catch (error) {
        status.textContent = error.message || "לא ניתן לשמור את הקובץ.";
      } finally {
        input.value = "";
        input.disabled = false;
      }
    };
    render().catch(function () { status.textContent = "לא ניתן לטעון את קובצי המטלה."; });
  }

  function onModalKeydown(e) {
    if ($("#task-completion-dialog").open) return;
    if (e.key === "Escape") { e.preventDefault(); closeModal(); return; }
    if (e.key === "Tab") {
      var modal = $("#modal-root .modal");
      if (!modal) return;
      var selector = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';
      var focusables = $all(selector, modal).filter(function (el) {
        return !el.hidden && !el.closest("[hidden]") && (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0);
      });
      if (!focusables.length) return;
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (!modal.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  function closeModal() {
    $("#modal-root").innerHTML = "";
    document.body.classList.remove("modal-open");
    $("#view-app").inert = false;
    document.removeEventListener("keydown", onModalKeydown);
    state.activeTaskId = null;
    var target = state.lastFocusedEl;
    state.lastFocusedEl = null;
    if (target && document.contains(target) && !target.closest("[hidden]")) {
      target.focus();
      return;
    }
    var fallback = $("#panel-tasks:not([hidden]) #task-list .task-title-btn")
      || $("#panel-tasks:not([hidden]) [data-filter][aria-pressed='true']")
      || $("#panel-course:not([hidden]) #course-add-task")
      || $("#panel-home:not([hidden]) #quick-add-task")
      || $("#panel-calendar:not([hidden]) #calendar-today");
    if (fallback) fallback.focus();
  }

  /* ---------- Upload / scan ---------- */
  function initUpload() {
    var dz = $("#dropzone");
    var input = $("#file-input");

    $("#browse-btn").addEventListener("click", function () { input.click(); });
    $("#sample-btn").addEventListener("click", function () { startScan(null, "sample-worksheet.jpg"); });

    input.addEventListener("change", function () {
      if (input.files && input.files[0]) startScan(input.files[0], input.files[0].name);
    });

    ["dragenter", "dragover"].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add("dragover"); });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove("dragover"); });
    });
    dz.addEventListener("drop", function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f && f.type.indexOf("image/") === 0) startScan(f, f.name);
      else toast("Please drop an image file", "image");
    });
  }

  function startScan(file, fileName) {
    var area = $("#scan-area");
    var thumbInner = icon("image");
    area.innerHTML =
      '<div class="scan-preview">' +
        '<div class="scan-thumb" id="scan-thumb">' + thumbInner + "</div>" +
        '<div class="scan-meta">' +
          "<strong>" + escapeHtml(fileName) + "</strong>" +
          '<span id="scan-status">Scanning for assignments…</span>' +
          '<div class="scan-progress"><div class="scan-progress-fill" id="scan-fill"></div></div>' +
        "</div>" +
      "</div>" +
      '<div class="scan-results" id="scan-results"></div>';

    if (file) {
      var reader = new FileReader();
      reader.onload = function () {
        $("#scan-thumb").innerHTML = '<img src="' + reader.result + '" alt="Preview of uploaded homework photo" />';
      };
      reader.readAsDataURL(file);
    }

    // Mock scan: progress bar over ~1.8s, then show detected tasks.
    var fill = $("#scan-fill");
    var stages = [18, 42, 67, 88, 100];
    stages.forEach(function (pct, i) {
      setTimeout(function () {
        fill.style.width = pct + "%";
        if (pct === 100) finishScan();
      }, 350 * (i + 1));
    });
  }

  function finishScan() {
    $("#scan-status").textContent = "Scan complete";
    var results = $("#scan-results");
    var alreadyAdded = state.detectedAdded;
    results.innerHTML =
      '<div class="scan-result-banner">' + icon("check-circle") + "Found " + MOCK.detectedTasks.length + " assignments in your photo</div>" +
      MOCK.detectedTasks.map(function (t) {
        return (
          '<div class="detected-item">' +
            icon("file-text") +
            '<div class="detected-info"><strong>' + escapeHtml(t.title) + "</strong><span>Due " + escapeHtml(t.due) + " · ~" + t.estMinutes + " min</span></div>" +
            subjectChip(t.subject) +
          "</div>"
        );
      }).join("") +
      '<button class="btn btn-primary" type="button" id="add-detected"' + (alreadyAdded ? " disabled" : "") + ">" +
        icon("plus") + (alreadyAdded ? " Already added to checklist" : " Add all to checklist") +
      "</button>";

    var addBtn = $("#add-detected");
    if (!alreadyAdded) {
      addBtn.addEventListener("click", function () {
        MOCK.detectedTasks.forEach(function (t) {
          state.tasks.push(JSON.parse(JSON.stringify(t)));
        });
        state.detectedAdded = true;
        saveTasks();
        addBtn.disabled = true;
        addBtn.innerHTML = icon("check") + " Added to checklist";
        renderTasks();
        renderPlan();
        toast(MOCK.detectedTasks.length + " tasks added to your checklist", "list-checks");
      });
    }
  }

  /* ---------- Study plan ---------- */
  function renderPlan() {
    var timer = window.StudyBrainTimer;
    var running = timer.runningId();
    var standalone = running === timer.standaloneId;
    var active = state.tasks.find(function (task) {
      return !task.archived && task.id === running;
    });
    var area = $("#plan-area");
    if (!active && !standalone) {
      area.innerHTML =
        '<div class="plan-idle">' +
          '<p class="card-sub">אפשר לבחור משך סשן ולהתחיל מיקוד מתוך כל מטלה או מעמוד הפומודורו.</p>' +
          '<button type="button" class="btn btn-ghost" id="plan-open-pomodoro">' + icon("timer") + " פתיחת פומודורו</button>" +
        "</div>";
      $("#plan-open-pomodoro").onclick = timer.openStandalone;
      return;
    }
    area.innerHTML = '<div class="plan-summary"><strong>' + (standalone ? "פומודורו" : escapeHtml(active.title)) +
      '</strong><p id="active-focus-time" dir="ltr"></p>' +
      '<button type="button" class="btn btn-ghost" id="plan-start">' +
      (standalone ? "פתיחת הטיימר" : "פתיחת המטלה") + '</button></div>';
    $("#plan-start").onclick = standalone ? timer.openStandalone : function () { openTaskModal(active.id); };
    updateFocusTime();
  }

  function updateFocusTime() {
    var remaining = $("#active-focus-time");
    if (remaining) remaining.textContent = window.StudyBrainTimer.remainingLabel();
  }

  /* ---------- AI explanation ---------- */
  function renderAI(taskId) {
    var ai = MOCK.aiExplanations[taskId || "t1"] || MOCK.aiExplanations.t1;
    var task = taskId && state.tasks.find(function (t) { return t.id === taskId; });
    var subtitle = task ? "For: " + task.title : "From your scanned Math worksheet";

    var subEl = document.querySelector(".ai-section .card-sub");
    if (subEl) subEl.textContent = subtitle;

    $("#ai-area").innerHTML =
      '<div class="ai-problem">' +
        subjectChip(ai.subject) +
        '<span class="ai-problem-math">' + escapeHtml(ai.problem) + "</span>" +
        '<span class="chip" style="color:var(--muted);background:var(--surface)">' + escapeHtml(ai.topic) + "</span>" +
      "</div>" +
      '<div class="ai-confidence">' + icon("check-circle") + escapeHtml(ai.confidence) + "</div>" +
      '<div id="ai-steps-area"><button class="btn btn-accent" type="button" id="ai-explain">' + icon("sparkles") + " Explain it step by step</button></div>";

    $("#ai-explain").addEventListener("click", function () {
      $("#ai-steps-area").innerHTML =
        '<div class="ai-steps">' +
          ai.steps.map(function (s, i) {
            return (
              '<div class="ai-step">' +
                '<span class="ai-step-num" aria-hidden="true">' + (i + 1) + "</span>" +
                "<div><h4>" + escapeHtml(s.title) + "</h4><p>" + escapeHtml(s.body) + "</p>" +
                '<code class="ai-math">' + escapeHtml(s.math) + "</code></div>" +
              "</div>"
            );
          }).join("") +
        "</div>" +
        '<div class="ai-answer">' + icon("check-circle") + "Answer: " + escapeHtml(ai.answer) + "</div>" +
        '<div class="concept-row">' +
          ai.concepts.map(function (c) { return '<span class="concept-chip">' + escapeHtml(c) + "</span>"; }).join("") +
        "</div>";
    });
  }

  /* ---------- Resources ---------- */
  function renderResourceFilters() {
    var subjects = ["All"].concat(Object.keys(
      MOCK.resources.reduce(function (acc, r) { acc[r.subject] = true; return acc; }, {})
    ));
    $("#resource-filters").innerHTML = subjects.map(function (s) {
      return '<button class="filter-btn" type="button" data-rfilter="' + escapeHtml(s) + '" aria-pressed="' + (s === state.resourceFilter) + '">' + escapeHtml(s) + "</button>";
    }).join("");
    $all("[data-rfilter]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.resourceFilter = btn.getAttribute("data-rfilter");
        renderResourceFilters();
        renderResources();
      });
    });
  }

  function renderResources() {
    var typeIcon = { video: "video", article: "file-text", practice: "pencil", flashcards: "layers" };
    var items = MOCK.resources.filter(function (r) {
      return state.resourceFilter === "All" || r.subject === state.resourceFilter;
    });
    $("#resource-grid").innerHTML = items.map(function (r) {
      return (
        '<article class="resource-card" tabindex="0" role="link" aria-label="' + escapeHtml(r.title) + " on " + escapeHtml(r.source) + '">' +
          '<div class="resource-top">' +
            '<span class="resource-type rt-' + r.type + '">' + icon(typeIcon[r.type]) + "</span>" +
            subjectChip(r.subject) +
          "</div>" +
          "<h3>" + escapeHtml(r.title) + "</h3>" +
          '<div class="resource-meta">' +
            "<span>" + escapeHtml(r.source) + "</span>" +
            "<span>·</span><span>" + escapeHtml(r.meta) + "</span>" +
            '<span class="resource-rating">' + icon("star") + r.rating.toFixed(1) + "</span>" +
          "</div>" +
        "</article>"
      );
    }).join("");
    $all(".resource-card").forEach(function (card) {
      function openMock() { toast("Opening “" + card.querySelector("h3").textContent + "” (demo)", "external-link"); }
      card.addEventListener("click", openMock);
      card.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openMock(); }
      });
    });
  }

  window.StudyBrainTasks = {
    snapshot: function () {
      if (damagedStorage) throw Error("לא ניתן לסנכרן כי המטלות המקומיות לא נטענו.");
      return JSON.parse(JSON.stringify(state.tasks));
    },
    completeShared: function (ids) {
      return ids.filter(function (id) { return setTaskCompleted(id, true); }).length;
    },
    replaceFromCloud: function (tasks) {
      var previous = state.tasks;
      state.tasks = normalizeTaskList(tasks);
      if (!saveTasks()) { state.tasks = previous; throw Error("לא ניתן לשמור את המטלות במכשיר."); }
      renderTasks();
      renderPlan();
      scheduleAutoPdfScan(900);
    },
    list: function () { return state.tasks.filter(function (t) { return !t.archived; }).map(function (t) { return {id:t.id, title:t.title, subject:t.subject, due:t.due, completed:t.completed}; }); },
    open: openTaskModal,
    openNew: function (preset) { openAddTaskModal(null, null, preset); }
  };
  /* ---------- Boot ---------- */
  document.addEventListener("DOMContentLoaded", function () {
    window.addEventListener("studybrain-focus-changed", renderPlan);
    window.addEventListener("studybrain-focus-tick", updateFocusTime);
    loadSavedTasks();
    hydrateIcons(document);
    initTheme();
    initViews();
    initChecklist();
    window.addEventListener("studysnap-file-task", function (event) {
      openAddTaskModal();
      $("#at-title").value = event.detail.name;
      $("#at-subject").value = event.detail.course;
      $("#modal-save").dataset.source = event.detail.name;
    });
    document.getElementById("export-tasks").addEventListener("click", function () {
      var blob = new Blob([JSON.stringify({exportedAt: new Date().toISOString(), tasks: state.tasks}, null, 2)], {type: "application/json"});
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a"); link.href = url; link.download = "studybrain-tasks.json"; document.body.appendChild(link); link.click(); link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
    });
    document.getElementById("import-tasks").addEventListener("change", async function (event) {
      var input=event.target, file=input.files[0], status=document.getElementById("import-status");
      if (!file) return;
      try {
        if(file.size>2*1024*1024) throw Error("הגיבוי גדול מדי (עד 2MB).");
        if (damagedStorage) throw Error("הנתונים הקיימים פגומים; יש לשחזרם לפני ייבוא.");
        var incoming=normalizeTaskList(window.StudyBrainBackup.parse(JSON.parse(await file.text())));
        var merged=window.StudyBrainBackup.merge(state.tasks,incoming);
        merged.tasks=normalizeTaskList(merged.tasks);
        window.StudyBrainStorage.setItem(TASKS_KEY,JSON.stringify({tasks:merged.tasks,detectedAdded:state.detectedAdded}));
        state.tasks=merged.tasks;renderTasks();renderPlan();
        status.textContent="נוספו "+merged.added+" מטלות. מטלות קיימות נשמרו ללא שינוי.";
      } catch(e) { status.textContent="הייבוא נכשל. "+e.message; }
      input.value="";
    });
    renderPlan();
    window.addEventListener("studybrain-files-synced", function () { scheduleAutoPdfScan(500); });
    scheduleAutoPdfScan(1200);

  });
})();
