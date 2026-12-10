/* Completed focus time, grouped by the local calendar day of completedAt. */
(function (root) {
  "use strict";
  var MAX_MS = 180 * 60 * 1000;
  var MAX_DAYS = 366;
  var UNASSIGNED = "ללא שיוך";

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  function dateKey(date) {
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

  function parseStart(value) {
    if (typeof value !== "string") return null;
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;
    var year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    var date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
  }

  function dayCountOf(value) {
    if (value === undefined) return 7;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return 7;
    return Math.min(value, MAX_DAYS);
  }

  function own(record, key) {
    return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
  }

  function subjectOf(record) {
    var value = own(record, "subject");
    if (typeof value !== "string") return UNASSIGNED;
    var subject = value.trim().slice(0, 200);
    return subject || UNASSIGNED;
  }

  function add(map, order, subject, duration) {
    if (!map.has(subject)) {
      map.set(subject, 0);
      order.push(subject);
    }
    map.set(subject, map.get(subject) + duration);
  }

  function rows(map, order) {
    var list = [];
    for (var i = 0; i < order.length; i++) list.push({subject: order[i], durationMs: map.get(order[i])});
    return list;
  }

  function summarize(sessions, startDate, dayCount) {
    var start = parseStart(startDate);
    if (!start) return {days: [], subjects: [], totalMs: 0};
    var count = dayCountOf(dayCount);
    var days = [];
    var byDate = new Map();
    // Civil dates via the local Date constructor. Adding 86400000 skips or repeats a day when DST shifts.
    for (var i = 0; i < count; i++) {
      var date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      var key = dateKey(date);
      var bucket = {date: key, totalMs: 0, map: new Map(), order: []};
      days.push(bucket);
      byDate.set(key, bucket);
    }
    var seen = new Set();
    var totals = new Map();
    var totalOrder = [];
    var totalMs = 0;
    var list = Array.isArray(sessions) ? sessions : [];
    for (var s = 0; s < list.length; s++) {
      var record = list[s];
      if (!record || typeof record !== "object") continue;
      var id = own(record, "id");
      if (typeof id !== "string" || !id || seen.has(id)) continue;
      var completedAt = own(record, "completedAt");
      if (typeof completedAt !== "number" || !Number.isFinite(completedAt)) continue;
      var when = new Date(completedAt);
      if (Number.isNaN(when.getTime())) continue;
      var duration = own(record, "duration");
      if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0 || duration > MAX_MS) continue;
      seen.add(id);
      var bucket = byDate.get(dateKey(when));
      if (!bucket) continue;
      var subject = subjectOf(record);
      bucket.totalMs += duration;
      totalMs += duration;
      add(bucket.map, bucket.order, subject, duration);
      add(totals, totalOrder, subject, duration);
    }
    return {
      days: days.map(function (bucket) {
        return {date: bucket.date, totalMs: bucket.totalMs, subjects: rows(bucket.map, bucket.order)};
      }),
      subjects: rows(totals, totalOrder),
      totalMs: totalMs
    };
  }

  var api = {summarize: summarize};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.StudyBrainStudyStats = api;
})(typeof window !== "undefined" ? window : this);
