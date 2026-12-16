import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSource } from './helpers/source-module.mjs';

function fixture() {
  const audit = { reads: 0, tokens: [], refreshes: 0 };
  const row = (org, id, primary) => ({
    id, calendar_id: id, organization_id: org,
    write_bookings: primary, show_on_admin_calendar: !primary, block_availability: true,
    access_token: 'fixture-' + id, refresh_token: 'fixture-refresh-' + id,
    access_token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
  });
  const rows = [row('studio', 'main', true), row('studio', 'secondary', false), row('other', 'other-main', true)];
  const db = {
    from(table) {
      assert.equal(table, 'google_calendar_connection');
      const filters = [];
      function read() {
        audit.reads++;
        return rows.filter(row => filters.every(([k, value]) => row[k] === value));
      }
      return {
        select() { return this; },
        order() { return this; },
        limit() { return this; },
        eq(k, value) { filters.push([k, value]); return this; },
        async returns() { return { data: read(), error: null }; },
        async maybeSingle() { return { data: read()[0] ?? null, error: null }; },
      };
    },
  };
  const env = { GOOGLE_CLIENT_ID: 'fixture', GOOGLE_CLIENT_SECRET: 'fixture' };
  const calendar = loadSource('lib/integrations/google-calendar/client.ts', {
    '@/lib/organizations/default': { DEFAULT_ORGANIZATION_ID: 'other' },
    '@/lib/supabase/server': { getServiceSupabase: () => db },
    './oauth': { async refreshAccessToken() { audit.refreshes++; throw new Error('unexpected refresh'); } },
    './event-mutation-core': {},
  }, {
    process: { env },
    async fetch(_url, options) {
      audit.tokens.push(options.headers.Authorization);
      return Response.json({ items: [] });
    },
  });
  return { calendar, rows, audit, env };
}

test('admin sidebar and visible calendars share one read, even with a hidden primary', async () => {
  const { calendar, rows, audit } = fixture();
  const feed = await calendar.loadAdminCalendarConnections('studio');
  assert.deepEqual(Array.from(feed.sources, source => source.id), ['main', 'secondary']);
  assert.doesNotMatch(JSON.stringify(feed.sources), /fixture-|access_token|refresh_token/);
  const clients = await feed.visibleClients();
  assert.deepEqual(Array.from(clients, client => client.calendarId), ['secondary']);
  await clients[0].getEvents(new Date(0), new Date(1));
  assert.deepEqual(audit, { reads: 1, tokens: ['Bearer fixture-main'], refreshes: 0 });

  rows[1].show_on_admin_calendar = false;
  rows[0].access_token_expires_at = null;
  const next = await calendar.loadAdminCalendarConnections('studio');
  assert.equal((await next.visibleClients()).length, 0);
  assert.equal(audit.reads, 2);
  assert.equal(audit.refreshes, 0);
  const other = await calendar.loadAdminCalendarConnections('other');
  assert.deepEqual(Array.from(other.sources, source => source.id), ['other-main']);
});

test('availability reuses an included primary and only looks it up separately when necessary', async () => {
  const { calendar, rows, audit } = fixture();
  const load = () => calendar.getGoogleCalendarClients({ organizationId: 'studio', blockAvailability: true });
  const both = await load();
  assert.equal(both.length, 2);
  assert.equal(audit.reads, 1);
  rows[0].block_availability = false;
  const secondary = await load();
  assert.equal(audit.reads, 3);
  assert.equal(secondary.length, 1);
  assert.equal(secondary[0].calendarId, 'secondary');
  await secondary[0].getEvents(new Date(0), new Date(1));
  assert.deepEqual(audit.tokens, ['Bearer fixture-main']);
  rows[1].block_availability = false;
  assert.equal((await load()).length, 0);
  assert.equal(audit.reads, 4);
});

test('visible sources and blocking calendars surface missing provider configuration', async () => {
  const { calendar, env } = fixture();
  delete env.GOOGLE_CLIENT_ID;
  const feed = await calendar.loadAdminCalendarConnections('studio');
  assert.equal(feed.sources.length, 2);
  await assert.rejects(feed.visibleClients(), /configuration is unavailable/);
  await assert.rejects(calendar.getGoogleCalendarClients({
    organizationId: 'studio', blockAvailability: true,
  }), /configuration is unavailable/);
});
