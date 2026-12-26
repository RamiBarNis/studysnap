/* StudyBrain: configurable focus sessions and local completion history. */
(function (root) {
  "use strict";
  var DURATION = 50 * 60 * 1000;
  var MAX_DURATION = 180 * 60 * 1000;
  var MAX_CLOCK_SKEW = 10 * 60 * 1000;
  var REMOTE_SYNCED_GRACE = 5000;
  var STANDALONE_ID = "studybrain:standalone-pomodoro";
  var SUBJECT_COLORS = ["#38b896","#e8c252","#4cc3d9","#e08256","#7ec868","#b589d6"];
  function normalizeSubject(value) { return typeof value === "string" ? value.trim().slice(0, 200) : ""; }
  function collectSubjectChoices(courseNames) {
    var list = [];
    var seen = new Set();
    function add(name) {
      var normalized = normalizeSubject(name);
      if (!normalized || seen.has(normalized)) return;
      seen.add(normalized);
      list.push(normalized);
    }
    (Array.isArray(courseNames) ? courseNames : []).forEach(add);
    return list.sort(function (a, b) { return a.localeCompare(b, "he"); });
  }
  function subjectColor(subject) {
    var hash=0;
    for(var i=0;i<subject.length;i++) hash=(hash*31+subject.charCodeAt(i))>>>0;
    return SUBJECT_COLORS[hash%SUBJECT_COLORS.length];
  }
  function createClock(storage, now, options) {
    now = now || Date.now;
    options = options || {};
    var deviceId = typeof options.deviceId === "string" ? options.deviceId.slice(0, 80) : "";
    var isClockSynced = typeof options.clockSynced === "function" ? options.clockSynced : function () { return false; };
    var key = "studybrain-focus-v1", records = Object.create(null), sessions = [], control = 0;
    var sessionIds = new Set();
    try {
      var saved = JSON.parse(storage.getItem(key) || "{}");
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) saved = {};
      control = Number(saved.__control) || 0;
      if (Array.isArray(saved.__sessions)) {
        var sessionMap = new Map();
        saved.__sessions.forEach(function (s) {
          if (!s || typeof s !== "object" || typeof s.id !== "string" || !s.id ||
              !Number.isFinite(s.completedAt) || !Number.isFinite(s.duration) ||
              s.duration <= 0 || s.duration > MAX_DURATION) return;
          var subject = normalizeSubject(s.subject);
          var existing = sessionMap.get(s.id);
          if (!existing) {
            sessionMap.set(s.id, {id: s.id, completedAt: s.completedAt, duration: s.duration, subject: subject});
          } else if (!existing.subject && subject) {
            existing.subject = subject;
          }
        });
        sessions = Array.from(sessionMap.values());
        sessions.forEach(function (s) { sessionIds.add(s.id); });
      }
      Object.keys(saved).forEach(function (id) {
        if (id === "__control" || id === "__sessions") return;
        var r = saved[id], duration = r && r.duration || DURATION;
        if (r && typeof r === "object" && Number.isFinite(duration) && duration >= 60000 && duration <= MAX_DURATION &&
            Number.isFinite(r.remaining) && r.remaining >= 0 && r.remaining <= duration &&
            (r.endAt === null || (Number.isFinite(r.endAt) && r.endAt > 0 && r.endAt <= now() + duration + MAX_CLOCK_SKEW))) {
          var alreadyCompleted = r.endAt !== null && sessionIds.has(id + ":" + r.endAt);
          var entry = {
            remaining: alreadyCompleted ? 0 : r.remaining,
            endAt: alreadyCompleted ? null : r.endAt,
            duration: duration,
            subject: normalizeSubject(r.subject)
          };
          if (typeof r.owner === "string" && r.owner) entry.owner = r.owner.slice(0, 80);
          if (r.clockSynced) entry.clockSynced = true;
          records[id] = entry;
        }
      });
    } catch (_) { /* A damaged timer must not prevent opening tasks. */ }
    // Highest stamp not written with an unconfirmed clock; see rebase.
    var controlFloor = control, unsyncedChange = false;
    function save(changed) {
      // A stamp far in the future is left over from an old clock bug; do not build on it.
      if(changed) control = control > now() + MAX_CLOCK_SKEW ? now() : Math.max(now(), control + 1);
      if(changed) {
        unsyncedChange = !isClockSynced();
        if(!unsyncedChange) controlFloor = control;
      }
      try { storage.setItem(key, JSON.stringify(Object.assign({}, records, {__sessions:sessions,__control:control}))); return true; }
      catch (_) { return false; }
    }
    function canFinalize(r) {
      if (r.endAt === null || r.endAt > now()) return false;
      if (!r.owner || !deviceId || r.owner === deviceId) return true;
      var grace = (r.clockSynced && isClockSynced()) ? REMOTE_SYNCED_GRACE : MAX_CLOCK_SKEW;
      return now() - r.endAt >= grace;
    }
    function get(id) {
      if (!records[id]) records[id] = {remaining: DURATION, endAt: null, duration:DURATION};
      var r = records[id];
      if (canFinalize(r)) {
        var sessionId = id + ":" + r.endAt;
        if (!sessionIds.has(sessionId)) {
          sessionIds.add(sessionId);
          sessions.push({id:sessionId, completedAt:r.endAt, duration:r.duration, subject: r.subject || ""});
        }
        r.remaining = 0; r.endAt = null; save();
      }
      return {remaining: r.endAt === null ? r.remaining : Math.min(r.duration, Math.max(0, r.endAt - now())), running: r.endAt !== null};
    }
    function flush() {
      var changed = false;
      Object.keys(records).forEach(function (id) {
        var r = records[id];
        if (r && canFinalize(r)) {
          changed = true;
          get(id);
        }
      });
      return changed;
    }
    // The clock just moved by delta. Move timers this device started before it knew the
    // server time by the same amount, so their remaining time does not jump, and restamp
    // changes made with the wrong clock so other devices order them correctly.
    function rebase(delta) {
      var changed = false;
      Object.keys(records).forEach(function (id) {
        var r = records[id];
        if (r.endAt === null || r.clockSynced || (r.owner && r.owner !== deviceId)) return;
        r.endAt += delta;
        r.clockSynced = true;
        changed = true;
      });
      if (changed || unsyncedChange) {
        if (unsyncedChange) control = controlFloor;
        save(true);
      }
      return changed;
    }
    return {
      get: get,
      flush: flush,
      rebase: rebase,
      used: function(id){var r=records[id];return !!r && (r.endAt !== null || r.remaining !== r.duration);},
      duration: function(id){get(id);return records[id].duration;},
      subject: function(id){get(id);return records[id].subject || "";},
      setDuration: function(id,minutes){
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180 || get(id).running) return false;
        records[id]={remaining:minutes*60000,endAt:null,duration:minutes*60000,subject:records[id].subject || ""};return save(true);
      },
      sessions: function(){Object.keys(records).forEach(get);return sessions.map(function(s){return Object.assign({},s);});},
      start: function (id, subject) {
        Object.keys(records).forEach(function (other) {
          var current = get(other);
          if (other !== id && current.running) {records[other].remaining=current.remaining; records[other].endAt=null;}
        });
        var current = get(id);
        if (current.running) return true;
        var fresh = current.remaining === 0 || current.remaining === records[id].duration;
        if (fresh || !records[id].subject) records[id].subject = normalizeSubject(subject) || records[id].subject || "";
        if (current.remaining === 0) records[id].remaining = records[id].duration;
        records[id].endAt = now() + records[id].remaining;
        if (deviceId) records[id].owner = deviceId;
        if (isClockSynced()) records[id].clockSynced = true;
        else delete records[id].clockSynced;
        return save(true);
      },
      pause: function (id) { var current=get(id);records[id].remaining=current.remaining;records[id].endAt=null;return save(true); },
      elapsed: function (id) { var current=get(id);return records[id].duration-current.remaining; },
      // Save the minutes actually studied. While running, the session keeps the ID its full
      // completion would have had, so another device finishing it cannot count it twice.
      finish: function (id) {
        var current=get(id), r=records[id], elapsed=r.duration-current.remaining;
        if (current.remaining === 0 || elapsed < 60000) return false;
        var sessionId=id+":"+(r.endAt === null ? "partial:"+now() : r.endAt);
        if (!sessionIds.has(sessionId)) {
          sessionIds.add(sessionId);
          sessions.push({id:sessionId,completedAt:now(),duration:elapsed,subject:r.subject || ""});
        }
        r.remaining=r.duration;r.endAt=null;return save(true);
      },
      reset: function (id) { get(id);records[id].remaining=records[id].duration;records[id].endAt=null;return save(true); },
      runningId: function () { return Object.keys(records).find(function (id) { return get(id).running; }); }
    };
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      createClock: createClock,
      duration: DURATION,
      maxClockSkew: MAX_CLOCK_SKEW,
      remoteSyncedGrace: REMOTE_SYNCED_GRACE,
      collectSubjectChoices: collectSubjectChoices
    };
    return;
  }
  var storage;
  try { storage = root.StudyBrainStorage || root.localStorage; } catch (_) { storage = {getItem: function () {}, setItem: function () {throw Error("Storage unavailable");}}; }
  var deviceId = "";
  try {
    deviceId = root.localStorage.getItem("studybrain-device-id") || "";
    if (!deviceId) {
      deviceId = (root.crypto && root.crypto.randomUUID) ? root.crypto.randomUUID() : ("dev-" + Date.now() + "-" + Math.random().toString(36).slice(2));
      root.localStorage.setItem("studybrain-device-id", deviceId);
    }
  } catch (_) {
    deviceId = "dev-" + Date.now() + "-" + Math.random().toString(36).slice(2);
  }
  var OFFSET_KEY = "studybrain-clock-offset";
  // Start from the last measured offset, so a reload does not shift a running timer.
  function savedOffset() {
    try {
      var raw = root.localStorage.getItem(OFFSET_KEY), value = Number(raw);
      return raw && Number.isFinite(value) && Math.abs(value) <= MAX_CLOCK_SKEW ? value : null;
    } catch (_) { return null; }
  }
  var clockOffset = savedOffset() || 0;
  var clockSynced = false;
  function syncedNow() { return Date.now() + clockOffset; }
  function moveClock(offset) {
    var delta = offset - clockOffset;
    clockOffset = offset;
    clockSynced = true;
    return clock.rebase(delta);
  }
  // All tabs must run on one clock: a tab that is ahead would end a timer started in this one.
  function adoptSavedOffset() {
    var offset = savedOffset();
    return offset !== null && offset !== clockOffset && moveClock(offset);
  }
  var clockOptions = { deviceId: deviceId, clockSynced: function () { return clockSynced; } };
  var clock = createClock(storage, syncedNow, clockOptions), mounts = [], baseTitle = document.title;
  var homeHoursScope = "day";
  var manualDates = Object.create(null);
  function notifyUrgent() { root.dispatchEvent(new Event("studybrain-sync-urgent")); }
  function format(ms) { var seconds = Math.ceil(ms / 1000); return String(Math.floor(seconds / 60)).padStart(2,"0") + ":" + String(seconds % 60).padStart(2,"0"); }
  var lastRunning;
  function render() {
    var completed = clock.flush();
    var running = clock.runningId();
    document.title = running ? format(clock.get(running).remaining) + " · מיקוד — StudyBrain" : baseTitle;
    if (lastRunning !== running) {
      lastRunning = running;
      root.dispatchEvent(new Event("studybrain-focus-changed"));
    }
    if (running) root.dispatchEvent(new Event("studybrain-focus-tick"));
    renderStats();
    mounts = mounts.filter(function(mount){return document.contains(mount.el);});
    mounts.forEach(renderMount);
    if (completed) notifyUrgent();
  }
  function renderMount(mounted) {
    var value = clock.get(mounted.id), el = mounted.el, duration = clock.duration(mounted.id), minutes = duration / 60000;
    var subjectInput = el.querySelector(".focus-subject");
    if (subjectInput) {
      var locked = value.running || (value.remaining > 0 && value.remaining < duration && !!clock.subject(mounted.id));
      subjectInput.disabled = locked;
      if (locked) {
        subjectInput.value = clock.subject(mounted.id);
        var hasChip = Array.from(el.querySelectorAll(".focus-subject-option[data-subject]")).some(function (btn) {
          return btn.dataset.subject === subjectInput.value;
        });
        if (subjectInput.value && !hasChip) subjectInput.hidden = false;
      }
    }
    var durationInput = el.querySelector(".focus-minutes");
    if (mounted.duration !== duration) durationInput.value = minutes;
    mounted.duration = duration;
    durationInput.disabled = value.running;
    var applyBtn = el.querySelector(".focus-settings-apply");
    if (applyBtn) applyBtn.disabled = value.running;
    el.classList.toggle("focus-running", value.running);
    el.style.setProperty("--sand", (value.remaining / duration * 100) + "%");
    el.style.setProperty("--sand-fallen", (100 - value.remaining / duration * 100) + "%");
    el.style.setProperty("--focus-progress", (100 - value.remaining / duration * 100) + "%");
    var subjectDisplay=el.querySelector(".focus-active-subject");
    if(subjectDisplay) subjectDisplay.textContent=subjectInput.value || "בחירת מקצוע";
    el.querySelector(".task-timer-time").textContent = format(value.remaining);
    var status = el.querySelector(".task-timer-status");
    var message = value.running ? "זמן להתרכז. סגירת החלון לא עוצרת את הטיימר." :
      value.remaining === 0 ? minutes + " דקות הושלמו. זמן להפסקה!" :
      value.remaining < duration ? "הטיימר מושהה" :
      mounted.id === STANDALONE_ID ? "" : minutes + " דקות למטלה הזאת, בקצב שלך";
    if (status.textContent !== message) status.textContent = message;
    var finishBtn = el.querySelector(".task-timer-finish");
    finishBtn.hidden = value.remaining === 0 || value.remaining === duration;
    finishBtn.disabled = duration - value.remaining < 60000;
    finishBtn.title = finishBtn.disabled ? "אפשר לשמור אחרי דקה אחת לפחות" : "";
    el.querySelector(".task-timer-toggle").textContent = mounted.id === STANDALONE_ID ? (value.running ? "השהיה" : value.remaining === 0 ? "התחל מחדש" : value.remaining < duration ? "המשך" : "התחל") : value.running ? "השהיה" : value.remaining === 0 ? "התחל מחדש · " + minutes + " דקות" : value.remaining < duration ? "המשך" : "התחל · " + minutes + " דקות";
    el.querySelectorAll(".focus-subject-option").forEach(function(button){
      button.disabled = !!subjectInput && subjectInput.disabled;
      button.setAttribute("aria-pressed",String(button.dataset.subject === subjectInput.value));
    });
    el.querySelectorAll(".focus-preset").forEach(function(button){
      button.disabled=value.running;
      button.setAttribute("aria-pressed",String(Number(button.dataset.minutes) === minutes));
    });
  }
  function dateKey(date) {return date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0")+"-"+String(date.getDate()).padStart(2,"0");}
  var statsSignature = "";
  function renderStats() {
    var today = dateKey(new Date());
    var weekInput=document.getElementById("focus-week"), monthInput=document.getElementById("focus-month");
    var studyDay = document.getElementById("study-day");
    if (!weekInput.value || !manualDates["focus-week"]) weekInput.value = today;
    if (!monthInput.value || !manualDates["focus-month"]) monthInput.value = today.slice(0,7);
    if (!studyDay.value || !manualDates["study-day"]) studyDay.value = today;
    var sessions=clock.sessions(), signature=JSON.stringify([sessions,weekInput.value,monthInput.value,today,homeHoursScope]);
    signature += "|" + studyDay.value;
    if (signature===statsSignature) return;
    statsSignature=signature;
    var start=new Date(weekInput.value+"T12:00:00");start.setDate(start.getDate()-start.getDay());
    renderStudyHours(sessions, studyDay.value, dateKey(start));
    renderHomeHours(sessions, today);
    renderFocusLog(sessions,today);
    var weekly = root.StudyBrainStudyStats.summarize(sessions,dateKey(start),7);
    var days=weekly.days.map(function(day){
      return {key:day.date,date:new Date(day.date+"T12:00:00"),count:day.totalMs/3600000,subjects:day.subjects};
    });
    var max=Math.max(1,...days.map(function(day){return day.count;}));
    var chart=document.getElementById("focus-chart");chart.replaceChildren();
    days.forEach(function(day){
      var column=document.createElement("button");column.type="button";
      column.className="focus-day"+(day.key===studyDay.value?" is-selected":"")+(day.key===today?" is-today-col":"");
      column.setAttribute("aria-label",day.date.toLocaleDateString("he-IL")+": "+timeLabel(day.count*3600000));
      var count=document.createElement("strong");
      var num=document.createElement("bdi");num.dir="ltr";num.textContent=day.count.toFixed(1);
      count.append(num,document.createTextNode(" ש׳"));
      var track=document.createElement("div");track.className="focus-bar-track";track.setAttribute("aria-hidden","true");
      day.subjects.forEach(function(subject){
        var bar=document.createElement("div");bar.className="focus-bar";
        bar.style.height=(subject.durationMs/3600000/max*100)+"%";
        bar.style.background=subjectColor(subject.subject);
        bar.title=subject.subject+": "+timeLabel(subject.durationMs);
        track.append(bar);
      });
      var label=document.createElement("span");label.className="focus-day-name";label.textContent=day.date.toLocaleDateString("he-IL",{weekday:"short"});
      var date=document.createElement("span");date.className="focus-day-date";date.textContent=day.date.toLocaleDateString("he-IL",{day:"numeric",month:"numeric"});
      column.append(count,track,label,date);
      column.addEventListener("click",function(){
        manualDates["study-day"] = true;
        studyDay.value=dateKey(day.date);
        renderStats();
        var heading=document.getElementById("study-day-title");
        heading.tabIndex=-1;heading.focus({preventScroll:true});
        heading.scrollIntoView({block:"center",behavior:root.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
      });
      chart.append(column);
    });
    var legend=document.getElementById("focus-chart-legend");
    if(legend) {
      legend.replaceChildren();
      weekly.subjects.slice().sort(function(a,b){return b.durationMs-a.durationMs;}).forEach(function(sub){
        var chip=document.createElement("span");chip.className="focus-legend-chip";
        var dot=document.createElement("i");dot.style.background=subjectColor(sub.subject);
        var name=document.createElement("span");name.textContent=sub.subject;
        var val=document.createElement("strong");val.textContent=timeLabel(sub.durationMs);
        chip.append(dot,name,val);legend.append(chip);
      });
    }
    var ns="http://www.w3.org/2000/svg";
    function svgNode(tag, attrs, text) {
      var el=document.createElementNS(ns,tag);
      Object.keys(attrs).forEach(function(key){el.setAttribute(key,attrs[key]);});
      if(text!==undefined)el.textContent=text;
      return el;
    }
    var svg=svgNode("svg",{viewBox:"0 0 820 260",role:"img","aria-labelledby":"focus-line-title focus-line-description"});
    var defs=svgNode("defs",{});
    var grad=svgNode("linearGradient",{id:"sb-forest-area-grad",x1:"0",y1:"0",x2:"0",y2:"1"});
    grad.append(
      svgNode("stop",{offset:"0%","stop-color":"#38b896","stop-opacity":"0.34"}),
      svgNode("stop",{offset:"100%","stop-color":"#38b896","stop-opacity":"0.01"})
    );
    defs.append(grad);
    svg.append(defs);
    svg.append(svgNode("title",{id:"focus-line-title"},"שעות הלימוד לאורך השבוע"),svgNode("desc",{id:"focus-line-description"},days.map(function(day){return day.date.toLocaleDateString("he-IL")+": "+day.count.toFixed(1)+" שעות";}).join(", ")));
    var ceiling=Math.max(2,Math.ceil(max*2)/2), points=days.map(function(day,i){return {x:750-i*112,y:194-day.count/ceiling*150,day:day};});
    [0,ceiling/2,ceiling].forEach(function(value){
      var y=194-value/ceiling*150;
      var tickLabel=Number(value.toFixed(1)).toString();
      svg.append(svgNode("line",{x1:58,x2:770,y1:y,y2:y,class:"line-grid"}),svgNode("text",{x:32,y:y+5,"text-anchor":"middle"},tickLabel));
    });
    var areaPoints=points.map(function(p){return p.x+","+p.y;}).join(" ")+" "+points[points.length-1].x+",194 "+points[0].x+",194";
    svg.append(svgNode("polygon",{points:areaPoints,fill:"url(#sb-forest-area-grad)",class:"session-area"}));
    svg.append(svgNode("polyline",{points:points.map(function(p){return p.x+","+p.y;}).join(" "),class:"session-line"}));
    points.forEach(function(p){
      var dot=svgNode("circle",{cx:p.x,cy:p.y,r:5.5,class:"session-point"});
      dot.append(svgNode("title",{},p.day.date.toLocaleDateString("he-IL")+": "+p.day.count.toFixed(1)+" שעות"));
      svg.append(dot,svgNode("text",{x:p.x,y:p.y-14,"text-anchor":"middle",class:"session-value-label"},p.day.count.toFixed(1)),svgNode("text",{x:p.x,y:226,"text-anchor":"middle"},p.day.date.toLocaleDateString("he-IL",{weekday:"short"})),svgNode("text",{x:p.x,y:249,"text-anchor":"middle",class:"session-date-label"},p.day.date.toLocaleDateString("he-IL",{day:"numeric",month:"numeric"})));
    });
    document.getElementById("focus-line-chart").replaceChildren(svg);
    document.getElementById("focus-week-title").textContent=days[0].date.toLocaleDateString("he-IL")+" – "+days[6].date.toLocaleDateString("he-IL");
    document.getElementById("focus-week-total").textContent=sessions.filter(function(session){var key=dateKey(new Date(session.completedAt));return weekly.days.some(function(day){return day.date===key;});}).length+" סשנים בשבוע הזה";
    document.getElementById("focus-month-total").textContent=sessions.filter(function(s){return dateKey(new Date(s.completedAt)).slice(0,7)===monthInput.value;}).length+" סשנים בחודש הזה";
  }
  function openStandalone() {
    if (!document.getElementById("standalone-focus").children.length) timer.mount(document.getElementById("standalone-focus"), STANDALONE_ID);
    root.StudyBrainWorkspace.show("pomodoro");
    document.getElementById("pomodoro-title").focus();
    renderStats();
  }

  function renderStudyHours(sessions, day, weekStart) {
    var stats = root.StudyBrainStudyStats;
    var daily = stats.summarize(sessions, day, 1);
    var weekly = stats.summarize(sessions, weekStart, 7);
    renderRows("study-day-subjects", daily);
    renderRows("study-week-subjects", weekly);
    document.getElementById("study-day-total").textContent = timeLabel(daily.totalMs);
    document.getElementById("study-week-total").textContent = timeLabel(weekly.totalMs);
  }

  function timeLabel(ms) {
    var minutes = Math.round(ms / 60000);
    return Math.floor(minutes / 60) + " ש׳ " + minutes % 60 + " דק׳";
  }

  function renderRows(id, data) {
      var list = document.getElementById(id);
      if (!list) return;
      list.replaceChildren();
      if (!data.subjects.length) {
        var empty = document.createElement("li");
        empty.className = "study-hours-empty";
        empty.textContent = "אין עדיין סשנים שהושלמו בתקופה הזאת.";
        list.append(empty);
        return;
      }
      var max = Math.max.apply(null, data.subjects.map(function(row){return row.durationMs;}));
      data.subjects.slice().sort(function(a,b){return b.durationMs-a.durationMs;}).forEach(function(row) {
        var item = document.createElement("li");
        item.style.setProperty("--subject-color", subjectColor(row.subject));
        var label = document.createElement("span"); label.textContent = row.subject;
        var value = document.createElement("strong"); value.textContent = timeLabel(row.durationMs);
        var bar = document.createElement("span"); bar.className = "study-hours-bar"; bar.setAttribute("aria-hidden","true");
        bar.style.setProperty("--study-share", row.durationMs / max * 100 + "%");
        item.append(label, value, bar); list.append(item);
      });
    }

  function renderHomeHours(sessions, today) {
    var stats = root.StudyBrainStudyStats;
    var start = new Date(today + "T12:00:00");
    start.setDate(start.getDate() - start.getDay());
    var daily = stats.summarize(sessions, today, 1);
    var data = homeHoursScope === "day" ? daily : stats.summarize(sessions, dateKey(start), 7);
    var total = document.getElementById("home-hours-total");
    var hero = document.getElementById("home-study-hours");
    if (total) total.textContent = timeLabel(data.totalMs);
    if (hero) hero.textContent = timeLabel(daily.totalMs) + " היום";
    renderRows("home-hours-subjects", data);
  }

  function renderFocusLog(sessions,today) {
    var list=document.getElementById("focus-session-log");
    if(!list) return;
    list.replaceChildren();
    var completed=sessions.slice()
      .sort(function(a,b){return b.completedAt-a.completedAt;}).slice(0,12);
    if(!completed.length) {
      var empty=document.createElement("li");empty.className="card-sub focus-log-empty";empty.textContent="סשני מיקוד שהושלמו יופיעו כאן.";
      list.append(empty);
      return;
    }
    completed.forEach(function(session){
      var item=document.createElement("li");
      var subjectName=normalizeSubject(session.subject)||"ללא שיוך";
      item.style.setProperty("--subject-color", subjectColor(subjectName));
      var d=new Date(session.completedAt);
      var isToday=dateKey(d)===today;
      var timeStr=d.toLocaleTimeString("he-IL",{hour:"2-digit",minute:"2-digit"});
      var time=document.createElement("time");time.dateTime=d.toISOString();
      time.textContent=(isToday ? "היום" : d.toLocaleDateString("he-IL",{day:"numeric",month:"numeric"})) + " · " + timeStr;
      var subject=document.createElement("strong");subject.textContent=subjectName;
      var duration=document.createElement("span");duration.textContent=timeLabel(session.duration);
      item.append(time,subject,duration);list.append(item);
    });
  }

  function renderSubjectChoices() {
    var courseValues=Array.from(document.querySelectorAll("#course-suggestions option")).map(function(option){return option.value;});
    var courses=collectSubjectChoices(courseValues);
    mounts.forEach(function(mount){
      var choices=mount.el.querySelector(".focus-subject-choices");
      if(!choices) return;
      choices.replaceChildren();
      var subjectInput=mount.el.querySelector(".focus-subject");
      subjectInput.hidden=courses.length>0 && document.activeElement!==subjectInput && (!subjectInput.value || courses.includes(subjectInput.value));
      courses.forEach(function(course){
        var button=document.createElement("button");
        button.type="button";button.className="focus-subject-option";
        button.textContent=course;button.dataset.subject=course;
        button.style.setProperty("--subject-color",subjectColor(course));
        button.addEventListener("click",function(){
          var input=mount.el.querySelector(".focus-subject");
          input.value=course;
          input.hidden=true;
          input.dispatchEvent(new Event("input"));
          render();
        });
        choices.append(button);
      });
      if(courses.length){
        var custom=document.createElement("button");
        custom.type="button";custom.className="focus-subject-option focus-subject-custom";custom.textContent="מקצוע אחר";
        custom.addEventListener("click",function(){subjectInput.hidden=false;subjectInput.focus();});
        choices.append(custom);
      }
    });
  }

  var timer = root.StudyBrainTimer = {
    setClockOffset: function(offsetMs){
      if (typeof offsetMs !== "number" || !Number.isFinite(offsetMs) || Math.abs(offsetMs) > MAX_CLOCK_SKEW) return;
      // Before the timers move, so another tab never reads them against the old clock.
      try { root.localStorage.setItem(OFFSET_KEY, String(offsetMs)); } catch (_) { /* Measured again on the next load. */ }
      var moved = moveClock(offsetMs);
      render();
      if (moved) notifyUrgent();
    },
    flush: function(){
      var completed = clock.flush();
      if (completed) render();
      return completed;
    },
    reload: function(){
      clock=createClock(storage, syncedNow, clockOptions);statsSignature="";
      adoptSavedOffset();
      var finalized = clock.flush();
      mounts.forEach(function(mounted){
        var durationInput=mounted.el.querySelector(".focus-minutes");
        if(durationInput && document.activeElement!==durationInput) durationInput.value=clock.duration(mounted.id)/60000;
        var subjectInput=mounted.el.querySelector(".focus-subject");
        if(subjectInput) {
          var state=clock.get(mounted.id), dur=clock.duration(mounted.id), persisted=clock.subject(mounted.id);
          var locked=state.running || (state.remaining>0 && state.remaining<dur && !!persisted);
          if(locked || (!subjectInput.value && document.activeElement!==subjectInput)) subjectInput.value=persisted;
        }
      });
      renderSubjectChoices();
      render();
      return finalized;
    },
    now: syncedNow,
    standaloneId: STANDALONE_ID,
    openStandalone: openStandalone,
    runningId: function(){return clock.runningId();},
    // Tasks with a used timer must not be removed when the shared list changes.
    usedIds: function(ids){return ids.filter(function(id){return clock.used(id);});},
    remainingLabel: function () {
      var id = clock.runningId();
      return id ? format(clock.get(id).remaining) : "";
    },
    pause: function(id) { var ok=clock.pause(id); render(); if (ok) notifyUrgent(); return ok; },
    mount: function (el, id) {
      var previousMount = mounts.find(function(mount){return mount.id === id && document.contains(mount.el);});
      var draftSubject = previousMount && previousMount.el.querySelector(".focus-subject");
      var selectedSubject = draftSubject ? draftSubject.value : clock.subject(id);
      mounts = mounts.filter(function(mount){return mount.el !== el && document.contains(mount.el);});
      mounts.push({el: el, id: id, duration: clock.duration(id)});
      el.innerHTML = '<label class="timer-duration">משך הסשן בדקות <input class="form-input focus-minutes" type="number" required min="1" max="180" step="1" value="' + clock.duration(id)/60000 + '"></label>' + (id === STANDALONE_ID ? "" : '<div class="task-timer-heading">זמן מיקוד למטלה</div>') +
        '<div class="hourglass-stage" aria-hidden="true"><div class="hourglass"><div class="hourglass-turn"><i class="glass-cap"></i><div class="glass-bulbs"><i class="glass-top"></i><i class="glass-bottom"></i><i class="sand-stream"></i></div><i class="glass-cap"></i></div></div></div><div class="task-timer-time" role="timer" aria-live="off" dir="ltr">50:00</div><p class="task-timer-status" aria-live="polite"></p><div class="task-timer-controls"><button type="button" class="btn btn-primary task-timer-toggle">התחל · 50 דקות</button><button type="button" class="btn btn-ghost task-timer-finish" hidden>סיום ושמירה</button><button type="button" class="btn btn-ghost task-timer-reset">איפוס</button></div><p class="task-timer-storage" role="status"></p>';
      if (id === STANDALONE_ID) {
        var subjectLabel = document.createElement("label");
        subjectLabel.className = "focus-subject-label";
        subjectLabel.textContent = "באיזה מקצוע לומדים?";
        var subjectInput = document.createElement("input");
        subjectInput.className = "form-input focus-subject";
        subjectInput.setAttribute("list", "course-suggestions");
        subjectInput.maxLength = 200;
        subjectInput.required = true;
        subjectInput.placeholder = "בחירת מקצוע או הקלדת שם";
        subjectInput.value = selectedSubject;
        subjectInput.addEventListener("input", function(){
          subjectInput.setCustomValidity("");
          mounts.forEach(function(mount){
            var other=mount.el.querySelector(".focus-subject");
            if(mount.id===id && other && other!==subjectInput) {other.value=subjectInput.value;other.hidden=subjectInput.hidden;}
          });
        });
        subjectLabel.append(subjectInput);
        el.prepend(subjectLabel);
        var choices=document.createElement("div");
        choices.className="focus-subject-choices";
        choices.setAttribute("role","group");
        choices.setAttribute("aria-label","בחירה מהירה של מקצוע");
        subjectLabel.after(choices);
        var presets=document.createElement("div");
        presets.className="focus-presets";
        presets.setAttribute("role","group");
        presets.setAttribute("aria-label","משך הסשן");
        [25,50].forEach(function(minutes){
          var button=document.createElement("button");
          button.type="button";button.className="focus-preset";
          button.dataset.minutes=minutes;button.textContent=minutes+" ד׳";
          button.addEventListener("click",function(){update(clock.setDuration(id,minutes));});
          presets.append(button);
        });
        el.prepend(presets);
        el.querySelector(".hourglass-stage").remove();
        var time = el.querySelector(".task-timer-time");
        var row = document.createElement("div"); row.className = "focus-time-row";
        time.before(row); row.append(time);
        var settings = document.createElement("details"); settings.className = "focus-settings";
        var summary = document.createElement("summary"); summary.textContent = "⋯"; summary.setAttribute("aria-label", "הגדרות משך הסשן");
        var popover = document.createElement("div"); popover.className = "focus-settings-panel";
        popover.append(el.querySelector(".timer-duration"));
        var apply = document.createElement("button"); apply.type = "button"; apply.className = "btn btn-primary btn-sm focus-settings-apply"; apply.textContent = "שמירה";
        var note = document.createElement("p"); note.textContent = "1–180 דקות. לשינוי בזמן סשן, יש להשהות אותו קודם.";
        popover.append(note, apply); settings.append(summary, popover); row.append(settings);
        var label = document.createElement("div"); label.className = "focus-label"; label.textContent = "מיקוד"; row.after(label);
        function commitSettings() {
          var input = el.querySelector(".focus-minutes");
          if (clock.get(id).running) return;
          if (!input.checkValidity()) {input.reportValidity();return;}
          var ok = Number(input.value)*60000 === clock.duration(id) || clock.setDuration(id, Number(input.value));
          update(ok); if(ok) { settings.open = false; summary.focus(); }
        }
        apply.addEventListener("click", commitSettings);
        el.querySelector(".focus-minutes").addEventListener("keydown", function (event) {
          if (event.key === "Enter") { event.preventDefault(); commitSettings(); }
        });
        settings.addEventListener("keydown",function(event){if(event.key === "Escape"){event.stopPropagation();settings.open = false;summary.focus();}});
        document.addEventListener("click", function onOutside(event) {
          if (!document.contains(settings)) { document.removeEventListener("click", onOutside); return; }
          if (settings.open && !settings.contains(event.target)) settings.open = false;
        });
        if(el.id==="standalone-focus") {
          var visual=document.createElement("div");visual.className="focus-sculpture";
          var heart=document.createElement("img");heart.src="assets/heart.png";heart.alt="";heart.width=1103;heart.height=1426;
          var activeSubject=document.createElement("span");activeSubject.className="focus-active-subject";
          row.append(activeSubject);
          visual.append(heart,row);
          var controls=document.createElement("div");controls.className="focus-editorial";
          var heading=document.getElementById("pomodoro-title");
          heading.replaceChildren(document.createTextNode("שומרים על קצב."),document.createElement("br"),document.createTextNode("מקצוע אחד בכל פעם."));
          var kicker=document.createElement("p");kicker.className="sb-hero-kicker";kicker.textContent="סטודיו פומודורו · ללא הסחות";
          var durationTools=document.createElement("div");durationTools.className="focus-duration-tools";durationTools.append(presets,settings);
          controls.append(kicker,heading,subjectLabel,choices,durationTools,
            el.querySelector(".task-timer-status"),el.querySelector(".task-timer-controls"),el.querySelector(".task-timer-storage"));
          label.remove();
          el.append(visual,controls);
        }
      }
      function update(ok) {
        el.querySelector(".task-timer-storage").textContent = ok ? "" : "לא ניתן לשמור את הטיימר בדפדפן. רענון עלול לאבד את ההתקדמות.";
        render();
        if (ok) notifyUrgent();
      }
      el.querySelector(".focus-minutes").addEventListener("change",function(event){
        if (!event.target.checkValidity()) {event.target.reportValidity();event.target.value=clock.duration(id)/60000;return;}
        update(clock.setDuration(id,Number(event.target.value)));
      });
      var turn = el.querySelector(".hourglass-turn");
      if (turn) turn.addEventListener("animationend", function () { turn.classList.remove("turning"); });
      el.querySelector(".task-timer-toggle").addEventListener("click", function () {
        adoptSavedOffset();
        var input = el.querySelector(".focus-minutes");
        if (!input.checkValidity()) {input.reportValidity();return;}
        if (!clock.get(id).running && Number(input.value)*60000 !== clock.duration(id)) clock.setDuration(id,Number(input.value));
        if (clock.get(id).running) {
          update(clock.pause(id));
          return;
        }
        var selectedSubject;
        var subjectInput = el.querySelector(".focus-subject");
        if (subjectInput) {
          selectedSubject = normalizeSubject(subjectInput.value);
          if (!selectedSubject) {
            subjectInput.hidden=false;
            subjectInput.setCustomValidity("בחר מקצוע לפני תחילת הסשן.");
            subjectInput.reportValidity();
            return;
          }
        } else {
          var task = root.StudyBrainTasks.list().find(function(task){return task.id === id;});
          selectedSubject = task && task.subject !== "General" ? task.subject : "כללי";
        }
        if (turn && !root.matchMedia("(prefers-reduced-motion: reduce)").matches) turn.classList.add("turning");
        update(clock.start(id, selectedSubject));
      });
      el.querySelector(".task-timer-finish").addEventListener("click", function () {
        update(clock.finish(id));
        el.querySelector(".task-timer-toggle").focus();
      });
      el.querySelector(".task-timer-reset").addEventListener("click", function () { update(clock.reset(id)); });
      renderSubjectChoices();
      render();
    }
  };
  document.getElementById("open-pomodoro").addEventListener("click", openStandalone);
  document.addEventListener("DOMContentLoaded",function(){
    ["home-focus","standalone-focus"].forEach(function(id){
      var el=document.getElementById(id);
      if(el) timer.mount(el,STANDALONE_ID);
    });
    document.querySelectorAll("[data-home-hours]").forEach(function(button){
      button.addEventListener("click",function(){
        homeHoursScope=button.dataset.homeHours;
        document.querySelectorAll("[data-home-hours]").forEach(function(item){item.setAttribute("aria-pressed",String(item===button));});
        renderStats();
      });
    });
    var courses=document.getElementById("course-suggestions");
    if(courses) new MutationObserver(function(){renderSubjectChoices();render();}).observe(courses,{childList:true});
  });
  ["focus-week","focus-month","study-day"].forEach(function(id){
    document.getElementById(id).addEventListener("change",function(event){
      manualDates[id]=Boolean(event.target.value);
      renderStats();
    });
  });
  root.addEventListener("storage",function(event){
    if(event.key==="studybrain-focus-v1") timer.reload();
    if(event.key===OFFSET_KEY && adoptSavedOffset()) notifyUrgent();
  });
  setInterval(render, 250);
  document.addEventListener("visibilitychange", render);
})(typeof window !== "undefined" ? window : this);
