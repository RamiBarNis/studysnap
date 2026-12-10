const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {summarize} = require("../js/study-stats.js");

const MAX_MS = 180 * 60 * 1000;

function at(year, month, day, hour, minute) {
  return new Date(year, month - 1, day, hour === undefined ? 12 : hour, minute || 0, 0, 0).getTime();
}

function key(date) {
  return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}

function session(id, completedAt, duration, subject) {
  var record = {id: id, completedAt: completedAt, duration: duration};
  if (subject !== undefined) record.subject = subject;
  return record;
}

test("a day and a week use the local calendar and ignore sessions outside it", function () {
  var sessions = [
    session("early", at(2026, 3, 2, 0, 30), 25 * 60000, "  חשבון "),
    session("late", at(2026, 3, 2, 23, 30), 50 * 60000, "חשבון"),
    session("physics", at(2026, 3, 2, 18), 10 * 60000, "פיזיקה"),
    session("saturday", at(2026, 3, 8, 18), 30 * 60000, "פיזיקה"),
    session("before", at(2026, 3, 1, 23, 30), 10 * 60000, "פיזיקה"),
    session("after", at(2026, 3, 9, 0, 30), 10 * 60000, "פיזיקה")
  ];
  var week = summarize(sessions, "2026-03-02");
  assert.equal(week.days.length, 7);
  assert.equal(week.days[0].date, "2026-03-02");
  assert.equal(week.days[6].date, "2026-03-08");
  assert.equal(week.days[0].totalMs, 85 * 60000);
  assert.deepEqual(week.days[0].subjects, [
    {subject: "חשבון", durationMs: 75 * 60000},
    {subject: "פיזיקה", durationMs: 10 * 60000}
  ]);
  assert.equal(week.days[1].totalMs, 0);
  assert.deepEqual(week.days[1].subjects, []);
  assert.equal(week.days[6].totalMs, 30 * 60000);
  assert.deepEqual(week.subjects, [
    {subject: "חשבון", durationMs: 75 * 60000},
    {subject: "פיזיקה", durationMs: 40 * 60000}
  ]);
  assert.equal(week.totalMs, 115 * 60000);
  assert.equal(week.days.reduce(function (sum, day) { return sum + day.totalMs; }, 0), week.totalMs);

  var day = summarize(sessions, "2026-03-02", 1);
  assert.equal(day.days.length, 1);
  assert.equal(day.totalMs, 85 * 60000);
  assert.deepEqual(day.subjects.map(function (row) { return row.subject; }), ["חשבון", "פיזיקה"]);
});

test("an id is counted once, and the first valid record wins", function () {
  var sessions = [
    session("broken", at(2026, 3, 2, 9), -1, "פסול"),
    session("broken", at(2026, 3, 2, 10), 60000, "מתמטיקה"),
    session("broken", at(2026, 3, 2, 11), 120000, "פיזיקה"),
    session("outside", at(2026, 3, 1, 10), 60000, "חוץ"),
    session("outside", at(2026, 3, 2, 12), 90000, "בפנים")
  ];
  var result = summarize(sessions, "2026-03-02", 1);
  assert.equal(result.totalMs, 60000);
  assert.deepEqual(result.subjects, [{subject: "מתמטיקה", durationMs: 60000}]);
  assert.equal(result.days[0].subjects.length, 1);
});

test("legacy sessions without a subject are grouped as unassigned", function () {
  var sessions = [
    session("missing", at(2026, 3, 2, 10), 60000),
    session("empty", at(2026, 3, 2, 11), 30000, ""),
    session("blank", at(2026, 3, 2, 12), 30000, "   "),
    session("null", at(2026, 3, 2, 13), 30000, null),
    session("named", at(2026, 3, 3, 10), 60000, "  אלגברה  ")
  ];
  var result = summarize(sessions, "2026-03-02", 7);
  assert.deepEqual(result.days[0].subjects, [{subject: "ללא שיוך", durationMs: 150000}]);
  assert.deepEqual(result.days[1].subjects, [{subject: "אלגברה", durationMs: 60000}]);
  assert.equal(result.totalMs, 210000);
});

test("invalid input does not throw, and dangerous keys stay data", function () {
  assert.deepEqual(summarize(null, "nope"), {days: [], subjects: [], totalMs: 0});
  assert.deepEqual(summarize([], "2026-02-31"), {days: [], subjects: [], totalMs: 0});
  assert.deepEqual(summarize([], "2026-02-29"), {days: [], subjects: [], totalMs: 0});
  assert.deepEqual(summarize([], "2026-3-02"), {days: [], subjects: [], totalMs: 0});
  assert.equal(summarize([], "2028-02-29", 1).days[0].date, "2028-02-29");
  assert.equal(summarize([], "2026-03-02").days.length, 7);
  assert.equal(summarize([], "2026-03-02", 0).days.length, 7);
  assert.equal(summarize([], "2026-03-02", 1.5).days.length, 7);
  assert.equal(summarize([], "2026-03-02", NaN).days.length, 7);
  assert.equal(summarize([], "2026-01-01", 1000000).days.length, 366);
  assert.doesNotThrow(function () {
    summarize();
    summarize(undefined, undefined, undefined);
    summarize([null, 1, "x", {id: 5, completedAt: "yesterday", duration: Infinity}], "2026-13-40", {});
  });

  var ts = at(2026, 3, 2, 12);
  var counted = summarize([
    session("max", ts, MAX_MS, "א"),
    session("over", ts, MAX_MS + 1, "ב"),
    session("zero", ts, 0, "ג"),
    session("negative", ts, -5, "ד"),
    session("infinity", ts, Infinity, "ה"),
    session("nan", ts, NaN, "ו"),
    session("text", ts, "60000", "ז"),
    session("bad-time", NaN, 1000, "ח"),
    session("", ts, 1000, "ט")
  ], "2026-03-02", 1);
  assert.deepEqual(counted.subjects, [{subject: "א", durationMs: MAX_MS}]);

  var longName = "א".repeat(205);
  var trimmed = summarize([session("long", ts, 1000, "  " + longName)], "2026-03-02", 1);
  assert.equal(trimmed.subjects[0].subject, "א".repeat(200));

  var inherited = Object.create({id: "inherited", completedAt: ts, duration: 5000, subject: "רעיל"});
  var parsed = JSON.parse('[{"id":"json","completedAt":' + ts + ',"duration":1500,"subject":"__proto__"}]');
  var safe = summarize([
    inherited,
    parsed[0],
    session("constructor", ts, 1000, "constructor"),
    session("prototype", ts, 1000, "prototype")
  ], "2026-03-02", 1);
  assert.equal(safe.totalMs, 3500);
  assert.deepEqual(safe.subjects.map(function (row) { return row.subject; }), ["__proto__", "constructor", "prototype"]);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.prototype.durationMs, undefined);
  assert.equal(({ }).subject, undefined);
  assert.equal(summarize({length: 1, 0: session("arraylike", ts, 1000, "לא")}, "2026-03-02", 1).totalMs, 0);
});

test("a range crosses a month by local dates, including a DST shift when the zone has one", function () {
  var result = summarize([
    session("late", at(2026, 1, 31, 23, 30), 60000, "לינארית"),
    session("early", at(2026, 2, 1, 0, 30), 120000, "לינארית")
  ], "2026-01-30", 4);
  assert.deepEqual(result.days.map(function (day) { return day.date; }), ["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02"]);
  assert.equal(result.days[0].totalMs, 0);
  assert.equal(result.days[1].totalMs, 60000);
  assert.equal(result.days[2].totalMs, 120000);
  assert.equal(result.days[3].totalMs, 0);
  assert.equal(result.subjects[0].durationMs, 180000);

  var march = new Date(2026, 2, 1);
  var span = summarize([], key(march), 40);
  for (var i = 0; i < 40; i++) assert.equal(span.days[i].date, key(new Date(2026, 2, 1 + i)));

  var shift = null;
  for (var month = 0; month < 12 && !shift; month++) {
    var last = new Date(2026, month + 1, 0).getDate();
    for (var day = 1; day <= last; day++) {
      var midnight = new Date(2026, month, day);
      var next = new Date(2026, month, day + 1);
      var length = next.getTime() - midnight.getTime();
      if (length !== 86400000) { shift = {midnight: midnight, next: next, length: length}; break; }
    }
  }
  if (!shift) return;
  var start = key(shift.midnight);
  var moved = shift.length < 86400000 ? shift.next.getTime() + 30 * 60000 : shift.midnight.getTime() + 86400000 + 30 * 60000;
  var placed = summarize([session("dst", moved, 60000, "פיזיקה")], start, 2);
  assert.deepEqual(placed.days.map(function (day) { return day.date; }), [start, key(shift.next)]);
  assert.equal(placed.days[shift.length < 86400000 ? 1 : 0].totalMs, 60000);
  assert.equal(placed.days[shift.length < 86400000 ? 0 : 1].totalMs, 0);
});

test("the module is CommonJS and window.StudyBrainStudyStats", function () {
  var sandbox = {window: {}, module: {exports: {}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js/study-stats.js"), "utf8"), sandbox);
  assert.equal(typeof sandbox.window.StudyBrainStudyStats.summarize, "function");
  assert.equal(sandbox.module.exports.summarize, sandbox.window.StudyBrainStudyStats.summarize);
  assert.equal(typeof summarize, "function");
});
