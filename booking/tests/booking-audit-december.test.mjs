import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadSource } from "./helpers/source-module.mjs";

const rules = loadSource("lib/booking/catalog-rules.ts");
const quote = loadSource("lib/booking/quote.ts");
const source = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");

test("package coverage is order independent and preserves distinct work", () => {
  const pkg = {kind:"bundle", slug:"blue_print", is_photo:true, is_iguide:true, is_aerial:false};
  const extra = slug => ({kind:"a_la_carte", slug});
  const individual = ["iguide_measurements","headshots","residential_photography","aerial_photography","exterior_retakes","video_tour"].map(extra);
  for (const items of [[pkg, ...individual], [...individual, pkg]]) {
    assert.deepEqual(Array.from(rules.distinctServices(items), row => row.slug).sort(),
      ["aerial_photography","blue_print","exterior_retakes","headshots","video_tour"]);
  }
  const larger = {...pkg,slug:"ultimate",is_aerial:true};
  assert.equal(rules.coveredByPackage(extra("aerial_photography"), larger), true);
  assert.equal(rules.distinctServices([pkg,larger]).length, 1);
  const catalog = {bundles:[pkg,larger], aLaCarte: individual, addons:[{kind:"addon",slug:"drone",exclude_has_aerial:true}]};
  assert.equal(rules.needsCartReview(catalog,{services:["ultimate"],addOns:["drone"]}), true);
  assert.equal(rules.needsCartReview(catalog,{services:["blue_print"],addOns:["drone"]}), false);
  assert.equal(rules.needsCartReview(catalog,{services:["blue_print","iguide_measurements"],addOns:[]}), true);
});

test("size bands, one-time video, visit minimum and basement are separate", () => {
  const blue = {price_cents:35000, sqft_pricing_enabled:true, included_sqft:2500, overage_increment_sqft:500, overage_price_cents:4000};
  for (const [size,total] of [[null,35000],[2500,35000],[2501,39000],[3000,39000],[3001,43000]]) {
    assert.equal(quote.getCatalogItemPrice(blue, size).totalPriceCents, total);
  }
  const video = quote.getCatalogItemPrice({...blue,video_overage_threshold_sqft:2500,video_overage_price_cents:5000},3200);
  assert.equal(quote.overageSummary(video), "Measurement +$80.00 · Video +$50.00 once");
  assert.equal(quote.bookingDurationMinutes(45),60);
  assert.equal(quote.bookingDurationMinutes(45,true),75);
  assert.equal(quote.bookingDurationMinutes(45+30,true),90);
});

test("free text stays out of notification content and the team retains a booking link", () => {
  const templates = loadSource("lib/email/templates.ts", {
    "@/lib/booking/availability": { BUSINESS_TZ:"America/Toronto" },
    "@/lib/booking/services": { labelForService: v => v },
  });
  const mail = templates.newBookingStaffEmail({
    realtorName:"Test", realtorEmail:"test@example.invalid", streetAddress:"1 Example", city:"Hamilton",
    scheduledAt:"2027-01-10T16:00:00Z", services:["Photos"], addOns:[], notes:"PRIVATE-ACCESS-SENTINEL",
    bookingLink:"https://studio.invalid/admin/bookings/test",
  });
  assert.doesNotMatch(JSON.stringify(mail), /PRIVATE-ACCESS-SENTINEL/);
  assert.match(JSON.stringify(mail), /admin\/bookings\/test/);
  assert.doesNotMatch(source("lib/integrations/dispatcher.ts"), /payload\.booking\.client_notes/);
});

function availabilityFixture({another=false, block=false, otherEvent=false, near=false, instant}={}) {
  const now = Date.parse(instant ?? (near ? "2026-12-16T01:00:00Z" : "2026-12-14T15:00:00Z"));
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const start = "2026-12-16T14:00:00.000Z", end = "2026-12-16T16:00:00.000Z";
  const existing = {id:"mine", scheduled_at:start, scheduled_ends_at:end, status:"confirmed", services:["bundle"], add_ons:[]};
  const rows = {
    bookings: another ? [existing, {...existing,id:"different"}] : [existing],
    business_hours: Array.from({length:7}, (_,day_of_week) => ({day_of_week,start_time:"09:00:00",end_time:"17:00:00",enabled:true})),
    calendar_blocks: block ? [{starts_at:start, ends_at:end}] : [],
  };
  const db = {from(table) {
    let data = rows[table];
    const query = new Proxy({}, {get(_,key) {
      if (key === "then") return resolve => resolve({data,error:null});
      return (...args) => {
        if (key === "neq") data = data.filter(row => row[args[0]] !== args[1]);
        return query;
      };
    }});
    return query;
  }};
  const event = {id:"mine-google", start:new Date(start), end:new Date(end)};
  const availability = loadSource("lib/booking/availability.ts", {
    "./notice-settings": {requiresCustomerBookingNotice:async()=>true},
    "./notice-policy": {CUSTOMER_BOOKING_NOTICE_MS:86400000},
    "@/lib/organizations/default": {DEFAULT_ORGANIZATION_ID:"org"},
    "@/lib/supabase/server": {getServiceSupabase:()=>db},
    "@/lib/integrations/google-calendar/client": {getGoogleCalendarClients:async()=>[{
      getEvents:async()=>otherEvent ? [event,{...event,id:"other-google"}] : [event],
      getBusy:async()=>[event],
    }]},
    "@/lib/booking/timezone": {BUSINESS_TZ:"America/Toronto"},
    "./services": {totalDurationMinutes:()=>120},
  }, {Date:Clock});
  const display = loadSource("lib/booking/slot-display.ts", {"@/lib/booking/availability":availability}, {Date:Clock});
  return {availability,display};
}

test("reschedule display matches the final check for a 9 to 11 shoot moving to 9:30", async () => {
  const shift = new Date("2026-12-16T14:30:00Z");
  const self = {organizationId:"org",excludeBookingId:"mine",excludeGoogleEventId:"mine-google"};
  const cases = [
    [{},self,true], [{},{organizationId:"org"},false],
    [{another:true},self,false], [{block:true},self,false],
    [{otherEvent:true},self,false], [{near:true},self,false],
  ];
  for (const [scenario,scope,expected] of cases) {
    const {display,availability} = availabilityFixture(scenario);
    const days = await display.loadSlotsForNextDays(120, 28, scope);
    const visible = days.some(day => day.slots.some(slot => slot.start === shift.toISOString()));
    assert.equal(visible,expected,JSON.stringify(scenario));
    assert.equal(await availability.isSlotAvailable(shift,120,scope),expected);
  }
  const {display} = availabilityFixture();
  assert.match(display.formatSlotLabel(shift), /9:30 AM Eastern time/);
  assert.match(display.formatSlotLabel(new Date("2027-06-16T13:30:00Z")), /9:30 AM Eastern time/);
  const manage = source("app/book/manage/[token]/page.tsx");
  assert.match(manage,/excludeBookingId: booking\.id/);
  assert.match(manage,/excludeGoogleEventId: booking\.google_calendar_event_id/);
});

test("hero optimization is limited to the matching public organization and versioned uploads", () => {
  const origin = "https://fixture.example.invalid";
  const hero = loadSource("lib/booking/hero.ts", {}, {process:{env:{NEXT_PUBLIC_SUPABASE_URL:origin}}});
  const id = "00000000-0000-0000-0000-000000000001";
  const file = `booking-hero-1781016105741-${id}.jpg`;
  const url = hero.heroSource(id,file);
  assert.match(hero.heroSrcSet(id,url), /400w.*1440w/);
  assert.equal(hero.heroSrcSet(id,"https://other.invalid/"+file),undefined);
  assert.equal(hero.heroSource(id,"unsupported.svg"),null);
  assert.equal(hero.heroSrcSet(id.replace(/1$/,"2"),url),undefined);
});

test("marketing links use the sole indexable entry page without a redirect", () => {
  const site = source("../index.html");
  assert.equal(site.split('href="https://pixelblastermedia.com/book"').length - 1, 2);
  assert.doesNotMatch(site,/pixelblastermedia\.com\/book\//);
  assert.match(source("../sitemap.xml"), /<loc>https:\/\/pixelblastermedia\.com\/book<\/loc>/);
  assert.match(source("app/book/page.tsx"), /robots: \{ index: true/);
  assert.match(source("app/book/layout.tsx"), /robots: \{ index: false/);
});

test("the 28 dates shown to realtors stay consecutive across both Toronto clock changes", async () => {
  for (const [instant, firstDay, lastDay] of [
    // The next full hour is midnight on the day the clocks turn back.
    ["2026-11-01T03:15:00Z", "2026-11-01", "2026-11-28"],
    // The next full hour is 11 pm on the eve of the spring change.
    ["2026-03-08T03:10:00Z", "2026-03-07", "2026-04-03"],
  ]) {
    const {display} = availabilityFixture({instant});
    const days = await display.loadSlotsForNextDays(60, 28, {organizationId:"org"});
    assert.equal(days.length, 28);
    assert.equal(days[0].dateKey, firstDay);
    assert.equal(days.at(-1).dateKey, lastDay);
    const dates = days.map(day => Date.parse(day.dateKey));
    for (let i = 1; i < dates.length; i++) {
      assert.equal(dates[i] - dates[i-1], 86400000);
    }
  }
});
