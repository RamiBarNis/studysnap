// Must match MAX_CLOCK_SKEW in js/pomodoro.js: timers further off than this are rejected there.
const MAX_OFFSET = 10 * 60 * 1000;
// Milliseconds to add to this device's clock to get server time, or null if unknown.
// Age is deliberately ignored: Vercel sends the current time in Date even for a cached
// page, so adding Age moved the clock forward by the whole time since the last deploy.
export function measureClockOffset(headers, start, end) {
  if (end < start || end - start > 5000) return null;
  const serverMs = Date.parse(headers.get('date') || '');
  if (!Number.isFinite(serverMs)) return null;
  const offset = Math.round(serverMs - (start + (end - start) / 2));
  return Math.abs(offset) <= MAX_OFFSET ? offset : null;
}
