// Raise this whenever a merge rule changes. Clients refuse versions they do not know, so a
// device still running the old rules stops saving instead of undoing the new ones forever.
export const PAYLOAD_VERSION = 4;
// Three-way merge: unrelated edits commute; a deliberate local edit wins a
// same-field conflict. The caller keeps a recovery snapshot before applying it.
export function same(a, b) {
  if(a === b) return true;
  if(!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if(Array.isArray(a) !== Array.isArray(b)) return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length && keys.every(key=>Object.hasOwn(b,key) && same(a[key],b[key]));
}
export function mergeValue(base, local, remote) {
  if (same(local, base)) return remote;
  if (same(remote, base) || same(local, remote)) return local;
  if (local && remote && typeof local === 'object' && typeof remote === 'object' &&
      !Array.isArray(local) && !Array.isArray(remote)) {
    const result = {};
    for (const key of new Set([...Object.keys(base || {}), ...Object.keys(local), ...Object.keys(remote)])) {
      const value = mergeValue(base?.[key], local[key], remote[key]);
      if (value !== undefined) Object.defineProperty(result, key, {value, enumerable:true, writable:true, configurable:true});
    }
    return result;
  }
  return local;
}
function rows(base = [], local = [], remote = [], key = row => row.id) {
  const map = list => Object.fromEntries((Array.isArray(list) ? list : []).map(row => [key(row), row]));
  return Object.values(mergeValue(map(base), map(local), map(remote)));
}
// Checklists merge per exercise. Order follows whichever side reordered or added items.
function mergeTask(base, local, remote) {
  const lists = [local?.subtasks, remote?.subtasks];
  if (!lists.every(list => Array.isArray(list) && list.every(item => item && typeof item.id === 'string'))) {
    return mergeValue(base, local, remote);
  }
  const strip = task => { if (!task) return task; const {subtasks, ...rest} = task; return rest; };
  const baseList = Array.isArray(base?.subtasks) ? base.subtasks.filter(item => item && item.id) : [];
  const merged = new Map(rows(baseList, local.subtasks, remote.subtasks).map(item => [item.id, item]));
  const ids = list => list.map(item => item.id);
  const first = same(ids(local.subtasks), ids(baseList)) ? remote.subtasks : local.subtasks;
  const order = new Set([...ids(first), ...ids(local.subtasks), ...ids(remote.subtasks)]);
  return {...mergeValue(strip(base), strip(local), strip(remote)),
    subtasks: [...order].filter(id => merged.has(id)).map(id => merged.get(id))};
}
function mergeTasks(base = [], local = [], remote = []) {
  const map = list => new Map((Array.isArray(list) ? list : []).map(task => [task.id, task]));
  const b = map(base), l = map(local), r = map(remote);
  return rows(base, local, remote).map(task => l.has(task.id) && r.has(task.id)
    ? mergeTask(b.get(task.id), l.get(task.id), r.get(task.id)) : task);
}
function mergePrefs(base, local, remote) {
  const merged = mergeValue(base || {}, local || {}, remote || {}) || {};
  const joined = [local?.joined, remote?.joined].filter(Boolean).sort()[0];
  return joined ? {...merged, joined} : merged;
}
const MAX_SESSION_MS = 180 * 60 * 1000;
const MAX_CLOCK_SKEW = 10 * 60 * 1000;
function normalizeSession(session) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) return null;
  if (typeof session.id !== 'string' || !session.id) return null;
  if (typeof session.completedAt !== 'number' || !Number.isFinite(session.completedAt)) return null;
  if (typeof session.duration !== 'number' || !Number.isFinite(session.duration) ||
      session.duration <= 0 || session.duration > MAX_SESSION_MS) return null;
  const out = { id: session.id, completedAt: session.completedAt, duration: session.duration };
  if (typeof session.subject === 'string') out.subject = session.subject.trim().slice(0, 200);
  return out;
}
// A finished session cannot end in the future. Such a date comes from the old clock bug.
function mergeSessions(local = [], remote = [], now = Infinity) {
  const byId = new Map();
  for (const list of [remote, local]) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const session = normalizeSession(raw);
      if (!session) continue;
      if (session.completedAt > now + MAX_CLOCK_SKEW) session.completedAt = now;
      const existing = byId.get(session.id);
      if (!existing) {
        byId.set(session.id, session);
      } else {
        // The earlier end wins on every device: a session finished early beats the same one
        // left to run out, and a corrected date beats one stamped late by the old clock bug.
        const [winner, other] = existing.completedAt < session.completedAt ? [existing, session] : [session, existing];
        const subject = winner.subject || other.subject || '';
        const merged = { ...other, ...winner };
        if (subject || Object.hasOwn(existing, 'subject') || Object.hasOwn(session, 'subject')) {
          merged.subject = subject;
        }
        byId.set(session.id, merged);
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) =>
    (a.completedAt - b.completedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}
function plainFocus(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  for (const key of Object.keys(value)) {
    if (key === '__sessions') continue;
    Object.defineProperty(out, key, { value: value[key], enumerable: true, writable: true, configurable: true });
  }
  return out;
}
function hasFocusRecords(focus) {
  return Object.keys(focus).some(key => key !== '__control' && key !== '__sessions');
}
export function mergeWorkspace(base, local, remote, now = Date.now(), clockConfirmed = false) {
  const b = base || {}, r = remote || {};
  const bf = plainFocus(b.focus), lf = plainFocus(local.focus), rf = plainFocus(r.focus);
  const localControl = Number(lf.__control) || 0;
  const remoteControl = Number(rf.__control) || 0;
  // Timer controls are one atomic value; do not splice endAt and remaining
  // from different devices. Session IDs are stable across device completion.
  // An earlier clock bug stamped controls days ahead. If both sides changed and only
  // one stamp is possible, that one is the newer action.
  const localAhead = localControl > now + MAX_CLOCK_SKEW, remoteAhead = remoteControl > now + MAX_CLOCK_SKEW;
  const onlyOneAhead = localAhead !== remoteAhead && localControl > 0 && remoteControl > 0;
  const rawFocus = onlyOneAhead ? (same(lf, bf) ? rf : same(rf, bf) ? lf : localAhead ? rf : lf) :
    remoteControl > localControl ? rf :
    localControl > remoteControl ? lf :
    same(lf, bf) ? (hasFocusRecords(rf) || remoteControl ? rf : lf) :
    (!hasFocusRecords(lf) && hasFocusRecords(rf)) ? rf : lf;
  const sessions = mergeSessions(local.sessions, r.sessions, clockConfirmed ? now : Infinity);
  const completedIds = new Set(sessions.map(session => session.id));
  const focus = {};
  for (const key of Object.keys(rawFocus)) {
    const val = rawFocus[key];
    if (key !== '__control' && val && typeof val === 'object' && !Array.isArray(val) &&
        val.endAt !== null && Number.isFinite(val.endAt) && completedIds.has(key + ':' + val.endAt)) {
      Object.defineProperty(focus, key, {
        value: { ...val, remaining: 0, endAt: null },
        enumerable: true, writable: true, configurable: true
      });
    } else {
      Object.defineProperty(focus, key, { value: val, enumerable: true, writable: true, configurable: true });
    }
  }
  return {
    version: PAYLOAD_VERSION,
    prefs: mergePrefs(b.prefs, local.prefs, r.prefs),
    tasks: mergeTasks(b.tasks, local.tasks, r.tasks),
    files: rows(b.files, local.files, r.files),
    exams: rows(b.exams, local.exams, r.exams),
    courses: rows(b.courses, local.courses, r.courses, name => name),
    focus,
    sessions
  };
}
