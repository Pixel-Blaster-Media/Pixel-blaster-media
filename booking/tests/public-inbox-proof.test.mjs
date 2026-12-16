import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
const require = createRequire(import.meta.url);
const root = resolve(dirname(new URL(import.meta.url).pathname), '..');
function load(file, mocks) {
  const exports = {};
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  new Function('require', 'exports', source)((name) => {
    if (name in mocks) return mocks[name];
    if (name === 'server-only') return {};
    if (name.startsWith('@/')) return load(resolve(root, name.slice(2) + '.ts'), mocks);
    return require(name);
  }, exports);
  return exports;
}
const org = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';
function fixture() {
  const effects = []; const inbox = []; const challenges = new Map();
  let now = 0;
  let existing = false;
  const profile = { id: 'user-1', email: 'controlled@example.test', organization_id: org, role: 'realtor', archived_at: null };
  const service = {
    auth: { getUser: async () => ({ data: { user: profile }, error: null }) },
    from(table) {
      const query = { select() { return query; }, eq() { return query; }, in() { return query; }, limit() { return query; },
        maybeSingle: async () => ({ data: table === 'profiles' ? profile : null, error: null }),
        update() { effects.push('profile'); return query; }, then(resolve) { resolve({ data: null, error: null }); } };
      return query;
    },
    async rpc(name, args) {
      if (name === 'begin_public_booking_verification') {
        const prior = challenges.get(args.p_email);
        if (prior && prior.expiresAt > now) return { data: false, error: null };
        challenges.set(args.p_email, {...args, expiresAt: now + 600_000}); return { data: true, error: null };
      }
      if (name === 'verify_public_booking_inbox') {
        const row = challenges.get(args.p_email);
        const valid = row && row.expiresAt > now && row.p_request_id === args.p_request_id && row.p_organization_id === args.p_organization_id && row.p_email === args.p_email && row.p_fingerprint === args.p_fingerprint && row.p_code_hash === args.p_code_hash;
        if (valid) effects.push('proof');
        return { data: !!valid, error: null };
      }
      assert.equal(name, 'create_public_booking_with_jobs_v2'); assert.equal(args.p_quote_policy_version, '2026-09-30-v1'); effects.push('booking');
      return { data: { booking_id: 'booking-1', property_id: 'property-1', scheduled_ends_at: '2027-01-10T17:00:00Z' }, error: null };
    },
  };
  const mocks = {
    'next/navigation': { redirect: (url) => { throw new Error('REDIRECT:' + url); } },
    '@/lib/auth/email-lookup': { emailHasAccount: async () => existing },
    '@/lib/auth/provision-realtor': { provisionRealtorAuthUser: async () => { effects.push('identity'); existing = true; return { ok: true, userId: profile.id, provisioningId: 'provision-1' }; } },
    '@/lib/auth/rollback-provisioned-realtor': { rollbackProvisionedRealtor: async () => { effects.push('rollback'); return { status: 'deleted' }; } },
    '@/lib/auth/set-session-cookie': { signInWithPasswordREST: async () => { effects.push('password'); return { ok: true, tokens: { access_token: 'fake', refresh_token: 'fake' } }; }, setSupabaseSessionCookie: async () => { effects.push('cookie'); } },
    '@/lib/booking/notice-settings': { customerBookingNoticeError: async () => null },
    '@/lib/booking/availability': { BUSINESS_TZ: 'America/Toronto', isSlotAvailable: async () => true },
    '@/lib/booking/catalog': { getActiveCatalog: async () => ({ bundles: [{ id: 'catalog-1', slug: 'blue-print', name: 'Blue Print', kind: 'bundle', duration_minutes: 60 }], addons: [], aLaCarte: [] }) },
    // Private cookie storage has separate real-module behavior coverage. Keep
    // inbox proof tests isolated from Next's request-bound cookie adapter.
    '@/lib/booking/wizard-draft': { completePrivateWizardDraft: async () => {}, hasActivePrivateWizardDraft: async () => true },
    '@/lib/email/settings': { getAdminNotificationEmail: async () => null },
    '@/lib/email/resend': { sendEmail: async (message) => { inbox.push(message); return { ok: true, id: 'fake-email' }; } },
    '@/lib/integrations/dispatcher': { dispatchBookingIntegrationJobs: async () => { effects.push('dispatch'); } },
    '@/lib/integrations/dispatcher-core': { buildIntegrationWorkerId: () => 'worker' },
    '@/lib/organizations/public-booking': { resolvePublicBookingOrganization: async () => ({ id: org, slug: 'controlled', name: 'Controlled company' }) },
    '@/lib/supabase/server': { getServiceSupabase: () => service, getServerSupabase: async () => ({ auth: { getUser: async (token) => token ? { data: { user: profile }, error: null } : { data: { user: null }, error: { name: 'AuthSessionMissingError' } } } }) },
  };
  const action = load(resolve(root, 'app/book/actions.ts'), mocks).createPublicBooking;
  const form = new FormData();
  for (const [key, value] of Object.entries({ quote_policy_version: '2026-09-30-v1', public_request_id: requestId, services: 'blue-print', slot: '2027-01-10T16:00:00Z', street_address: '1 Fictional Street', contact_name: 'Controlled Test', contact_email: profile.email, contact_phone: '555-0100', password: 'controlled-password' })) form.set(key, value);
  return { action, form, effects, inbox, mocks, advanceTime(ms) { now += ms; } };
}
test('unused email must prove its inbox before identity, session, or booking effects', async () => {
  const f = fixture();
  const result = await f.action(null, f.form);
  assert.equal(result.ok, false);
  assert.equal(result.verificationRequired, true);
  assert.equal(f.inbox.length, 1);
  assert.deepEqual(f.effects, []);
  assert.doesNotMatch(JSON.stringify(result), /controlled-password|\d{8}/);
});
test('controlled inbox code continues the retained request through booking and portal', async () => {
  const f = fixture();
  await f.action(null, f.form);
  const code = f.inbox[0].text.match(/\b\d{8}\b/)[0];
  f.form.set('verification_code', code);
  const result = await f.action(null, f.form);
  assert.equal(result.ok, true);
  assert.equal(result.redirectTo, '/portal/property-1?booked=1');
  assert.deepEqual(result.receipt, {
    address: '1 Fictional Street',
    when: 'Sunday, January 10, 2027 at 11:00 AM',
    services: ['Blue Print'],
    organizationName: 'Controlled company',
  });
  assert.deepEqual(f.effects, ['proof', 'identity', 'profile', 'password', 'booking', 'cookie', 'dispatch']);
  assert.equal(f.inbox.length, 1);
});
test('framework action metadata does not change the retained booking fingerprint', () => {
  const f=fixture();
  const {publicBookingFingerprint}=load(resolve(root,'lib/auth/public-booking-verification.ts'),f.mocks);
  const before=publicBookingFingerprint(f.form);
  f.form.set('$ACTION_REF_0',''); f.form.set('$ACTION_0:0','rotating action state');
  assert.equal(publicBookingFingerprint(f.form),before);
});
test('verification infrastructure failure returns a safe result with no consequential effects', async()=>{
  const f=fixture();
  const {requirePublicBookingInbox}=load(resolve(root,'lib/auth/public-booking-verification.ts'),{...f.mocks,'@/lib/supabase/server':{getServiceSupabase(){throw new Error('private infrastructure detail');}}});
  const result=await requirePublicBookingInbox({requestId, organizationId:org,email:'controlled@example.test',fingerprint:'a'.repeat(64),code:''});
  assert.equal(result.ok,false); assert.doesNotMatch(JSON.stringify(result),/private infrastructure/);
});
for (const mutation of ['wrong-code','changed-email','changed-notes','rpc-error','skipped-email']) test(`public action fails closed: ${mutation}`,async()=>{
  const f=fixture();
  if(mutation==='skipped-email') f.mocks['@/lib/email/resend'].sendEmail=async()=>({ok:true,skipped:true});
  if(mutation==='rpc-error') f.mocks['@/lib/supabase/server'].getServiceSupabase().rpc=async()=>({data:null,error:{code:'unavailable'}});
  const first=await f.action(null,f.form);
  assert.equal(first.ok,false); assert.deepEqual(f.effects,[]);
  if(mutation==='skipped-email'||mutation==='rpc-error') {assert.ok(first.errors._form);return;}
  f.form.set('verification_code',f.inbox[0].text.match(/\b\d{8}\b/)[0]);
  if(mutation==='wrong-code') f.form.set('verification_code','not-a-code');
  if(mutation==='changed-email') f.form.set('contact_email','other@example.test');
  if(mutation==='changed-notes') f.form.set('notes','changed private instructions');
  const second=await f.action(null,f.form); assert.equal(second.ok,false); assert.deepEqual(f.effects,[]);
});
test('resend with a filled valid code never verifies or books and reports the server cooldown', async () => {
  const f = fixture();
  await f.action(null, f.form);
  f.form.set('verification_code', f.inbox[0].text.match(/\b\d{8}\b/)[0]);
  f.form.set('verification_intent', 'resend');
  const result = await f.action(null, f.form);
  assert.equal(result.ok, false);
  assert.equal(result.verificationStatus, 'cooldown');
  assert.equal(f.inbox.length, 1);
  assert.deepEqual(f.effects, []);
});
test('resend after expiry issues a usable code without binding the resend button to the draft', async () => {
  const f = fixture();
  await f.action(null, f.form);
  f.form.set('verification_code', f.inbox[0].text.match(/\b\d{8}\b/)[0]);
  f.advanceTime(600_000);
  f.form.set('verification_intent', 'resend');
  const resent = await f.action(null, f.form);
  assert.equal(resent.verificationStatus, 'sent');
  assert.equal(f.inbox.length, 2);
  assert.deepEqual(f.effects, []);
  f.form.delete('verification_intent');
  f.form.set('verification_code', f.inbox[1].text.match(/\b\d{8}\b/)[0]);
  const confirmed = await f.action(resent, f.form);
  assert.equal(confirmed.ok, true);
  assert.equal(f.effects[0], 'proof');
});
test('a fresh server-render request ID invalidates a still-live code and cannot bypass inbox cooldown', async () => {
  const f = fixture();
  await f.action(null, f.form);
  f.form.set('public_request_id', '33333333-3333-4333-8333-333333333333');
  f.form.set('verification_code', f.inbox[0].text.match(/\b\d{8}\b/)[0]);
  assert.equal((await f.action(null, f.form)).ok, false);
  f.form.set('verification_intent', 'resend');
  assert.equal((await f.action(null, f.form)).verificationStatus, 'cooldown');
  assert.equal(f.inbox.length, 1);
  assert.deepEqual(f.effects, []);
});
export { fixture, load, root };

for (const [basement, expected] of [['1',75],['0',60],['',60]]) {
  test(`server availability reserves the approved basement time (${basement || 'unset'})`, async () => {
    const f = fixture(); const durations = [];
    f.form.set('include_basement', basement);
    f.mocks['@/lib/booking/availability'].isSlotAvailable = async (_start, duration) => { durations.push(duration); return false; };
    const result = await f.action(null, f.form);
    assert.equal(result.ok, false);
    assert.deepEqual(durations, [expected]);
    assert.deepEqual(f.effects, []);
    assert.equal(f.inbox.length, 0);
  });
}

for (const version of [null, '', 'legacy', '2026-09-30-v0']) test(`stale quote policy fails before identity, email, or booking effects: ${version}`, async () => {
  const f = fixture();
  if (version === null) f.form.delete('quote_policy_version'); else f.form.set('quote_policy_version', version);
  const result = await f.action(null, f.form);
  assert.equal(result.ok, false);
  assert.match(result.errors._form, /Refresh and review your quote/);
  assert.deepEqual(f.effects, []); assert.deepEqual(f.inbox, []);
});


test('expired anonymous draft fails before password sign-in, session, email or booking effects', async () => {
  const f = fixture();
  f.mocks['@/lib/booking/wizard-draft'].hasActivePrivateWizardDraft = async () => false;
  f.mocks['@/lib/auth/email-lookup'].emailHasAccount = async () => true;
  const result = await f.action(null, f.form);
  assert.equal(result.ok, false);
  assert.match(result.errors._form, /private booking draft expired/);
  assert.deepEqual(f.effects, []); assert.deepEqual(f.inbox, []);
});

// Notice checks execute the real booking action with only in-memory dependencies.
for (const [label, error] of [
  ['inside 24 hours', 'Please choose a shoot time at least 24 hours from now. Contact the studio if you need an earlier appointment.'],
  ['settings unavailable', 'Availability is temporarily unavailable. Please try again.'],
]) test(`public booking ${label} stops before inbox proof, auth, booking or provider work`, async () => {
  const f = fixture();
  f.mocks['@/lib/booking/notice-settings'].customerBookingNoticeError = async () => error;
  const result = await f.action(null, f.form);
  assert.equal(result.ok, false);
  assert.equal(result.errors._form, error);
  assert.deepEqual(f.effects, []);
  assert.deepEqual(f.inbox, []);
});

test('database cutoff rejection after preflight returns the 24-hour explanation without dispatch', async () => {
  const f = fixture();
  const service = f.mocks['@/lib/supabase/server'].getServiceSupabase();
  f.mocks['@/lib/supabase/server'].getServerSupabase = async () => service;
  service.rpc = async name => {
    assert.equal(name, 'create_public_booking_with_jobs_v2');
    return { data: null, error: { code: 'PB006' } };
  };
  const result = await f.action(null, f.form);
  assert.equal(result.ok, false);
  assert.match(result.errors._form, /at least 24 hours from now/);
  assert.equal(f.effects.includes('dispatch'), false);
  assert.equal(f.effects.includes('identity'), false);
  assert.deepEqual(f.inbox, []);
});

test('a slot aging out during the availability read gets the notice message', async () => {
  const f = fixture(); let checks = 0;
  f.mocks['@/lib/booking/notice-settings'].customerBookingNoticeError = async () => ++checks === 1 ? null : 'Please choose a shoot time at least 24 hours from now.';
  f.mocks['@/lib/booking/availability'].isSlotAvailable = async () => false;
  const result = await f.action(null, f.form);
  assert.match(result.errors._form, /24 hours/);
  assert.deepEqual(f.effects, []);
  assert.deepEqual(f.inbox, []);
});
test('an unavailable settings/calendar read returns a retryable explanation without side effects', async () => {
  const f = fixture();
  f.mocks['@/lib/booking/availability'].isSlotAvailable = async () => { throw Error('offline'); };
  const result = await f.action(null, f.form);
  assert.match(result.errors._form, /temporarily unavailable/);
  assert.deepEqual(f.effects, []);
  assert.deepEqual(f.inbox, []);
});

test("public submission rejects services already covered by a bundle before customer effects", async () => {
  const f = fixture();
  f.mocks["@/lib/booking/catalog"].getActiveCatalog = async () => ({
    bundles: [{slug: "blue-print", kind: "bundle", is_photo: true}],
    aLaCarte: [{slug: "residential_photography", kind: "a_la_carte", is_photo: true}],
    addons: [],
  });
  f.form.append("services", "residential_photography");
  const result = await f.action(null, f.form);
  assert.equal(result.ok, false);
  assert.match(result.errors._form, /already includes/);
  assert.deepEqual(f.effects, []);
  assert.deepEqual(f.inbox, []);
});

for (const mode of ['verified', 'wrong password', 'different owner', 'lookup unavailable']) {
  test('a second login email in Your details cannot create a duplicate account — ' + mode, async t => {
    const prior = process.env.REALTOR_CONTACT_METHODS;
    process.env.REALTOR_CONTACT_METHODS = '1';
    t.after(() => {
      if (prior === undefined) delete process.env.REALTOR_CONTACT_METHODS;
      else process.env.REALTOR_CONTACT_METHODS = prior;
    });
    const f = fixture();
    f.form.set('contact_email','second@example.test');
    const lookups = [], attempts = [];
    f.mocks['@/lib/realtors/sign-in-methods'] = { resolveLogin: async (...args) => {
      lookups.push(args);
      if (mode === 'lookup unavailable') throw new Error('test outage');
      return { id: mode === 'different owner' ? 'unrelated' : 'user-1', email: 'controlled@example.test' };
    }};
    f.mocks['@/lib/auth/set-session-cookie'].signInWithPasswordREST = async (email, password) => {
      attempts.push([email,password]);
      return mode === 'wrong password' ? {ok:false,status:400,error:'invalid_credentials'} :
        {ok:true,tokens:{access_token:'fake',refresh_token:'fake'}};
    };
    const result = await f.action(null,f.form);
    assert.deepEqual(lookups,[[org,'email','second@example.test']]);
    assert.deepEqual(attempts,mode === 'lookup unavailable' ? [] : [['controlled@example.test','controlled-password']]);
    assert.equal(result.ok,mode === 'verified');
    assert.deepEqual(f.inbox,[]);
    assert.equal(f.effects.includes('identity'),false);
    if (mode !== 'verified') assert.deepEqual(f.effects,[]);
    else assert.ok(f.effects.includes('booking') && f.effects.includes('cookie'));
  });
}
