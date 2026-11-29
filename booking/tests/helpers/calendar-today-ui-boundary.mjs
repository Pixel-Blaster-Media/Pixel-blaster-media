import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Reverse only the Today/date navigation and visible-date UI, preserving the previous snapshots.
// Actual scrolling and Toronto date behavior are exercised in the browser suite.
const delta = JSON.parse(readFileSync(new URL('./calendar-today-ui-delta.json', import.meta.url), 'utf8'));
export const calendarTodayUiPaths = Object.keys(delta);
const vendorDelta = JSON.parse(readFileSync(new URL('./booking-vendor-ui-delta.json', import.meta.url), 'utf8'));
const vendorOnlyDelta = JSON.parse(readFileSync(new URL('./booking-vendor-only-ui-delta.json', import.meta.url), 'utf8'));
const addressDelta = JSON.parse(readFileSync(new URL('./calendar-address-ui-delta.json', import.meta.url), 'utf8'));
export function beforeCalendarTodayUi(path, source) {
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
