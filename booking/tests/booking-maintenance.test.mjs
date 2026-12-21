import { beforeQuickBooks } from "./helpers/quickbooks-boundary.mjs";
import { beforeShootReview } from './helpers/shoot-review-boundary.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { beforeMaintenanceUi, maintenanceChanges } from './helpers/booking-december-ui-boundary.mjs';
import { loadSource } from './helpers/source-module.mjs';

const { latestPortalBooking } = loadSource('lib/booking/latest-portal-booking.ts');
test('card and detail view pick the same shoot regardless of query order', () => {
  const first = { id: '01', scheduled_at: '2026-12-12T12:00Z', created_at: '2026-12-01T12:00Z' };
  const second = { id: '02', scheduled_at: '2026-12-12T07:00-05:00', created_at: '2026-12-01T13:00Z' };
  const unscheduled = { id: '03', scheduled_at: null, created_at: '2026-12-13T12:00Z' };
  assert.equal(latestPortalBooking(null), null);
  assert.equal(latestPortalBooking([]), null);
  assert.equal(latestPortalBooking(Object.freeze([second, first])), second);
  assert.equal(latestPortalBooking([first, second]), second);
  assert.equal(latestPortalBooking([unscheduled, first]), unscheduled);
});

test('maintenance preserves the published UI outside the calendar and portal changes', () => {
  const cwd = new URL('..', import.meta.url);
  const base = '0b34d9727a402720d9ccf96c4b1e2f8bd5c36363';
  const files = [
    'app/book/schedule/CalendarPicker.tsx',
    'app/book/schedule/page.tsx',
    'app/portal/[propertyId]/page.tsx',
    'app/portal/book/RebookForm.tsx',
    'app/portal/book/page.tsx',
    'app/portal/page.tsx',
  ];
  assert.deepEqual(Object.keys(maintenanceChanges).sort(), files.sort());
  for (const file of files) {
    const source = readFileSync(new URL(file, cwd), 'utf8');
    const prior = execFileSync('git', ['show', base + ':booking/' + file], { cwd, encoding: 'utf8' });
    assert.equal(beforeMaintenanceUi(file, beforeShootReview(file, beforeQuickBooks(file, source))), prior, file);
  }
});
