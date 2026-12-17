// Run on an isolated database. Uses PGlite only as a test host.
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const { PGlite } = createRequire(import.meta.url)("@electric-sql/pglite");
const db = new PGlite();
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const org = randomUUID(),
  owner = randomUUID(),
  staff = randomUUID(),
  property = randomUUID(),
  booking = randomUUID(),
  job = randomUUID();
try {
  await db.exec(`
 create role anon;create role authenticated;create role service_role bypassrls;
 create table profiles(id uuid,organization_id uuid,archived_at timestamptz,unique(id,organization_id));
 create table organization_members(profile_id uuid,organization_id uuid,role text);
 create table bookings(id uuid primary key,property_id uuid,owner_id uuid,organization_id uuid,
 status text,realtor_media_access text,scheduled_at timestamptz,created_at timestamptz default now(),
 unique(id,property_id,owner_id,organization_id));
 create table booking_notifications(booking_id uuid,kind text);
 alter table bookings add column lifecycle_version bigint default 1,add column suppress_realtor_notifications boolean default false;
 create function bump_test_version() returns trigger language plpgsql as $$ begin new.lifecycle_version:=old.lifecycle_version+1;return new;end $$;
 create trigger bookings_lifecycle_version before update on bookings for each row execute function bump_test_version();
 insert into profiles values ('${staff}','${org}',null),('${owner}','${org}',null);
 insert into organization_members values ('${staff}','${org}','admin');
 insert into bookings values ('${booking}','${property}','${owner}','${org}','editing','download');
 grant all on all tables in schema public to service_role;
 `);
  await db.exec(readFileSync("supabase/migrations/20261217194000_listing_workflow.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/20261217203000_delivery_approval.sql", "utf8"));
  for (const role of ["anon", "authenticated"]) {
    await db.exec("set role " + role);
    for (const t of [
      "listing_activity",
      "listing_preferences",
      "listing_photo_feedback",
      "listing_delivery_checks",
      "listing_delivery_jobs",
    ]) {
      await assert.rejects(q("select * from " + t), /permission denied/);
      await assert.rejects(q("delete from " + t), /permission denied/);
    }
    await assert.rejects(q("select * from listing_watch_batch()"), /permission denied/);
    await assert.rejects(q("select release_listing_downloads(null,null,null,null)"), /permission denied/);
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  assert.deepEqual(await q("select * from listing_watch_batch()"), [
    { booking_id: booking, organization_id: org, admin_id: staff },
  ]);
  assert.equal((await q("select * from listing_watch_batch()")).length, 0);
  const insert = (who = owner) =>
    q(
      "insert into listing_delivery_jobs(booking_id,property_id,owner_id,organization_id,id,approved_by,state,due_at,fingerprint,extras,booking_version) values($1,$2,$3,$4,$5,$6,'scheduled',now()-interval '2 minutes',repeat('a',64),array['test@example.invalid'],1)",
      [booking, property, who, org, job, staff],
    );
  await assert.rejects(insert(randomUUID()), /unavailable/);
  await insert();
  await assert.rejects(insert(), /duplicate/);
  const changes = (state, next) =>
    q("update listing_delivery_jobs set state=$1 where id=$2 and state=$3 returning id", [next, job, state]);
  assert.equal((await changes("scheduled", "sending")).length, 1);
  assert.equal((await changes("scheduled", "sending")).length, 0);
  await assert.rejects(changes("sending", "scheduled"), /invalid/);
  await changes("sending", "check");
  await assert.rejects(
    q("update listing_delivery_jobs set id=gen_random_uuid(),state='sending'"),
    /progress/,
  );
  await changes("check", "cancelled");
  assert.deepEqual((await q("select extras from listing_delivery_jobs"))[0].extras, []);
  await db.exec("update bookings set realtor_media_access='view'");
  await assert.rejects(
    q("update listing_delivery_jobs set id=gen_random_uuid(),state='sending'"),
    /unavailable/,
  );
  await db.exec(
    "update bookings set realtor_media_access='download';update listing_delivery_jobs set id=gen_random_uuid(),state='sending',booking_version=3;update listing_delivery_jobs set state='sent';",
  );
  assert.equal((await q("select * from listing_activity")).length, 6);
  const held = async (version, delay) =>
    q(
      "update listing_delivery_jobs set id=$1,state='scheduled',release_downloads=true,photos_confirmed=true,due_at=now()+$2::interval,booking_version=$3 returning id,booking_version",
      [randomUUID(), delay, version],
    );
  const access = async () => (await q("select realtor_media_access from bookings"))[0].realtor_media_access;
  await assert.rejects(held(2, "3 minutes"), /unavailable/);
  assert.equal(await access(), "download");
  const [scheduled] = await held(3, "3 minutes");
  assert.equal(Number(scheduled.booking_version), 4);
  assert.equal(await access(), "view");
  await assert.rejects(q("update bookings set realtor_media_access='download'"), /cancel the scheduled/);
  await assert.rejects(q("update listing_delivery_jobs set state='sending'"), /invalid/);
  await db.exec("update listing_delivery_jobs set state='cancelled'");
  assert.equal(await access(), "view");
  const [current] = await held(4, "300 ms");
  const unlock = async (v = 4, company = org) =>
    (await q("select release_listing_downloads($1,$2,$3,repeat('a',64)) as ok", [current.id, company, v]))[0]
      .ok;
  assert.equal(await unlock(), false);
  await new Promise((resolve) => setTimeout(resolve, 340));
  await db.exec("update listing_delivery_jobs set state='sending'");
  assert.equal(await unlock(4, randomUUID()), false);
  assert.equal(await unlock(5), false);
  await db.exec("update profiles set archived_at=now()");
  assert.equal(await unlock(), false);
  await db.exec("update profiles set archived_at=null");
  assert.equal(await unlock(), true);
  assert.equal(await unlock(), false);
  assert.equal(await access(), "download");
  const note = (who) =>
    q(
      "insert into listing_photo_feedback(booking_id,property_id,owner_id,organization_id,gallery,photo_id,status,note)values ($1,$2,$3,$4,'iguide',repeat('f',32),'open','Brighten the room')",
      [booking, property, who, org],
    );
  await assert.rejects(note(randomUUID()), /foreign key/);
  await note(owner);
  const feedback = await q("select revision from listing_photo_feedback");
  const complete = () =>
    q(
      "update listing_photo_feedback set status='completed',revision=gen_random_uuid() where revision=$1 returning photo_id",
      [feedback[0].revision],
    );
  assert.equal((await complete()).length, 1);
  assert.equal((await complete()).length, 0);
  await db.exec("delete from bookings");
  for (const table of [
    "listing_photo_feedback",
    "listing_activity",
    "listing_delivery_jobs",
    "listing_delivery_checks",
  ])
    assert.deepEqual(await q("select * from " + table), []);
  console.log(
    "PASS PostgreSQL migration, denied browser roles, booking ownership, watch dedupe, concurrent claim, delivery hold, reconciliation, activity, photo revisions and cascade",
  );
} finally {
  await db.close();
}
