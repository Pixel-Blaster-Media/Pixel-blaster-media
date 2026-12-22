import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToPipeableStream, renderToStaticMarkup } from 'react-dom/server';
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
import { loadSource, resultQuery } from './helpers/source-module.mjs';

const require = createRequire(import.meta.url);
require('tsx/cjs');
const pure = name => name === 'booking/availability' ? loadSource('lib/booking/availability.ts', {
  './notice-settings': { requiresCustomerBookingNotice() { throw Error('No settings I/O'); } },
  './notice-policy': loadSource('lib/booking/notice-policy.ts'),
  '@/lib/integrations/google-calendar/client': { getGoogleCalendarClients() { throw Error('No provider I/O'); } },
  '@/lib/organizations/default': {}, '@/lib/supabase/server': { getServiceSupabase() { throw Error('No database I/O'); } },
  './services': require('../lib/booking/services.ts'), '@/lib/booking/timezone': require('../lib/booking/timezone.ts'),
}) : require('../lib/' + name + '.ts');
const Link = ({ children, href }) => React.createElement('a', {href}, children);
const Empty = () => null;
const booking = {
  id: 'sample', lifecycle_version: 7, status: 'confirmed', scheduled_at: '2026-10-07T13:00:00Z',
  scheduled_ends_at: null, services: ['real_estate_photos'], add_ons: [], square_footage: 2000,
  properties: { id: 'sample-property', street_address: '18 Sample Lane', city: 'Hamilton', province: 'ON', postal_code: 'A1A 1A1' },
  profiles: { id: 'sample-realtor', full_name: 'Sample Realtor', email: 'sample@example.com', delivery_cc_emails: [] },
};
const dates = loadSource('lib/booking/calendar-week-range.ts');
test('calendar date windows stay seven local dates through both Toronto DST changes', () => {
  for (const start of ['2026-03-08', '2026-11-01']) {
    const days = Array.from({ length: 7 }, (_, i) => dates.shiftCalendarDate(start, i));
    assert.equal(new Set(days).size, 7);
    assert.ok(days.every(day => dates.calendarWeekStart(day) === start));
    assert.equal(dates.calendarWeekStart(dates.shiftCalendarDate(start, 7)), dates.shiftCalendarDate(start, 7));
  }
  for (const bad of ['2026-02-30', '2026-13-01', '01-01-2026', '2026-1-01', '', '2026-01-01T00:00']) assert.equal(dates.isCalendarDate(bad), false);
  assert.equal(dates.isCalendarDate('2028-02-29'), true);
});

function endpoint({ denied = false, failure = false, throws = false } = {}) {
  const calls = [];
  return { calls, ...loadSource('app/api/admin/calendar/week/route.ts', {
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, ...options }) } },
    '@/lib/auth/require-admin': { requireAdmin: async () => { calls.push('auth'); if (denied) throw Error('denied'); } },
    '@/lib/booking/calendar-week-range': dates,
    '@/app/admin/calendar/calendar-data': { loadCalendarWeek: async params => { calls.push(params); if (throws) throw Error('private diagnostic'); return { weekStart: params.week, days: [], items: [], databaseLoadFailed: failure }; } },
  }) };
}
test('calendar API authenticates first, validates one window and never publicly caches notes', async () => {
  const h = endpoint();
  const bad = await h.GET({ nextUrl: new URL('https://fixture/api?week=2026-02-30') });
  assert.equal(bad.status, 400); assert.deepEqual(h.calls, ['auth']);
  const result = await h.GET({ nextUrl: new URL('https://fixture/api?week=2026-10-04&q=' + 'a'.repeat(500)) });
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
  assert.equal(h.calls[2].q.length, 300); assert.equal(h.calls[2].week, '2026-10-04');
  const blocked = endpoint({ denied: true });
  await assert.rejects(() => blocked.GET({ nextUrl: new URL('https://fixture/api?week=2026-10-04') }), /denied/);
  assert.deepEqual(blocked.calls, ['auth']);
  for (const config of [{ failure: true }, { throws: true }]) {
    const result = await endpoint(config).GET({ nextUrl: new URL('https://fixture/api?week=2026-10-04') });
    assert.equal(result.status, 503); assert.doesNotMatch(JSON.stringify(result), /private diagnostic/);
  }
});

function weather(credential, fetch) {
  return loadSource('app/admin/today/weather.ts', {
    '@/lib/booking/availability': pure('booking/availability'),
    '@/lib/integrations/credentials': { getCredential: credential },
  }, { fetch, AbortController, setTimeout, clearTimeout }).loadShootWeather;
}
test('weather has an overall deadline even if credential lookup never settles', async () => {
  // Compile the TypeScript fixture before measuring the runtime deadline.
  let lookups = 0, requests = 0;
  const load = weather(() => { lookups++; return new Promise(() => {}); }, () => {
    requests++;
    throw Error('must not fetch');
  });
  const start = performance.now();
  const result = await load(booking, 'tenant', 25);
  assert.equal(result, null); assert.ok(performance.now() - start < 500);
  assert.equal(lookups, 1);
  assert.equal(requests, 0);
});
test('weather aborts stalled providers and returns a stable unavailable state', async () => {
  let signal;
  const result = await weather(async () => 'fixture-key', async (_url, options) => { signal = options.signal; return new Promise(() => {}); })(booking, 'tenant', 25);
  assert.equal(result, null); assert.equal(signal.aborted, true);
  assert.equal(await weather(async () => { throw Error('provider error'); }, () => {})(booking, 'tenant', 25), null);
});
test('weather preserves forecast timezone, cache policy and local-hour selection', async () => {
  const requests = [];
  const load = weather(async () => null, async (url, options) => {
    requests.push({ url: new URL(url), options });
    return { ok: true, json: async () => requests.length === 1 ? { results: [{ latitude: 43.2, longitude: -79.8, name: 'Hamilton', country_code: 'CA', admin1: 'ON' }] } : {
      hourly: { time: ['2026-10-07T08:00', '2026-10-07T09:00'], temperature_2m: [1, 18], cloud_cover: [50, 20], precipitation_probability: [90, 10], weather_code: [1, 2], wind_speed_10m: [1, 9] },
    } };
  });
  const result = await load(booking, 'tenant');
  assert.equal(result.temperatureC, 18); assert.equal(result.windKph, 9);
  assert.equal(requests[1].url.searchParams.get('timezone'), 'America/Toronto');
  assert.equal(requests[0].options.next.revalidate, 86400); assert.equal(requests[1].options.next.revalidate, 900);
});

function detailHarness({ denied = false, missing = false } = {}) {
  const calls = [];
  const db = { from(table) { calls.push(table); return resultQuery({ data: table === 'bookings' ? (missing ? null : booking) : table === 'deliverables' ? [] : null }); } };
  const dependencies = {
    './RealtorAccess': { default: Empty },
    './VendorInvites': { default: Empty },
    '@/lib/booking/vendor-invite-server': {
      loadVendorContacts: async org => { calls.push('contacts'); assert.equal(org, 'tenant'); return []; },
      getVendorInvitePanelData: async (org, schedule) => {
        calls.push(org === 'tenant' && schedule === booking ? 'invites-for-current-shoot' : 'wrong-shoot');
        return [];
      },
    },
    './LifecycleNotices': { default: Empty, loadLifecycleNotices: async id => {
      assert.equal(id, booking.id); calls.push('notices'); return { data: [], error: null };
    } },
    'react/jsx-runtime': jsx, 'next/link': { default: Link }, 'next/navigation': { notFound() { throw Error('not_found'); } },
    '@/lib/auth/require-admin': { requireAdmin: async () => { calls.push('auth'); if (denied) throw Error('denied'); return { organizationId: 'tenant', userId: 'actor' }; } },
    '@/lib/supabase/server': { getServerSupabase: async () => db, getServiceSupabase: () => { calls.push('service'); return db; } },
    '@/lib/booking/internal-shoot-notes-server': { loadBookingInternalNote: async args => { calls.push('private-notes'); assert.equal(args.organizationId, 'tenant'); return { notes: null, revision: 0 }; } },
    '@/lib/booking/catalog': { getFullCatalog: async () => { calls.push('catalog'); return { bundles: [], aLaCarte: [], addons: [] }; } },
    '@/lib/integrations/iguide/portal-client': { hasPortalCredentials: async () => { calls.push('portal'); return true; } },
    '@/lib/integrations/fotello/access': pure('integrations/fotello/access'),
    '@/lib/booking/listing-edits': { readListingEdits: async () => [], canAddPhotos: () => false },
    '@/lib/media/finals/production-config': pure('media/finals/production-config'),
    '@/lib/booking/video-stream': { hostingAvailable: () => false },
    '@/lib/booking/videos': pure('booking/videos'),
    '@/lib/floor-plans/access': { enabled: () => false },
    '@/lib/integrations/lightroom/oauth': { config: () => null, allowed: () => false },
    '@/lib/integrations/provider-enablement': { isPhotoEditingProviderEnabled: async provider => { calls.push(provider); return true; } },
    '@/lib/integrations/autoenhance/workflow': { listBookingAutoenhanceBatches: async () => { calls.push('batches'); return []; } },
  };
  for (const name of ['booking/booking-status', 'booking/listing-media', 'booking/delivery-links', 'booking/media-images', 'realtors/memory', 'booking/services', 'integrations/iguide/photo-downloads']) dependencies['@/lib/' + name] = pure(name);
  for (const name of ['DeliveryDesk', 'BookingActions', 'BookingWorkspaceTabs', 'AutoenhanceSection', 'EditBookingForm', 'IGuideSection', 'InvoiceSection', 'ListingWebsiteSection', 'MediaWorkflow', 'RescheduleBookingForm', 'VideoLinksSection']) dependencies['./' + name] = { default: Empty, DeliveryEmailPanel: Empty, ManualLinksPanel: Empty };
  dependencies['../CancelBookingButton'] = dependencies['../../internal-shoot-notes/InternalShootNotesEditor'] = { default: Empty };
  return { calls, run: tab => loadSource('app/admin/bookings/[id]/page.tsx', dependencies).default({ params: Promise.resolve({ id: 'sample' }), searchParams: Promise.resolve({ tab }) }) };
}
for (const [tab, expected] of [
  ['details', ['catalog', 'private-notes']], ['billing', ['catalog', 'private-notes']],
  ['media', ['iguide_jobs', 'autohdr', 'autoenhance', 'batches']],
  ['photos', ['iguide_jobs', 'autohdr', 'autoenhance', 'batches']],
  ['tours', ['iguide_jobs', 'portal']], ['virtual-tours', ['iguide_jobs', 'portal']],
  ['videos', []], ['plans', ['iguide_jobs']], ['floor-plans', ['iguide_jobs']],
  ['info', ['catalog', 'private-notes']],
  ['website', ['listing_websites']], ['delivery', []],
]) test(`booking ${tab} loads only its required optional data`, async () => {
  const h = detailHarness(); await h.run(tab);
  assert.equal(h.calls[0], 'auth');
  assert.deepEqual(h.calls.slice(1).sort(), ['bookings', 'deliverables', 'contacts', 'invites-for-current-shoot', 'notices', ...expected].sort());
});
test('booking tab optimization preserves auth and missing-booking boundary', async () => {
  const h = detailHarness({ denied: true }); await assert.rejects(() => h.run('details'), /denied/); assert.deepEqual(h.calls, ['auth']);
  const missing = detailHarness({ missing: true }); await assert.rejects(() => missing.run('delivery'), /not_found/);
  assert.deepEqual(missing.calls, ['auth', 'bookings', 'deliverables']);
});

test('Today streams useful booking content while weather remains unresolved', async () => {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const dependencies = {
    react: React, 'react/jsx-runtime': jsx, 'next/link': { default: Link },
    '@/lib/auth/require-admin': { requireAdmin: async () => ({ organizationId: 'tenant', userId: 'actor' }) },
    '@/lib/supabase/server': { getServerSupabase: async () => ({ from: table => resultQuery({ data: table === 'bookings' ? [
      {...booking,id:'finished',status:'shot',scheduled_at:'2026-03-08T12:00:00Z'},
      {...booking,id:'current',scheduled_at:'2026-03-08T15:30:00Z',scheduled_ends_at:'2026-03-08T16:30:00Z', client_notes:'Include balcony'},
      {...booking,id:'later',scheduled_at:'2026-03-08T18:00:00Z'},
    ] : [] }) }) },
    '@/lib/booking/internal-shoot-notes-server': { loadBookingInternalNotes: async () => new Map() },
    'lucide-react': require('lucide-react'),
    './actions': { loadTodayCommandPreferences: async () => ({showBookingNotes:true,showShootBrief:true,showRouteWarnings:true}) }, './weather': { loadShootWeather: () => waiting },
    '../AdminPageHeading': { default: ({ title }) => React.createElement('h1', null, title) },
    '../internal-shoot-notes/InternalShootNotesEditor': { default: Empty }, '../delivery/DeliverySummary': {default: Empty}, './DailyAIBriefPanel': { default: Empty }, './OfflineTodaySnapshot': { default: Empty },
  };
  for (const name of ['booking/booking-status', 'booking/availability', 'booking/services', 'realtors/memory']) dependencies['@/lib/' + name] = pure(name);
  const tree = await loadSource('app/admin/today/page.tsx', dependencies, { Date: StudioDate }).default();
  let html = '', ready;
  const shell = new Promise(resolve => { ready = resolve; });
  const stream = new PassThrough(); stream.on('data', chunk => { html += chunk; ready(); });
  const ended = new Promise(resolve => stream.on('end', resolve));
  const rendered = renderToPipeableStream(tree, { onShellReady() { rendered.pipe(stream); } });
  await shell;
  assert.match(html, /18 Sample Lane/); assert.match(html, /Loading forecast/); assert.doesNotMatch(html, /18°/);
  assert.equal((html.match(/<details open=/g) ?? []).length, 1);
  assert.match(html, /data-focus="true"><details open=""[\s\S]*?Now[\s\S]*?current\?tab=tours#iguide/);
  assert.equal(html.match(/Include balcony/g).length, 1);
  assert.equal(html.match(/90 min until the next shoot/g).length, 1);
  assert.doesNotMatch(html, /Delivery checklist|Your day, at a glance/);
  release({ temperatureC: 18, weatherCode: 2, windKph: 9, cloudCover: 20, precipitationProbability: 10 });
  await ended; assert.match(html, /18°/);
});

const fixedNow = '2026-03-08T16:00:00.000Z'; // Spring DST change in Toronto.
class StudioDate extends Date {
  constructor(...args) { super(...(args.length ? args : [fixedNow])); }
  static now() { return Date.parse(fixedNow); }
}

function listHarness(rows, { denied = false } = {}) {
  const calls = [];
  const deps = {
    'react/jsx-runtime': jsx, 'next/link': { default: Link }, 'lucide-react': require('lucide-react'),
    '../AdminPageHeading': { default: Empty }, './CancelBookingButton': { default: Empty },
    '@/lib/auth/require-admin': { requireAdmin: async () => {
      calls.push(['auth']); if (denied) throw Error('denied');
      return { organizationId: 'sample-org' };
    } },
    '@/lib/supabase/server': { getServerSupabase: async () => ({
      from: table => { calls.push(['from', table]); return resultQuery({ data: rows, count: 2 }, calls); },
      rpc: (fn, args) => { calls.push(['rpc', fn, args]); return { data: rows }; },
    }) },
  };
  for (const name of ['booking-status','availability','services','admin-search-cursor']) {
    deps['@/lib/booking/' + name] = pure('booking/' + name);
  }
  const page = loadSource('app/admin/bookings/page.tsx', deps, { Date: StudioDate }).default;
  return { calls, render: async (params={}) => renderToStaticMarkup(await page({searchParams: Promise.resolve(params)})) };
}

for (const view of ['recent', 'agenda']) test(`${view} uses a scoped schedule and stable pages across identical timestamps`, async () => {
  const rows = Array.from({length:51}, (_, i) => ({
    ...booking, id: '12345678-1111-4444-aaaa-' + String(i).padStart(12, '0'),
    scheduled_at: '2026-03-08T11:30:00.123456-04:00', created_at:'2026-03-06T12:00:00Z',
    status:'delivered', unit_number:'14B',
  }));
  const ascending = view === 'agenda';
  const h = listHarness(rows);
  const html = await h.render(ascending ? { view } : {});
  assert.deepEqual(h.calls[0], ['auth']);
  assert.equal(h.calls.filter(([op,key,val]) => op === 'eq' && key === 'organization_id' && val === 'sample-org').length, 2);
  assert.ok(h.calls.some(([op,key,val])=>op==='neq' && key==='status' && val==='cancelled'));
  assert.ok(h.calls.some(([op,key,val])=>op==='is' && key==='scheduled_at' && val===null));
  assert.ok(h.calls.some(([op,n])=>op==='limit' && n===51));
  assert.deepEqual(h.calls.filter(c=>c[0]==='order').map(c=>[c[1],c[2].ascending]), [['scheduled_at',ascending],['id',ascending]]);
  assert.deepEqual(h.calls.find(c=>c[0] === (ascending ? 'gte' : 'lte')), [ascending ? 'gte':'lte','scheduled_at',ascending ? '2026-03-08T05:00:00.000Z' : fixedNow]);
  assert.equal(html.match(/studio-booking-row/g).length, 50);
  assert.equal(html.match(/<h2>Today · Sunday, Mar 8<\/h2>/g).length, 1);
  assert.match(html,/2 to schedule/); assert.match(html,/Unit 14B/); assert.match(html,/Delivered/);
  const after = new URL(html.match(/href="([^"]*after=[^"]*)"/)[1].replaceAll('&amp;', '&'), 'https://test.invalid').searchParams.get('after');
  assert.equal(JSON.parse(after).id,rows[49].id);
  const next = listHarness([]);
  await next.render({after,view});
  const op = ascending ? 'gt':'lt';
  assert.equal(next.calls.find(c=>c[0]==='or')[1],`scheduled_at.${op}.${rows[49].scheduled_at},and(scheduled_at.eq.${rows[49].scheduled_at},id.${op}.${rows[49].id})`);
  const invalid = listHarness([]);
  await invalid.render({view,after:after.replace('123456-', '123456,and()-')});
  assert.equal(invalid.calls.some(c=>c[0]==='or'),false);
});

test('agenda groups by Toronto midnight and search and status links keep the archive RPC', async () => {
  const h = listHarness([
    {...booking, scheduled_at:'2026-03-09T03:59:00Z'},
    {...booking, id:'second', scheduled_at:'2026-03-09T04:00:00Z'},
  ]);
  const html = await h.render({view:'agenda'});
  assert.match(html,/Today · Sunday, Mar 8.*Tomorrow · Monday, Mar 9/s);
  for (const filter of [undefined, 'active', 'requested', 'cancelled']) {
    const archive = listHarness([{...booking, scheduled_at:null, status:'requested'}]);
    const result = await archive.render({filter, q:'  a+b@example.com  '});
    assert.match(result,/Needs scheduling/);
    const [op,name,args] = archive.calls[1];
    assert.equal(op,'rpc'); assert.equal(name,'admin_booking_search');
    assert.equal(args.p_organization_id,'sample-org');
    assert.equal(args.p_filter,filter ?? 'all');
    assert.equal(args.p_query,'a+b@example.com');
  }
  const denied = listHarness([], {denied:true});
  await assert.rejects(denied.render(), /denied/);
  assert.deepEqual(denied.calls,[['auth']]);
});
