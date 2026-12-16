import { beforeSpeedUi } from './booking-speed-ui-boundary.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// Reverse only the Today/date navigation and visible-date UI, preserving the previous snapshots.
// Actual scrolling and Toronto date behavior are exercised in the browser suite.
const delta = JSON.parse(readFileSync(new URL('./calendar-today-ui-delta.json', import.meta.url), 'utf8'));
export const calendarTodayUiPaths = Object.keys(delta);
const vendorDelta = JSON.parse(readFileSync(new URL('./booking-vendor-ui-delta.json', import.meta.url), 'utf8'));
const vendorOnlyDelta = JSON.parse(readFileSync(new URL('./booking-vendor-only-ui-delta.json', import.meta.url), 'utf8'));
const addressDelta = JSON.parse(readFileSync(new URL('./calendar-address-ui-delta.json', import.meta.url), 'utf8'));
// Check the exact deletions against the original source without keeping
// duplicate copies of obsolete functions in test fixtures.
const cleanup = {
  'app/admin/calendar/calendar-data.tsx': [
    ['formatWeekRange', 'timeToMinutes'],
  ],
  'app/admin/today/page.tsx': [
    ['normalize', 'localDateKey'],
    ['formatCompactDate', 'formatTime'],
  ],
};

function beforeHelperCleanup(path, source) {
  if (!Object.hasOwn(cleanup, path)) return source;
  const base = '0b34d9727a402720d9ccf96c4b1e2f8bd5c36363';
  const prior = execFileSync('git', ['show', base + ':booking/' + path], {
    cwd: new URL('../..', import.meta.url), encoding: 'utf8',
  });
  let expected = prior;
  for (const [first, next] of cleanup[path]) {
    const start = expected.indexOf('function ' + first + '(');
    const end = expected.indexOf('function ' + next + '(', start);
    assert.ok(start >= 0 && end > start);
    expected = expected.slice(0, start) + expected.slice(end);
  }
  if (path === 'app/admin/today/page.tsx') {
    expected = expected.replace('return items.slice(0, 6).length', 'return items.length');
  }
  assert.equal(source, expected, path);
  return prior;
}

export function beforeCalendarTodayUi(path, source) {
  if (path === 'app/admin/calendar/calendar-data.tsx' || path === 'app/admin/bookings/[id]/page.tsx') {
    source = beforeSpeedUi(path, source);
  }
  source = beforeHelperCleanup(path, source);
  for (const [candidate, prior] of addressDelta[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, 'exact quick address editor change: ' + path);
    source = source.replace(candidate, () => prior);
  }
  for (const [candidate, prior] of vendorOnlyDelta[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, 'exact vendor-only UI change: ' + path);
    source = source.replace(candidate, () => prior);
  }
  for (const [candidate, prior] of vendorDelta[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, 'exact vendor invite UI change: ' + path);
    source = source.replace(candidate, () => prior);
  }
  for (const [candidate, prior] of delta[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, 'exact calendar Today hunk: ' + path);
    source = source.replace(candidate, () => prior);
  }
  return source;
}
