-- ============================================================================
-- Pixel Booking — one-paste Supabase setup
--
-- Generated from the pre-ledger bootstrap history plus canonical migrations
-- from version 20260716141227 onward. The production migration directory
-- mirrors the linked production ledger; bootstrap-migrations exists only to
-- reconstruct fresh projects whose original schema predates that ledger.
--
-- First-time use:
--   1. Paste this whole file into the Supabase SQL Editor.
--   2. Run it once on an empty project database.
--   3. Disable public Auth signup before exposing the project.
--   4. Follow docs/auth-rollout.md and run the guarded first-company bootstrap.
--
-- Do not run this against a live database that already has user/customer data.
-- Apply only new files from supabase/migrations/ to linked production.
-- ============================================================================


-- ============================================================================
-- Begin supabase/bootstrap-migrations/0001_init.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — initial schema (Phase 1)
--
-- Designed for Supabase Postgres. Auth is handled by Supabase Auth, so the
-- canonical user identity lives in `auth.users`; we mirror profile metadata
-- and role into `public.profiles` (1:1 with auth.users).
--
-- All tables enable Row Level Security. Realtors can only see their own
-- properties / bookings / deliverables. Admins (profiles.role = 'admin') see
-- everything. Service-role inserts (e.g. webhook ingest from iGuide/Fotello)
-- bypass RLS by design.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------------------
create extension if not exists "uuid-ossp";
create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.user_role as enum ('realtor', 'admin');

create type public.booking_status as enum (
  'requested',   -- realtor submitted, not yet confirmed
  'confirmed',   -- date locked in
  'shot',        -- on-site capture complete
  'editing',     -- in post-production
  'delivered',   -- all deliverables published to portal
  'cancelled'
);

create type public.deliverable_type as enum (
  'photo_gallery',
  'virtual_tour',
  'floor_plan',
  'video',
  'aerial'
);

create type public.deliverable_source as enum (
  'fotello',
  'iguide',
  'manual'
);

-- ---------------------------------------------------------------------------
-- profiles  — 1:1 with auth.users
-- ---------------------------------------------------------------------------
create table public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  email        text not null,
  full_name    text,
  phone        text,
  brokerage    text,
  role         public.user_role not null default 'realtor',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index profiles_role_idx on public.profiles(role);

-- ---------------------------------------------------------------------------
-- properties  — one address; many bookings (re-shoots) and deliverables
-- ---------------------------------------------------------------------------
create table public.properties (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null references public.profiles(id) on delete restrict,
  street_address  text not null,
  city            text,
  province        text default 'ON',
  postal_code     text,
  mls_number      text,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index properties_owner_idx on public.properties(owner_id);
create index properties_mls_idx   on public.properties(mls_number);

-- ---------------------------------------------------------------------------
-- bookings  — one shoot session; can produce multiple deliverables
-- ---------------------------------------------------------------------------
create table public.bookings (
  id              uuid primary key default gen_random_uuid(),
  property_id     uuid not null references public.properties(id) on delete cascade,
  owner_id        uuid not null references public.profiles(id) on delete restrict,
  status          public.booking_status not null default 'requested',
  scheduled_at    timestamptz,
  services        text[] not null default '{}',  -- e.g. {'photos','iguide_tour','floor_plan','drone'}
  add_ons         text[] not null default '{}',  -- e.g. {'twilight','virtual_staging'}
  square_footage  integer,
  internal_notes  text,
  client_notes    text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index bookings_owner_idx     on public.bookings(owner_id);
create index bookings_property_idx  on public.bookings(property_id);
create index bookings_status_idx    on public.bookings(status);
create index bookings_scheduled_idx on public.bookings(scheduled_at);

-- ---------------------------------------------------------------------------
-- deliverables  — gallery / tour / floor plan etc., delivered to the realtor
--
-- external_id + source let us idempotently upsert from iGuide/Fotello webhooks
-- (so the same iGuide tour ID never gets duplicated in our DB).
-- ---------------------------------------------------------------------------
create table public.deliverables (
  id              uuid primary key default gen_random_uuid(),
  booking_id      uuid not null references public.bookings(id) on delete cascade,
  property_id     uuid not null references public.properties(id) on delete cascade,
  type            public.deliverable_type not null,
  source          public.deliverable_source not null,
  external_id     text,           -- e.g. iGuide tour id, Fotello gallery id
  url             text not null,  -- viewer / embed / download URL
  embed_html      text,           -- optional iframe / embed snippet
  thumbnail_url   text,
  metadata        jsonb not null default '{}'::jsonb,
  ready_at        timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (source, external_id)
);

create index deliverables_booking_idx  on public.deliverables(booking_id);
create index deliverables_property_idx on public.deliverables(property_id);
create index deliverables_type_idx     on public.deliverables(type);

-- ---------------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create trigger properties_set_updated_at
  before update on public.properties
  for each row execute function public.set_updated_at();

create trigger bookings_set_updated_at
  before update on public.bookings
  for each row execute function public.set_updated_at();

create trigger deliverables_set_updated_at
  before update on public.deliverables
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Auto-create a profile row whenever a new auth.users row is inserted.
-- New sign-ups default to 'realtor'. Promote to 'admin' manually in SQL.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', null)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- Helper: is the current request from an admin?
-- Defined as SECURITY DEFINER so RLS policies on `profiles` itself don't
-- recurse when the helper queries it.
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles     enable row level security;
alter table public.properties   enable row level security;
alter table public.bookings     enable row level security;
alter table public.deliverables enable row level security;

-- profiles: users see/update their own row; admins see all
create policy "profiles: self read"
  on public.profiles for select
  using (id = auth.uid() or public.is_admin());

create policy "profiles: self update"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

create policy "profiles: admin update"
  on public.profiles for update
  using (public.is_admin());

-- properties
create policy "properties: owner read"
  on public.properties for select
  using (owner_id = auth.uid() or public.is_admin());

create policy "properties: owner write"
  on public.properties for insert
  with check (owner_id = auth.uid() or public.is_admin());

create policy "properties: owner update"
  on public.properties for update
  using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

-- bookings
create policy "bookings: owner read"
  on public.bookings for select
  using (owner_id = auth.uid() or public.is_admin());

create policy "bookings: owner insert"
  on public.bookings for insert
  with check (owner_id = auth.uid() or public.is_admin());

create policy "bookings: admin update"
  on public.bookings for update
  using (public.is_admin())
  with check (public.is_admin());

-- deliverables — read-only for realtors; admins (and service role) write
create policy "deliverables: owner read"
  on public.deliverables for select
  using (
    public.is_admin()
    or exists (
      select 1 from public.bookings b
      where b.id = deliverables.booking_id and b.owner_id = auth.uid()
    )
  );

create policy "deliverables: admin write"
  on public.deliverables for all
  using (public.is_admin())
  with check (public.is_admin());

-- ============================================================================
-- End supabase/bootstrap-migrations/0001_init.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0002_booking_requests.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 2: public booking requests
--
-- The public booking form on /book writes to this table. Submissions are
-- intentionally decoupled from auth.users / profiles — anyone can request a
-- shoot without signing up first. An admin promotes a `booking_request` into
-- a real `booking` (and creates the property + profile linkage) in Phase 3.
--
-- All inserts are performed server-side via a Server Action using the
-- service-role client, so RLS on this table is admin-read-only. No anon
-- INSERT policy is granted, which means the table cannot be written to
-- directly from the browser even if the anon key leaks.
-- ============================================================================

create type public.booking_request_status as enum (
  'new',         -- just submitted
  'reviewing',   -- admin has eyes on it
  'accepted',    -- promoted to a real booking
  'declined'
);

create table public.booking_requests (
  id              uuid primary key default gen_random_uuid(),
  status          public.booking_request_status not null default 'new',

  -- Contact
  contact_name    text not null,
  contact_email   text not null,
  contact_phone   text,
  brokerage       text,

  -- Property
  street_address  text not null,
  city            text,
  province        text default 'ON',
  postal_code     text,
  square_footage  integer,

  -- Shoot
  services        text[] not null default '{}',
  add_ons         text[] not null default '{}',
  preferred_date  date,
  preferred_time  text,        -- 'morning' | 'afternoon' | 'evening' | 'flexible'
  notes           text,

  -- Linkage once accepted
  booking_id      uuid references public.bookings(id) on delete set null,

  -- Meta
  source          text default 'web',
  user_agent      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index booking_requests_status_idx  on public.booking_requests(status);
create index booking_requests_email_idx   on public.booking_requests(contact_email);
create index booking_requests_created_idx on public.booking_requests(created_at desc);

create trigger booking_requests_set_updated_at
  before update on public.booking_requests
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: admin read/update only. Inserts happen via the service role from
-- the Server Action, which bypasses RLS by design.
-- ---------------------------------------------------------------------------
alter table public.booking_requests enable row level security;

create policy "booking_requests: admin read"
  on public.booking_requests for select
  using (public.is_admin());

create policy "booking_requests: admin update"
  on public.booking_requests for update
  using (public.is_admin())
  with check (public.is_admin());

-- ============================================================================
-- End supabase/bootstrap-migrations/0002_booking_requests.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0003_iguide.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 4: iGuide integration
--
-- Adds the minimum schema needed to associate an iGuide tour with one of
-- our bookings and to record an embeddable iframe snippet on each
-- deliverable so the realtor portal can render them inline.
-- ============================================================================

-- The iGuide URL slug for this booking, e.g. '1044_rest_acres_rd_brant_on'.
-- Nullable because it's set after the shoot is captured + uploaded.
-- Indexed because the webhook handler does `where iguide_id = $1` on every
-- incoming `ready` event.
alter table public.bookings
  add column if not exists iguide_id text;

create unique index if not exists bookings_iguide_id_key
  on public.bookings(iguide_id)
  where iguide_id is not null;

-- ============================================================================
-- End supabase/bootstrap-migrations/0003_iguide.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0004_calendar.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 8: private calendar / availability
--
-- Models the two inputs to the availability calculation:
--   1. `business_hours` — weekly recurring working windows
--   2. `calendar_blocks` — ad-hoc busy periods (vacation, personal appts,
--      holidays, etc.)
--
-- The actual "what slots are free?" computation runs server-side in
-- lib/booking/availability.ts — we intentionally *don't* expose raw blocks
-- to realtors (block labels can be private) and we subtract existing
-- confirmed bookings from the same calculation so realtors only ever see
-- "available" or "unavailable" per slot, never other clients' details.
--
-- No cross-shoot buffer is modeled here because shoot durations already
-- include drive + prep time per the photographer's service catalog.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- business_hours  — one row per day of week
-- day_of_week follows Postgres' extract(dow): 0 = Sunday, 6 = Saturday
-- ---------------------------------------------------------------------------
create table public.business_hours (
  day_of_week int primary key check (day_of_week between 0 and 6),
  start_time  time not null,
  end_time    time not null,
  enabled     boolean not null default true,
  updated_at  timestamptz not null default now(),
  check (end_time > start_time)
);

create trigger business_hours_set_updated_at
  before update on public.business_hours
  for each row execute function public.set_updated_at();

-- Seed Mon–Fri 9–5, weekends off. Admin can edit via /admin/settings/availability.
insert into public.business_hours (day_of_week, start_time, end_time, enabled)
values
  (0, '09:00', '17:00', false),  -- Sunday
  (1, '09:00', '17:00', true),   -- Monday
  (2, '09:00', '17:00', true),   -- Tuesday
  (3, '09:00', '17:00', true),   -- Wednesday
  (4, '09:00', '17:00', true),   -- Thursday
  (5, '09:00', '17:00', true),   -- Friday
  (6, '09:00', '17:00', false)   -- Saturday
on conflict (day_of_week) do nothing;

-- ---------------------------------------------------------------------------
-- calendar_blocks  — ad-hoc busy periods
-- ---------------------------------------------------------------------------
create table public.calendar_blocks (
  id          uuid primary key default gen_random_uuid(),
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  label       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (ends_at > starts_at)
);

create index calendar_blocks_starts_idx on public.calendar_blocks(starts_at);
create index calendar_blocks_ends_idx   on public.calendar_blocks(ends_at);

create trigger calendar_blocks_set_updated_at
  before update on public.calendar_blocks
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
--
-- business_hours: any authenticated user can read (realtors need it to know
-- when you're open for bookings). Admin-only write.
--
-- calendar_blocks: admin-only read AND write. Labels may contain personal
-- context ("doctor appointment", "kid pickup") that realtors shouldn't
-- see. The server computes availability using the service-role client so
-- block data never reaches the browser.
-- ---------------------------------------------------------------------------
alter table public.business_hours  enable row level security;
alter table public.calendar_blocks enable row level security;

create policy "business_hours: authenticated read"
  on public.business_hours for select
  to authenticated
  using (true);

create policy "business_hours: admin write"
  on public.business_hours for all
  using (public.is_admin())
  with check (public.is_admin());

create policy "calendar_blocks: admin read"
  on public.calendar_blocks for select
  using (public.is_admin());

create policy "calendar_blocks: admin write"
  on public.calendar_blocks for all
  using (public.is_admin())
  with check (public.is_admin());

-- ============================================================================
-- End supabase/bootstrap-migrations/0004_calendar.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0005_quickbooks.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 7: QuickBooks Online integration
--
-- Three additions:
--
-- 1. `quickbooks_connection` — singleton row holding the OAuth refresh
--    token + current access token + realm (company) id. One row only;
--    if the admin ever needs to reconnect, we overwrite it in place.
--
-- 2. `service_prices` — a small lookup of service_id → price in cents.
--    Prices live in the DB rather than in code so the admin can edit
--    them in /admin/settings/pricing without a deploy.
--
-- 3. Invoice tracking columns on `bookings` — what invoice (if any) did
--    we create in QB for this shoot, what's its status, and the link
--    we can email the realtor.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- quickbooks_connection (singleton)
-- ---------------------------------------------------------------------------
create table public.quickbooks_connection (
  -- Hardcoded primary key: there's only ever one QB connection per
  -- install. Using a fixed id lets us use .upsert() without worrying
  -- about stale rows.
  id                         int primary key default 1 check (id = 1),
  environment                text not null check (environment in ('sandbox','production')),
  realm_id                   text not null,
  refresh_token              text not null,
  access_token               text,
  access_token_expires_at    timestamptz,
  default_item_id            text,  -- QB Item (Service) used as the line-item ref
  connected_at               timestamptz not null default now(),
  connected_by               uuid references public.profiles(id) on delete set null,
  updated_at                 timestamptz not null default now()
);

create trigger quickbooks_connection_set_updated_at
  before update on public.quickbooks_connection
  for each row execute function public.set_updated_at();

-- RLS: admin-only. Server-side code uses the service role and bypasses
-- this anyway, but we gate the table hard because refresh_token is a
-- long-lived credential.
alter table public.quickbooks_connection enable row level security;

create policy "quickbooks_connection: admin read"
  on public.quickbooks_connection for select
  using (public.is_admin());

create policy "quickbooks_connection: admin write"
  on public.quickbooks_connection for all
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- service_prices
-- ---------------------------------------------------------------------------
create table public.service_prices (
  -- service_id matches lib/booking/services.ts (ServiceId | AddOnId). We
  -- deliberately don't FK-enforce against an enum here because the
  -- catalog lives in app code and can evolve faster than migrations.
  service_id      text primary key,
  price_cents     int not null default 0 check (price_cents >= 0),
  taxable         boolean not null default true,
  updated_at      timestamptz not null default now(),
  updated_by      uuid references public.profiles(id) on delete set null
);

create trigger service_prices_set_updated_at
  before update on public.service_prices
  for each row execute function public.set_updated_at();

alter table public.service_prices enable row level security;

-- Any signed-in user can read prices (harmless — they'd see them on the
-- booking form anyway in a future phase). Only admins can write.
create policy "service_prices: authenticated read"
  on public.service_prices for select
  to authenticated
  using (true);

create policy "service_prices: admin write"
  on public.service_prices for all
  using (public.is_admin())
  with check (public.is_admin());

-- Seed every service + add-on from the current catalog with price = 0 so
-- the admin UI has rows to populate. Real prices are set in the admin
-- pricing page before the first invoice is created.
insert into public.service_prices (service_id, price_cents) values
  ('real_estate_photos', 0),
  ('iguide_tour',        0),
  ('floor_plan',         0),
  ('drone',              0),
  ('walkthrough_video',  0),
  ('twilight',           0),
  ('virtual_staging',    0),
  ('rush_24h',           0)
on conflict (service_id) do nothing;

-- ---------------------------------------------------------------------------
-- Invoice tracking on bookings
-- ---------------------------------------------------------------------------
alter table public.bookings
  add column if not exists quickbooks_invoice_id          text,
  add column if not exists quickbooks_invoice_number      text,
  add column if not exists quickbooks_invoice_url         text,
  add column if not exists quickbooks_invoice_status      text,
  add column if not exists quickbooks_invoice_total_cents int,
  add column if not exists quickbooks_invoice_synced_at   timestamptz;

-- Uniqueness so re-running "Create invoice" on the same booking can't
-- accidentally duplicate the invoice in QB (the app-level code also
-- short-circuits, but this is a safety net).
create unique index if not exists bookings_qb_invoice_id_key
  on public.bookings(quickbooks_invoice_id)
  where quickbooks_invoice_id is not null;

-- ============================================================================
-- End supabase/bootstrap-migrations/0005_quickbooks.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0006_fotello.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 5: Fotello integration
--
-- Models the link between one of our bookings and Fotello's `Listing`
-- concept. Each enhance (photo batch) becomes a row in `deliverables`
-- with source = 'fotello' and external_id = the enhance id; this
-- migration only needs to track the parent listing_id per booking.
--
-- Why listing_id on bookings instead of deliverables: a single shoot
-- usually produces one Fotello Listing that contains multiple batches
-- (interior + exterior enhances, re-runs, etc.). Keeping it at the
-- booking level means all those batches can be grouped under the same
-- listing, and the admin only has to paste the listing id once per shoot.
-- ============================================================================

alter table public.bookings
  add column if not exists fotello_listing_id text;

create index if not exists bookings_fotello_listing_idx
  on public.bookings(fotello_listing_id)
  where fotello_listing_id is not null;

-- ============================================================================
-- End supabase/bootstrap-migrations/0006_fotello.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0007_iguide_portal_api.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — iGuide Portal API (Phase 4b)
--
-- When we first wired up iGuide we only knew the URL slug (the "alias":
-- e.g. `1044_rest_acres_rd_brant_on`), so `bookings.iguide_id` stores that.
-- The real Portal API speaks in terms of an *immutable* ID (e.g.
-- `igYGFV5GG6V8DD1`) that never changes even if the realtor renames or
-- re-slugs the tour.
--
-- This migration adds `iguide_portal_id` for that immutable handle. The
-- ready-event webhook populates it automatically; the manual paste flow
-- can still work off the alias alone.
-- ============================================================================

alter table public.bookings
  add column if not exists iguide_portal_id text;

create unique index if not exists bookings_iguide_portal_id_key
  on public.bookings(iguide_portal_id)
  where iguide_portal_id is not null;

comment on column public.bookings.iguide_id is
  'iGuide URL alias (slug). Mutable — set on paste or webhook.';

comment on column public.bookings.iguide_portal_id is
  'Immutable iGuide Portal ID (e.g. igYGFV5GG6V8DD1). Set by the ready webhook; required for Portal API calls.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0007_iguide_portal_api.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0008_catalog.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 9: Catalog (packages, a-la-carte, add-ons)
--
-- Replaces the hardcoded catalog in lib/booking/services.ts with a DB-backed
-- catalog the admin can edit at /admin/settings/pricing without a deploy.
--
-- Three kinds of items share one table so the admin UI and QB invoice code
-- don't have to branch:
--
--   bundle     — pick one. Fixed package (duration + price + inclusions).
--   a_la_carte — pick multiples with quantity. Each line adds its own duration.
--   addon      — side purchases like "put me on camera." Some are conditional
--                on the cart containing a video item (require_has_video).
--
-- Each booking now has a child `booking_line_items` table that snapshots the
-- unit price + duration at booking time. That way, if the admin edits a
-- package price next month, existing bookings + invoices keep their original
-- numbers. No silent rewriting of history.
--
-- Legacy `bookings.services text[]` / `bookings.add_ons text[]` stay in place
-- so old bookings still render. New bookings write line items; the booking
-- detail page and the QB invoice reader check line items first and fall back
-- to the legacy arrays.
-- ============================================================================

create type public.catalog_item_kind as enum ('bundle', 'a_la_carte', 'addon');

create table public.catalog_items (
  id                    uuid primary key default gen_random_uuid(),
  kind                  public.catalog_item_kind not null,
  -- Stable machine identifier. Used for QB invoice line refs and any future
  -- code that needs to reference a specific item. Lowercase snake_case.
  slug                  text not null unique,
  name                  text not null,
  -- Markdown bullet list of what's included. Shown to realtors on the
  -- booking form and to you on the admin pricing page.
  description           text not null default '',
  duration_minutes      int not null default 0 check (duration_minutes >= 0),
  price_cents           int not null default 0 check (price_cents >= 0),
  taxable               boolean not null default true,
  active                boolean not null default true,
  display_order         int not null default 0,
  -- True if picking this item counts the cart as "video" (so the on-camera
  -- add-on becomes available). Only meaningful for bundle + a_la_carte.
  is_video              boolean not null default false,
  -- True if this add-on only appears when the cart already contains a video
  -- item. Only meaningful for addon.
  require_has_video     boolean not null default false,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create trigger catalog_items_set_updated_at
  before update on public.catalog_items
  for each row execute function public.set_updated_at();

create index catalog_items_kind_idx   on public.catalog_items(kind);
create index catalog_items_active_idx on public.catalog_items(active) where active;

alter table public.catalog_items enable row level security;

-- Public read: the booking form is accessible to anonymous visitors, so the
-- catalog must be readable without auth. Price + duration are the same info
-- that would be shown on a pricing page anyway.
create policy "catalog_items: public read"
  on public.catalog_items for select
  using (true);

create policy "catalog_items: admin write"
  on public.catalog_items for all
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- booking_line_items — one row per package, a-la-carte item, or add-on the
-- realtor selected. Snapshots unit price + duration so price changes later
-- don't rewrite history.
-- ---------------------------------------------------------------------------
create table public.booking_line_items (
  id                       uuid primary key default gen_random_uuid(),
  booking_id               uuid not null references public.bookings(id) on delete cascade,
  catalog_item_id          uuid not null references public.catalog_items(id) on delete restrict,
  quantity                 int not null default 1 check (quantity > 0),
  unit_price_cents         int not null check (unit_price_cents >= 0),
  unit_duration_minutes    int not null check (unit_duration_minutes >= 0),
  created_at               timestamptz not null default now()
);

create index booking_line_items_booking_idx on public.booking_line_items(booking_id);

alter table public.booking_line_items enable row level security;

-- Realtors read line items for their own bookings (via the bookings RLS
-- join); admins read everything.
create policy "booking_line_items: owner or admin read"
  on public.booking_line_items for select
  using (
    public.is_admin()
    or exists (
      select 1 from public.bookings b
      where b.id = booking_id and b.owner_id = auth.uid()
    )
  );

-- Write goes through server actions with the service role; no end-user
-- writes needed.
create policy "booking_line_items: admin write"
  on public.booking_line_items for all
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- Seed — real Acuity packages from pixelblastermedia.com
--
-- display_order increments by 10 so admins can insert new items between
-- existing ones without renumbering everything.
-- ---------------------------------------------------------------------------

-- Bundles
insert into public.catalog_items
  (kind, slug, name, description, duration_minutes, price_cents, is_video, display_order)
values
  (
    'bundle', 'blue_print', 'The Blue Print',
    E'- Up to 50 Photos\n- iGuide Virtual Tour\n- Floor plans\n- Room Measurements\n- Outside Sq Ft.\n- Weekly analytics and more\n\nUp to 2,500 sq ft of measuring included. Extra billed $40 per 500 sq ft ($50 for iGuide Premium).',
    80, 35000, false, 10
  ),
  (
    'bundle', 'social_media_special', 'Social Media Special',
    E'- Up to 50 Photos\n- One Take Reel video complemented by drone video\n- Up to 7 drone photos\n- iGuide Virtual Tour\n- Floor plans\n- Room Measurements\n- Outside Sq Ft.\n- Weekly analytics\n\nUp to 2,500 sq ft of measuring included. Extra billed $40 per 500 sq ft ($50 for iGuide Premium). Houses over 2,500 sq ft: +$50 video overage.',
    120, 60000, true, 20
  ),
  (
    'bundle', 'social_media_plus', 'Social Media PLUS',
    E'- Up to 50 Photos\n- 5 to 10 detail Photos\n- Video Tour complemented by drone video (vertical or horizontal)\n- Up to 7 drone photos\n- iGuide Virtual Tour\n- Floor plans\n- Room Measurements\n- Outside Sq Ft.\n- Weekly analytics\n\nUp to 2,500 sq ft of measuring included. Extra billed $40 per 500 sq ft ($50 for iGuide Premium). Houses over 2,500 sq ft: +$50 video overage.',
    180, 72500, true, 30
  ),
  (
    'bundle', 'ultimate', 'The Ultimate',
    E'- Up to 50 Photos\n- 5 to 10 detail Photos\n- One Take Reel video complemented by drone video\n- Video Tour complemented by drone video\n- Up to 7 drone photos\n- iGuide Virtual Tour\n- Floor plans\n- Room Measurements\n- Outside Sq Ft.\n- Weekly analytics\n\nUp to 2,500 sq ft of measuring included. Extra billed $40 per 500 sq ft ($50 for iGuide Premium). Houses over 3,000 sq ft: +$50 video overage.',
    240, 95000, true, 40
  );

-- A-la-carte
insert into public.catalog_items
  (kind, slug, name, description, duration_minutes, price_cents, is_video, display_order)
values
  (
    'a_la_carte', 'residential_photography', 'Residential Photography',
    'Up to 50 fully edited photos of your listing.',
    45, 20000, false, 10
  ),
  (
    'a_la_carte', 'aerial_photography', 'Aerial Photography',
    'Up to 25 drone photos.',
    60, 20000, false, 20
  ),
  (
    'a_la_carte', 'iguide_measurements', 'iGuide + Measurements',
    E'- iGuide Virtual Tour\n- Floor plans\n- Room Measurements\n- Outside Sq Ft.\n- Weekly analytics\n\nUp to 2,500 sq ft of measuring included. Extra billed $40 per 500 sq ft.',
    30, 20000, false, 30
  ),
  (
    'a_la_carte', 'social_media_reel', 'Social Media Reel',
    'Short vertical reel, edited for social.',
    30, 18000, true, 40
  ),
  (
    'a_la_carte', 'video_tour', 'Video Tour',
    E'Horizontal or vertical, up to 2,500 sq ft. Houses over 3,000 sq ft: +$50 video overage.',
    60, 32500, true, 50
  ),
  (
    'a_la_carte', 'interior_retakes', 'Interior Retakes',
    'Interior-only return shoot for retakes or missed rooms.',
    40, 12500, false, 60
  ),
  (
    'a_la_carte', 'exterior_retakes', 'Exterior Retakes',
    'Exterior-only return shoot for retakes or different-season shots.',
    40, 12500, false, 70
  );

-- Add-ons
insert into public.catalog_items
  (kind, slug, name, description, duration_minutes, price_cents, require_has_video, display_order)
values
  (
    'addon', 'on_camera', 'Put me on camera',
    'Agent appears on camera in the video (intro / outro / walk-and-talk).',
    0, 5000, true, 10
  );

-- ============================================================================
-- End supabase/bootstrap-migrations/0008_catalog.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0009_request_cart.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 9: Cart on booking_requests
--
-- The /book form (and /portal/book) now write an ordered cart of catalog
-- items + quantities alongside the legacy services[] / add_ons[] arrays.
-- Storing it as JSON lets us capture a-la-carte quantities (e.g. 2x
-- Interior Retakes) without introducing another child table.
--
-- Shape: [{ "catalog_item_id": "uuid", "slug": "blue_print", "quantity": 1 }]
--
-- The slug is denormalized for display-without-a-join in the admin inbox.
-- The id is the source of truth for pricing + duration lookups.
-- ============================================================================

alter table public.booking_requests
  add column if not exists cart jsonb not null default '[]'::jsonb;

-- ============================================================================
-- End supabase/bootstrap-migrations/0009_request_cart.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0010_google_calendar.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 10: Google Calendar integration
--
-- Two additions:
--
-- 1. `google_calendar_connection` — singleton row holding the OAuth refresh
--    token (+ cached access token) for the admin's Google Calendar. Same
--    pattern as quickbooks_connection. One row only.
--
-- 2. Calendar-event tracking columns on `bookings` — when we push a new
--    booking onto your calendar, we remember Google's event id + html link
--    so we can update or delete it later (e.g. on cancellation).
-- ============================================================================

create table public.google_calendar_connection (
  -- Hardcoded pk: one connection per install.
  id                       int primary key default 1 check (id = 1),
  -- The Google account whose calendar we're reading + writing. Kept for
  -- display in the admin UI (so you can tell if you've connected the
  -- wrong account by accident).
  google_account_email     text not null,
  -- Calendar id we read free/busy from and write events to. Defaults to
  -- "primary" which resolves to the signed-in user's main calendar.
  calendar_id              text not null default 'primary',
  refresh_token            text not null,
  access_token             text,
  access_token_expires_at  timestamptz,
  connected_at             timestamptz not null default now(),
  connected_by             uuid references public.profiles(id) on delete set null,
  updated_at               timestamptz not null default now()
);

create trigger google_calendar_connection_set_updated_at
  before update on public.google_calendar_connection
  for each row execute function public.set_updated_at();

-- RLS: admin-only. Server-side code uses the service role and bypasses
-- this anyway, but we gate hard because the refresh token is a long-
-- lived credential for your calendar.
alter table public.google_calendar_connection enable row level security;

create policy "google_calendar_connection: admin read"
  on public.google_calendar_connection for select
  using (public.is_admin());

create policy "google_calendar_connection: admin write"
  on public.google_calendar_connection for all
  using (public.is_admin())
  with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- Event tracking on bookings
-- ---------------------------------------------------------------------------
alter table public.bookings
  add column if not exists google_calendar_event_id   text,
  add column if not exists google_calendar_event_url  text;

-- ============================================================================
-- End supabase/bootstrap-migrations/0010_google_calendar.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0011_booking_property_details.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 11: property details on bookings
-- ----------------------------------------------------------------------------
-- Adds the wizard-flow property fields the realtor fills in at booking time:
--   - unit_number        — suite / apt number, stored separately from the
--                          street address so admin can sort / display cleanly
--   - is_vacant          — 'vacant' | 'occupied' | 'partial' | null
--                          (null = not asked; we leave the pre-wizard rows
--                          untouched rather than backfilling)
--   - include_basement   — whether the realtor wants the basement shot
--
-- square_footage already exists on bookings (migration 0001), so no change
-- to that column.
-- ============================================================================

alter table public.bookings
  add column if not exists unit_number      text,
  add column if not exists is_vacant        text,
  add column if not exists include_basement boolean;

-- Enforce the allowed is_vacant values at the DB level. text + check is
-- simpler than an enum (easier to evolve later without a migration dance).
alter table public.bookings
  drop constraint if exists bookings_is_vacant_check;
alter table public.bookings
  add constraint bookings_is_vacant_check
  check (is_vacant is null or is_vacant in ('vacant', 'occupied', 'partial'));

comment on column public.bookings.unit_number      is 'Suite / apt number; separate from street_address on properties.';
comment on column public.bookings.is_vacant        is 'vacant | occupied | partial. Null for pre-wizard bookings.';
comment on column public.bookings.include_basement is 'Whether the realtor wants the basement included in the shoot.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0011_booking_property_details.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0012_integration_credentials.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 12: integration_credentials
-- ----------------------------------------------------------------------------
-- DB-managed home for static API credentials so the admin can rotate keys
-- without a Vercel env var dance + redeploy. Per-provider row holds an
-- opaque jsonb object; the runtime helper (lib/integrations/credentials.ts)
-- prefers the DB value but falls back to the matching env var when the row
-- is missing — so existing setups keep working until each key is migrated
-- through the admin UI.
--
-- Multi-tenant note: when we eventually make the booking system SaaS, this
-- table is one of the first to gain a tenant_id column + RLS policy on
-- it. The shape here (provider PK) keeps single-tenant simple while
-- leaving room for that evolution.
-- ============================================================================

create table public.integration_credentials (
  provider     text primary key,
  credentials  jsonb not null default '{}'::jsonb,
  updated_at   timestamptz not null default now(),
  updated_by   uuid references public.profiles(id) on delete set null
);

create trigger integration_credentials_set_updated_at
  before update on public.integration_credentials
  for each row execute function public.set_updated_at();

alter table public.integration_credentials enable row level security;

-- Admin-only — both reads and writes. Realtors should never have a way
-- to even see whether a credential is set. The runtime path uses the
-- service-role client so this RLS doesn't get in its own way.
create policy "integration_credentials: admin read"
  on public.integration_credentials for select
  using (public.is_admin());

create policy "integration_credentials: admin write"
  on public.integration_credentials for all
  using (public.is_admin())
  with check (public.is_admin());

comment on table public.integration_credentials is
  'Per-provider API credentials editable from /admin/settings/integrations. JSONB shape varies by provider (e.g. {api_key: "..."} for Fotello, {app_id: "...", app_token: "...", webhook_secret: "..."} for iGuide).';

-- ============================================================================
-- End supabase/bootstrap-migrations/0012_integration_credentials.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0013_booking_overlap_guard.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 13: transactional booking overlap guard
-- ----------------------------------------------------------------------------
-- The app already re-checks availability immediately before inserting a booking,
-- but that check and the insert were not one atomic operation. This migration
-- stores each booking's computed end time and lets Postgres reject overlapping
-- active bookings even when two submissions race.
-- ============================================================================

create extension if not exists btree_gist;

alter table public.bookings
  add column if not exists scheduled_ends_at timestamptz;

-- Conservative backfill for older rows whose exact catalog duration was not
-- snapshotted. New writes set scheduled_ends_at from the live catalog duration.
update public.bookings
set scheduled_ends_at = scheduled_at + interval '60 minutes'
where scheduled_at is not null
  and scheduled_ends_at is null;

alter table public.bookings
  drop constraint if exists bookings_schedule_order_check;

alter table public.bookings
  add constraint bookings_schedule_order_check
  check (
    scheduled_at is null
    or scheduled_ends_at is null
    or scheduled_ends_at > scheduled_at
  );

create index if not exists bookings_scheduled_ends_idx
  on public.bookings(scheduled_ends_at);

alter table public.bookings
  drop constraint if exists bookings_active_schedule_no_overlap;

alter table public.bookings
  add constraint bookings_active_schedule_no_overlap
  exclude using gist (
    tstzrange(scheduled_at, scheduled_ends_at, '[)') with &&
  )
  where (
    status in ('requested', 'confirmed', 'shot', 'editing', 'delivered')
    and scheduled_at is not null
    and scheduled_ends_at is not null
  );

-- ============================================================================
-- End supabase/bootstrap-migrations/0013_booking_overlap_guard.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0014_iguide_jobs_and_webhook_events.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — iGUIDE jobs + webhook event inbox
--
-- Jobs track iGUIDEs we create from a booking, which gives the webhook an
-- exact immutable match later. Webhook events keep portal-created iGUIDEs from
-- disappearing when they cannot be matched safely on first delivery.
-- ============================================================================

create table if not exists public.iguide_jobs (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  iguide_id text not null,
  alias text,
  work_order_id text,
  default_view_id text,
  status text not null default 'created',
  match_source text not null default 'booking_created',
  raw_create_response jsonb not null default '{}'::jsonb,
  raw_ready_event jsonb,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists iguide_jobs_iguide_id_key
  on public.iguide_jobs(iguide_id);

create unique index if not exists iguide_jobs_booking_id_key
  on public.iguide_jobs(booking_id);

create index if not exists iguide_jobs_work_order_idx
  on public.iguide_jobs(work_order_id)
  where work_order_id is not null;

drop trigger if exists iguide_jobs_set_updated_at on public.iguide_jobs;
create trigger iguide_jobs_set_updated_at
  before update on public.iguide_jobs
  for each row execute function public.set_updated_at();

alter table public.iguide_jobs enable row level security;

drop policy if exists "iguide_jobs: admin read" on public.iguide_jobs;
create policy "iguide_jobs: admin read"
  on public.iguide_jobs for select
  using (public.is_admin());

drop policy if exists "iguide_jobs: admin write" on public.iguide_jobs;
create policy "iguide_jobs: admin write"
  on public.iguide_jobs for all
  using (public.is_admin())
  with check (public.is_admin());

create table if not exists public.iguide_webhook_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  iguide_id text not null,
  work_order_id text,
  alias text,
  payload_json jsonb not null default '{}'::jsonb,
  match_status text not null default 'unmatched',
  matched_booking_id uuid references public.bookings(id) on delete set null,
  match_source text,
  processed_at timestamptz,
  last_error text,
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists iguide_webhook_events_dedupe_key
  on public.iguide_webhook_events(
    event_type,
    iguide_id,
    (coalesce(work_order_id, ''))
  );

create index if not exists iguide_webhook_events_match_status_idx
  on public.iguide_webhook_events(match_status);

drop trigger if exists iguide_webhook_events_set_updated_at on public.iguide_webhook_events;
create trigger iguide_webhook_events_set_updated_at
  before update on public.iguide_webhook_events
  for each row execute function public.set_updated_at();

alter table public.iguide_webhook_events enable row level security;

drop policy if exists "iguide_webhook_events: admin read" on public.iguide_webhook_events;
create policy "iguide_webhook_events: admin read"
  on public.iguide_webhook_events for select
  using (public.is_admin());

drop policy if exists "iguide_webhook_events: admin write" on public.iguide_webhook_events;
create policy "iguide_webhook_events: admin write"
  on public.iguide_webhook_events for all
  using (public.is_admin())
  with check (public.is_admin());

comment on table public.iguide_jobs is
  'iGUIDE Portal jobs tied to bookings. Used for exact webhook matching and work-order tracking.';

comment on table public.iguide_webhook_events is
  'Raw iGUIDE webhook inbox. Unmatched portal-created tours stay here for review instead of being dropped.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0014_iguide_jobs_and_webhook_events.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0015_booking_notifications.sql
-- ============================================================================

-- ============================================================================
-- Booking notification log
--
-- Tracks one-off emails sent for a booking so admin actions and future cron
-- jobs can be idempotent.
-- ============================================================================

create table if not exists public.booking_notifications (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  kind text not null,
  sent_at timestamptz not null default now(),
  recipient_email text not null,
  unique (booking_id, kind, recipient_email)
);

alter table public.booking_notifications enable row level security;

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'booking_notifications'
      and policyname = 'booking_notifications_admin_all'
  ) then
    create policy "booking_notifications_admin_all"
      on public.booking_notifications
      for all
      using (public.is_admin())
      with check (public.is_admin());
  end if;
end $$;

-- ============================================================================
-- End supabase/bootstrap-migrations/0015_booking_notifications.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0016_catalog_sqft_pricing.sql
-- ============================================================================

-- ============================================================================
-- Catalog square-footage pricing
--
-- Adds configurable overage rules for services like iGUIDE where the base
-- price includes a fixed amount of measuring and larger homes are billed in
-- increments.
-- ============================================================================

alter table public.catalog_items
  add column if not exists sqft_pricing_enabled boolean not null default false,
  add column if not exists included_sqft int,
  add column if not exists overage_increment_sqft int,
  add column if not exists overage_price_cents int;

alter table public.catalog_items
  drop constraint if exists catalog_items_included_sqft_check,
  add constraint catalog_items_included_sqft_check
    check (included_sqft is null or included_sqft > 0),
  drop constraint if exists catalog_items_overage_increment_sqft_check,
  add constraint catalog_items_overage_increment_sqft_check
    check (overage_increment_sqft is null or overage_increment_sqft > 0),
  drop constraint if exists catalog_items_overage_price_cents_check,
  add constraint catalog_items_overage_price_cents_check
    check (overage_price_cents is null or overage_price_cents >= 0);

-- Pixel Blaster default: every package/service containing iGUIDE includes
-- 2,500 sq ft, then bills $40 per additional 500 sq ft.
update public.catalog_items
set sqft_pricing_enabled = true,
    included_sqft = 2500,
    overage_increment_sqft = 500,
    overage_price_cents = 4000
where slug in (
  'blue_print',
  'social_media_special',
  'social_media_plus',
  'ultimate',
  'iguide_measurements'
);

-- ============================================================================
-- End supabase/bootstrap-migrations/0016_catalog_sqft_pricing.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0017_catalog_media_badges.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — catalog media badges
--
-- Adds a simple photo flag to match the existing video flag so package cards
-- can show clear "Photos" / "Video" badges in the booking flow.
-- ============================================================================

alter table public.catalog_items
  add column if not exists is_photo boolean not null default false;

update public.catalog_items
set is_photo = true
where slug in (
  'blue_print',
  'social_media_special',
  'social_media_plus',
  'ultimate',
  'residential_photography',
  'aerial_photography',
  'interior_retakes',
  'exterior_retakes'
);

-- ============================================================================
-- End supabase/bootstrap-migrations/0017_catalog_media_badges.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0018_property_archive.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — realtor listing archive
--
-- Lets realtors hide old listings from their portal without deleting media,
-- bookings, invoices, or delivery history.
-- ============================================================================

alter table public.properties
  add column if not exists archived_at timestamptz;

create index if not exists properties_owner_archived_idx
  on public.properties(owner_id, archived_at);

-- ============================================================================
-- End supabase/bootstrap-migrations/0018_property_archive.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0019_listing_websites.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — public listing websites
--
-- Stores one lightweight launch-page config per property/listing. Core booking
-- and media data stay in their own tables; this table only controls the
-- public page template, copy, contact details, and publish state.
-- ============================================================================

create table if not exists public.listing_websites (
  id                 uuid primary key default gen_random_uuid(),
  property_id        uuid not null references public.properties(id) on delete cascade,
  booking_id         uuid references public.bookings(id) on delete set null,
  owner_id           uuid not null references public.profiles(id) on delete restrict,
  template           text not null default 'clean_mls_plus',
  slug               text not null,
  is_published       boolean not null default false,
  headline           text,
  description        text,
  feature_bullets    text[] not null default '{}',
  hero_image_url     text,
  agent_name         text,
  agent_email        text,
  agent_phone        text,
  brokerage_name     text,
  cta_text           text,
  cta_url            text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint listing_websites_template_check check (
    template in (
      'estate_cinematic',
      'clean_mls_plus',
      'modern_forest',
      'editorial_magazine'
    )
  ),
  constraint listing_websites_slug_check check (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
  )
);

create unique index if not exists listing_websites_property_idx
  on public.listing_websites(property_id);

create unique index if not exists listing_websites_slug_idx
  on public.listing_websites(slug);

create index if not exists listing_websites_owner_idx
  on public.listing_websites(owner_id);

create index if not exists listing_websites_published_idx
  on public.listing_websites(is_published);

drop trigger if exists listing_websites_set_updated_at on public.listing_websites;
create trigger listing_websites_set_updated_at
  before update on public.listing_websites
  for each row execute function public.set_updated_at();

alter table public.listing_websites enable row level security;

drop policy if exists "listing_websites: public published read"
  on public.listing_websites;
create policy "listing_websites: public published read"
  on public.listing_websites for select
  using (is_published = true or owner_id = auth.uid() or public.is_admin());

drop policy if exists "listing_websites: owner insert"
  on public.listing_websites;
create policy "listing_websites: owner insert"
  on public.listing_websites for insert
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists "listing_websites: owner update"
  on public.listing_websites;
create policy "listing_websites: owner update"
  on public.listing_websites for update
  using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

-- ============================================================================
-- End supabase/bootstrap-migrations/0019_listing_websites.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0020_listing_website_sections.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — listing website included sections
-- ============================================================================

alter table public.listing_websites
  add column if not exists included_sections text[] not null default
    '{photos,tour,floor_plans,video,property_websites}'::text[];

-- ============================================================================
-- End supabase/bootstrap-migrations/0020_listing_website_sections.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0021_listing_website_gallery_selection.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — listing website gallery photo selection
-- ============================================================================

alter table public.listing_websites
  add column if not exists gallery_image_urls text[];

-- ============================================================================
-- End supabase/bootstrap-migrations/0021_listing_website_gallery_selection.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0022_realtor_profile_media.sql
-- ============================================================================

-- Pixel Blaster Booking — admin-managed realtor profile media
-- Adds public profile media fields and a small public Storage bucket for
-- headshots/logos. Writes happen server-side through admin-only actions.

alter table public.profiles
  add column if not exists profile_photo_url text,
  add column if not exists brokerage_logo_url text,
  add column if not exists website_url text,
  add column if not exists instagram_url text;

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'profile-media',
  'profile-media',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ============================================================================
-- End supabase/bootstrap-migrations/0022_realtor_profile_media.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0023_realtor_delivery_cc_emails.sql
-- ============================================================================

-- Pixel Blaster Booking — account-level delivery CC recipients
-- Admins can store teammate/assistant emails on a realtor profile so every
-- delivery email automatically copies the right people.

alter table public.profiles
  add column if not exists delivery_cc_emails text[] not null default '{}';

-- ============================================================================
-- End supabase/bootstrap-migrations/0023_realtor_delivery_cc_emails.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0024_saas_calendar_foundation.sql
-- ============================================================================

-- ============================================================================
-- SaaS foundation: default organization + organization-scoped calendar
-- ----------------------------------------------------------------------------
-- Pixel Blaster remains the first/default tenant, but integrations should not
-- stay hard-coded as one global connection forever. This migration creates a
-- default organization and scopes Google Calendar connections to it while
-- keeping existing rows working.
-- ============================================================================

create table if not exists public.organizations (
  id                uuid primary key default gen_random_uuid(),
  name              text not null,
  slug              text not null unique,
  primary_color     text,
  accent_color      text,
  logo_url          text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

drop trigger if exists organizations_set_updated_at on public.organizations;
create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

alter table public.organizations enable row level security;

drop policy if exists "organizations: admin read" on public.organizations;
create policy "organizations: admin read"
  on public.organizations for select
  using (public.is_admin());

drop policy if exists "organizations: admin write" on public.organizations;
create policy "organizations: admin write"
  on public.organizations for all
  using (public.is_admin())
  with check (public.is_admin());

insert into public.organizations (id, name, slug, primary_color, accent_color)
values (
  '00000000-0000-0000-0000-000000000001',
  'Pixel Blaster Media',
  'pixel-blaster',
  '#3f7f5f',
  '#c9a35b'
)
on conflict (id) do update
set
  name = excluded.name,
  slug = excluded.slug,
  updated_at = now();

create table if not exists public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  profile_id      uuid not null references public.profiles(id) on delete cascade,
  role            text not null default 'member'
                  check (role in ('owner', 'admin', 'member')),
  created_at      timestamptz not null default now(),
  primary key (organization_id, profile_id)
);

alter table public.organization_members enable row level security;

drop policy if exists "organization_members: self or admin read" on public.organization_members;
create policy "organization_members: self or admin read"
  on public.organization_members for select
  using (profile_id = auth.uid() or public.is_admin());

drop policy if exists "organization_members: admin write" on public.organization_members;
create policy "organization_members: admin write"
  on public.organization_members for all
  using (public.is_admin())
  with check (public.is_admin());

alter table public.profiles
  add column if not exists organization_id uuid
    references public.organizations(id) on delete restrict;

update public.profiles
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.profiles
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

create index if not exists profiles_organization_idx
  on public.profiles(organization_id);

insert into public.organization_members (organization_id, profile_id, role)
select
  '00000000-0000-0000-0000-000000000001',
  id,
  case when role = 'admin' then 'admin' else 'member' end
from public.profiles
on conflict (organization_id, profile_id) do update
set role = excluded.role;

create or replace function public.sync_profile_organization_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.organization_id is not null then
    insert into public.organization_members (organization_id, profile_id, role)
    values (
      new.organization_id,
      new.id,
      case when new.role = 'admin' then 'admin' else 'member' end
    )
    on conflict (organization_id, profile_id) do update
    set role = excluded.role;
  end if;

  if old.organization_id is not null
     and old.organization_id is distinct from new.organization_id then
    delete from public.organization_members
    where organization_id = old.organization_id
      and profile_id = new.id;
  end if;

  return new;
end;
$$;

revoke all on function public.sync_profile_organization_membership()
  from public, anon, authenticated;

drop trigger if exists profiles_sync_organization_membership on public.profiles;
create trigger profiles_sync_organization_membership
  after insert or update of organization_id, role on public.profiles
  for each row execute function public.sync_profile_organization_membership();

alter table public.properties
  add column if not exists organization_id uuid
    references public.organizations(id) on delete restrict;

update public.properties
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.properties
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

create index if not exists properties_organization_idx
  on public.properties(organization_id);

alter table public.bookings
  add column if not exists organization_id uuid
    references public.organizations(id) on delete restrict;

update public.bookings
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.bookings
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

create index if not exists bookings_organization_idx
  on public.bookings(organization_id);

alter table public.google_calendar_connection
  add column if not exists organization_id uuid
    references public.organizations(id) on delete cascade;

update public.google_calendar_connection
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.google_calendar_connection
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

do $$
begin
  alter table public.google_calendar_connection
    drop constraint if exists google_calendar_connection_id_check;
end $$;

create sequence if not exists public.google_calendar_connection_id_seq;

select setval(
  'public.google_calendar_connection_id_seq',
  greatest(
    1,
    coalesce((select max(id) from public.google_calendar_connection), 1)
  ),
  true
);

alter table public.google_calendar_connection
  alter column id set default nextval('public.google_calendar_connection_id_seq');

alter sequence public.google_calendar_connection_id_seq
  owned by public.google_calendar_connection.id;

create unique index if not exists google_calendar_connection_org_idx
  on public.google_calendar_connection(organization_id);

comment on table public.organizations is
  'SaaS tenant/business record. Pixel Blaster is the default first organization.';

comment on column public.google_calendar_connection.organization_id is
  'Organization/business that owns this Google Calendar OAuth connection.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0024_saas_calendar_foundation.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0025_saas_tenant_isolation.sql
-- ============================================================================

-- ============================================================================
-- SaaS tenant isolation hardening
-- ----------------------------------------------------------------------------
-- 0024 created the first organization and scoped the largest records. This
-- migration continues that work by scoping operational settings, catalog,
-- credentials, and integration connections to an organization, then tightens
-- RLS so future company admins cannot see or edit another company's data.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.current_organization_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select organization_id
  from public.profiles
  where id = auth.uid()
  limit 1;
$$;

create or replace function public.is_organization_admin(target_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.organization_members om
    where om.profile_id = auth.uid()
      and om.organization_id = target_org_id
      and om.role in ('owner', 'admin')
  );
$$;

revoke all on function public.current_organization_id()
  from public, anon, authenticated;
grant execute on function public.current_organization_id()
  to authenticated;

revoke all on function public.is_organization_admin(uuid)
  from public, anon, authenticated;
grant execute on function public.is_organization_admin(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Add organization_id to tenant-owned tables that were still single-business.
-- ---------------------------------------------------------------------------
alter table public.business_hours
  add column if not exists organization_id uuid
    references public.organizations(id) on delete cascade;

update public.business_hours
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.business_hours
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

do $$
begin
  alter table public.business_hours
    drop constraint if exists business_hours_pkey;
end $$;

alter table public.business_hours
  add constraint business_hours_pkey primary key (organization_id, day_of_week);

alter table public.calendar_blocks
  add column if not exists organization_id uuid
    references public.organizations(id) on delete cascade;

update public.calendar_blocks
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.calendar_blocks
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

create index if not exists calendar_blocks_organization_idx
  on public.calendar_blocks(organization_id);

alter table public.catalog_items
  add column if not exists organization_id uuid
    references public.organizations(id) on delete cascade;

update public.catalog_items
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.catalog_items
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

do $$
begin
  alter table public.catalog_items
    drop constraint if exists catalog_items_slug_key;
end $$;

create unique index if not exists catalog_items_org_slug_idx
  on public.catalog_items(organization_id, slug);

create index if not exists catalog_items_organization_idx
  on public.catalog_items(organization_id);

alter table public.integration_credentials
  add column if not exists organization_id uuid
    references public.organizations(id) on delete cascade;

update public.integration_credentials
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.integration_credentials
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

do $$
begin
  alter table public.integration_credentials
    drop constraint if exists integration_credentials_pkey;
end $$;

alter table public.integration_credentials
  add constraint integration_credentials_pkey
  primary key (organization_id, provider);

alter table public.quickbooks_connection
  add column if not exists organization_id uuid
    references public.organizations(id) on delete cascade;

update public.quickbooks_connection
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.quickbooks_connection
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

do $$
begin
  alter table public.quickbooks_connection
    drop constraint if exists quickbooks_connection_id_check;
end $$;

create sequence if not exists public.quickbooks_connection_id_seq;

select setval(
  'public.quickbooks_connection_id_seq',
  greatest(
    1,
    coalesce((select max(id) from public.quickbooks_connection), 1)
  ),
  true
);

alter table public.quickbooks_connection
  alter column id set default nextval('public.quickbooks_connection_id_seq');

alter sequence public.quickbooks_connection_id_seq
  owned by public.quickbooks_connection.id;

create unique index if not exists quickbooks_connection_org_idx
  on public.quickbooks_connection(organization_id);

alter table public.service_prices
  add column if not exists organization_id uuid
    references public.organizations(id) on delete cascade;

update public.service_prices
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.service_prices
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

do $$
begin
  alter table public.service_prices
    drop constraint if exists service_prices_pkey;
end $$;

alter table public.service_prices
  add constraint service_prices_pkey
  primary key (organization_id, service_id);

create index if not exists service_prices_organization_idx
  on public.service_prices(organization_id);

alter table public.booking_requests
  add column if not exists organization_id uuid
    references public.organizations(id) on delete restrict;

update public.booking_requests
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.booking_requests
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

create index if not exists booking_requests_organization_idx
  on public.booking_requests(organization_id);

alter table public.listing_websites
  add column if not exists organization_id uuid
    references public.organizations(id) on delete cascade;

update public.listing_websites lw
set organization_id = p.organization_id
from public.properties p
where lw.property_id = p.id
  and lw.organization_id is null;

update public.listing_websites
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.listing_websites
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

create index if not exists listing_websites_organization_idx
  on public.listing_websites(organization_id);

-- ---------------------------------------------------------------------------
-- RLS: org-aware policies.
-- ---------------------------------------------------------------------------
drop policy if exists "profiles: self read" on public.profiles;
drop policy if exists "profiles: self update" on public.profiles;
drop policy if exists "profiles: admin update" on public.profiles;

create policy "profiles: self or org admin read"
  on public.profiles for select
  using (id = auth.uid() or public.is_organization_admin(organization_id));

create policy "profiles: self update"
  on public.profiles for update
  using (id = auth.uid())
  with check (
    id = auth.uid()
    and organization_id = public.current_organization_id()
  );

create policy "profiles: org admin update"
  on public.profiles for update
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

drop policy if exists "properties: owner read" on public.properties;
drop policy if exists "properties: owner write" on public.properties;
drop policy if exists "properties: owner update" on public.properties;

create policy "properties: owner or org admin read"
  on public.properties for select
  using (owner_id = auth.uid() or public.is_organization_admin(organization_id));

create policy "properties: owner or org admin insert"
  on public.properties for insert
  with check (
    (owner_id = auth.uid() and organization_id = public.current_organization_id())
    or public.is_organization_admin(organization_id)
  );

create policy "properties: owner or org admin update"
  on public.properties for update
  using (owner_id = auth.uid() or public.is_organization_admin(organization_id))
  with check (
    (owner_id = auth.uid() and organization_id = public.current_organization_id())
    or public.is_organization_admin(organization_id)
  );

drop policy if exists "bookings: owner read" on public.bookings;
drop policy if exists "bookings: owner insert" on public.bookings;
drop policy if exists "bookings: admin update" on public.bookings;

create policy "bookings: owner or org admin read"
  on public.bookings for select
  using (owner_id = auth.uid() or public.is_organization_admin(organization_id));

create policy "bookings: owner or org admin insert"
  on public.bookings for insert
  with check (
    (owner_id = auth.uid() and organization_id = public.current_organization_id())
    or public.is_organization_admin(organization_id)
  );

create policy "bookings: org admin update"
  on public.bookings for update
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

drop policy if exists "deliverables: owner read" on public.deliverables;
drop policy if exists "deliverables: admin write" on public.deliverables;

create policy "deliverables: owner or org admin read"
  on public.deliverables for select
  using (
    exists (
      select 1 from public.bookings b
      where b.id = deliverables.booking_id
        and (
          b.owner_id = auth.uid()
          or public.is_organization_admin(b.organization_id)
        )
    )
  );

create policy "deliverables: org admin write"
  on public.deliverables for all
  using (
    exists (
      select 1 from public.bookings b
      where b.id = deliverables.booking_id
        and public.is_organization_admin(b.organization_id)
    )
  )
  with check (
    exists (
      select 1 from public.bookings b
      where b.id = deliverables.booking_id
        and public.is_organization_admin(b.organization_id)
    )
  );

drop policy if exists "booking_line_items: owner or admin read"
  on public.booking_line_items;
drop policy if exists "booking_line_items: admin write"
  on public.booking_line_items;

create policy "booking_line_items: owner or org admin read"
  on public.booking_line_items for select
  using (
    exists (
      select 1 from public.bookings b
      where b.id = booking_line_items.booking_id
        and (
          b.owner_id = auth.uid()
          or public.is_organization_admin(b.organization_id)
        )
    )
  );

create policy "booking_line_items: org admin write"
  on public.booking_line_items for all
  using (
    exists (
      select 1 from public.bookings b
      where b.id = booking_line_items.booking_id
        and public.is_organization_admin(b.organization_id)
    )
  )
  with check (
    exists (
      select 1 from public.bookings b
      where b.id = booking_line_items.booking_id
        and public.is_organization_admin(b.organization_id)
    )
  );

drop policy if exists "business_hours: authenticated read"
  on public.business_hours;
drop policy if exists "business_hours: admin write"
  on public.business_hours;

create policy "business_hours: org read"
  on public.business_hours for select
  to authenticated
  using (
    organization_id = public.current_organization_id()
    or public.is_organization_admin(organization_id)
  );

create policy "business_hours: org admin write"
  on public.business_hours for all
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

drop policy if exists "calendar_blocks: admin read"
  on public.calendar_blocks;
drop policy if exists "calendar_blocks: admin write"
  on public.calendar_blocks;

create policy "calendar_blocks: org admin read"
  on public.calendar_blocks for select
  using (public.is_organization_admin(organization_id));

create policy "calendar_blocks: org admin write"
  on public.calendar_blocks for all
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

drop policy if exists "catalog_items: public read" on public.catalog_items;
drop policy if exists "catalog_items: admin write" on public.catalog_items;

create policy "catalog_items: public default read"
  on public.catalog_items for select
  using (organization_id = '00000000-0000-0000-0000-000000000001');

create policy "catalog_items: org admin write"
  on public.catalog_items for all
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

drop policy if exists "integration_credentials: admin read"
  on public.integration_credentials;
drop policy if exists "integration_credentials: admin write"
  on public.integration_credentials;

create policy "integration_credentials: org admin read"
  on public.integration_credentials for select
  using (public.is_organization_admin(organization_id));

create policy "integration_credentials: org admin write"
  on public.integration_credentials for all
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

drop policy if exists "quickbooks_connection: admin read"
  on public.quickbooks_connection;
drop policy if exists "quickbooks_connection: admin write"
  on public.quickbooks_connection;

create policy "quickbooks_connection: org admin read"
  on public.quickbooks_connection for select
  using (public.is_organization_admin(organization_id));

create policy "quickbooks_connection: org admin write"
  on public.quickbooks_connection for all
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

drop policy if exists "service_prices: authenticated read"
  on public.service_prices;
drop policy if exists "service_prices: admin write"
  on public.service_prices;

create policy "service_prices: org read"
  on public.service_prices for select
  to authenticated
  using (
    organization_id = public.current_organization_id()
    or public.is_organization_admin(organization_id)
  );

create policy "service_prices: org admin write"
  on public.service_prices for all
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

drop policy if exists "booking_requests: admin read"
  on public.booking_requests;
drop policy if exists "booking_requests: admin update"
  on public.booking_requests;

create policy "booking_requests: org admin read"
  on public.booking_requests for select
  using (public.is_organization_admin(organization_id));

create policy "booking_requests: org admin update"
  on public.booking_requests for update
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

drop policy if exists "listing_websites: public published read"
  on public.listing_websites;
drop policy if exists "listing_websites: owner insert"
  on public.listing_websites;
drop policy if exists "listing_websites: owner update"
  on public.listing_websites;

create policy "listing_websites: public published or scoped read"
  on public.listing_websites for select
  using (
    is_published = true
    or owner_id = auth.uid()
    or public.is_organization_admin(organization_id)
  );

create policy "listing_websites: owner or org admin insert"
  on public.listing_websites for insert
  with check (
    (owner_id = auth.uid() and organization_id = public.current_organization_id())
    or public.is_organization_admin(organization_id)
  );

create policy "listing_websites: owner or org admin update"
  on public.listing_websites for update
  using (owner_id = auth.uid() or public.is_organization_admin(organization_id))
  with check (
    (owner_id = auth.uid() and organization_id = public.current_organization_id())
    or public.is_organization_admin(organization_id)
  );

comment on function public.is_organization_admin(uuid) is
  'True when the current authenticated user is an owner/admin of the target organization.';

comment on column public.catalog_items.organization_id is
  'Organization/business that owns this booking catalog item.';

comment on column public.integration_credentials.organization_id is
  'Organization/business that owns this integration credential.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0025_saas_tenant_isolation.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0027_realtor_internal_notes.sql
-- ============================================================================

-- Pixel Blaster Booking — private agent preference notes
-- Admin-only notes for realtor preferences, delivery reminders, and workflow
-- gotchas. These are intentionally internal and should not render in the
-- realtor portal or public listing pages.

alter table public.profiles
  add column if not exists internal_notes text;

-- ============================================================================
-- End supabase/bootstrap-migrations/0027_realtor_internal_notes.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0028_organization_email_settings.sql
-- ============================================================================

alter table public.organizations
  add column if not exists email_from_name text,
  add column if not exists reply_to_email text,
  add column if not exists admin_notification_email text;

update public.organizations
set email_from_name = coalesce(email_from_name, name)
where email_from_name is null;

comment on column public.organizations.email_from_name is
  'Display name used on outbound emails. The verified sender address still comes from EMAIL_FROM.';

comment on column public.organizations.reply_to_email is
  'Company inbox used as Reply-To for client-facing emails.';

comment on column public.organizations.admin_notification_email is
  'Company inbox that receives booking and cancellation notifications.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0028_organization_email_settings.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0029_iguide_tenant_isolation.sql
-- ============================================================================

-- ============================================================================
-- iGUIDE tenant isolation
-- ----------------------------------------------------------------------------
-- The main SaaS tenant pass scoped bookings, properties, deliverables, catalog,
-- credentials, and calendars. These two iGUIDE operational tables were still
-- single-business tables, so org admins could see another company's iGUIDE
-- webhook inbox/jobs once a second organization existed.
-- ============================================================================

alter table public.iguide_jobs
  add column if not exists organization_id uuid
    references public.organizations(id) on delete cascade;

update public.iguide_jobs ij
set organization_id = b.organization_id
from public.bookings b
where ij.booking_id = b.id
  and ij.organization_id is null;

update public.iguide_jobs
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.iguide_jobs
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

drop index if exists public.iguide_jobs_iguide_id_key;

create unique index if not exists iguide_jobs_org_iguide_id_key
  on public.iguide_jobs(organization_id, iguide_id);

create index if not exists iguide_jobs_organization_idx
  on public.iguide_jobs(organization_id);

alter table public.iguide_webhook_events
  add column if not exists organization_id uuid
    references public.organizations(id) on delete cascade;

update public.iguide_webhook_events iwe
set organization_id = b.organization_id
from public.bookings b
where iwe.matched_booking_id = b.id
  and iwe.organization_id is null;

update public.iguide_webhook_events
set organization_id = '00000000-0000-0000-0000-000000000001'
where organization_id is null;

alter table public.iguide_webhook_events
  alter column organization_id set default '00000000-0000-0000-0000-000000000001',
  alter column organization_id set not null;

drop index if exists public.iguide_webhook_events_dedupe_key;

create unique index if not exists iguide_webhook_events_org_dedupe_key
  on public.iguide_webhook_events(
    organization_id,
    event_type,
    iguide_id,
    (coalesce(work_order_id, ''))
  );

create index if not exists iguide_webhook_events_organization_idx
  on public.iguide_webhook_events(organization_id);

drop policy if exists "iguide_jobs: admin read" on public.iguide_jobs;
drop policy if exists "iguide_jobs: admin write" on public.iguide_jobs;

create policy "iguide_jobs: org admin read"
  on public.iguide_jobs for select
  using (public.is_organization_admin(organization_id));

create policy "iguide_jobs: org admin write"
  on public.iguide_jobs for all
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

drop policy if exists "iguide_webhook_events: admin read"
  on public.iguide_webhook_events;
drop policy if exists "iguide_webhook_events: admin write"
  on public.iguide_webhook_events;

create policy "iguide_webhook_events: org admin read"
  on public.iguide_webhook_events for select
  using (public.is_organization_admin(organization_id));

create policy "iguide_webhook_events: org admin write"
  on public.iguide_webhook_events for all
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

comment on column public.iguide_jobs.organization_id is
  'Organization/business that owns this iGUIDE job.';

comment on column public.iguide_webhook_events.organization_id is
  'Organization/business that owns this iGUIDE webhook event.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0029_iguide_tenant_isolation.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0030_assistant_action_logs.sql
-- ============================================================================

-- ============================================================================
-- Pixel Assistant action audit log
-- ----------------------------------------------------------------------------
-- Confirmed assistant actions can now change bookings, pricing, availability,
-- and realtor memory. Keep a tenant-scoped record of what an admin approved.
-- ============================================================================

create table if not exists public.assistant_action_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  actor_profile_id uuid
    references public.profiles(id) on delete set null,
  action_type text not null,
  target_booking_id uuid
    references public.bookings(id) on delete set null,
  target_realtor_id uuid
    references public.profiles(id) on delete set null,
  label text not null default '',
  details text not null default '',
  payload jsonb not null default '{}'::jsonb,
  result_status text not null
    check (result_status in ('success', 'failed')),
  result_message text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists assistant_action_logs_org_created_idx
  on public.assistant_action_logs(organization_id, created_at desc);

create index if not exists assistant_action_logs_actor_idx
  on public.assistant_action_logs(actor_profile_id, created_at desc);

create index if not exists assistant_action_logs_booking_idx
  on public.assistant_action_logs(target_booking_id, created_at desc);

alter table public.assistant_action_logs enable row level security;

drop policy if exists "assistant_action_logs: org admin read"
  on public.assistant_action_logs;
drop policy if exists "assistant_action_logs: org admin insert"
  on public.assistant_action_logs;

create policy "assistant_action_logs: org admin read"
  on public.assistant_action_logs for select
  using (public.is_organization_admin(organization_id));

create policy "assistant_action_logs: org admin insert"
  on public.assistant_action_logs for insert
  with check (public.is_organization_admin(organization_id));

comment on table public.assistant_action_logs is
  'Tenant-scoped audit history of confirmed Pixel Assistant actions.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0030_assistant_action_logs.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0031_assistant_action_undo.sql
-- ============================================================================

-- ============================================================================
-- Pixel Assistant undo support
-- ----------------------------------------------------------------------------
-- Store enough before-state for confirmed assistant actions to be reversed.
-- Existing log rows remain valid; only new reversible actions get undo payloads.
-- ============================================================================

alter table public.assistant_action_logs
  add column if not exists undo_payload jsonb,
  add column if not exists undone_at timestamptz,
  add column if not exists undone_by uuid
    references public.profiles(id) on delete set null,
  add column if not exists undo_result_message text;

create index if not exists assistant_action_logs_undone_idx
  on public.assistant_action_logs(organization_id, undone_at)
  where undo_payload is not null;

comment on column public.assistant_action_logs.undo_payload is
  'Reversible before-state for assistant actions that support undo.';

comment on column public.assistant_action_logs.undone_at is
  'Timestamp when this assistant action was reversed, if applicable.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0031_assistant_action_undo.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0032_realtor_ai_memory.sql
-- ============================================================================

-- ============================================================================
-- Structured realtor memory
-- ----------------------------------------------------------------------------
-- Keep admin-controlled client preferences in a structured JSON object so the
-- booking concierge, daily brief, and Pixel Assistant can use them safely.
-- The column lives on profiles, so existing tenant-scoped profile RLS applies.
-- ============================================================================

alter table public.profiles
  add column if not exists ai_memory jsonb not null default '{}'::jsonb;

comment on column public.profiles.ai_memory is
  'Admin-managed structured realtor preferences used by AI booking and workflow assistants.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0032_realtor_ai_memory.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0033_ai_operator_guardrails.sql
-- ============================================================================

-- ============================================================================
-- AI operator guardrails
-- ----------------------------------------------------------------------------
-- Before Telegram/AI can safely act on bookings, the app needs:
--   - transactional booking acceptance for the core request -> booking write
--   - explicit notification delivery state
--   - a secure Telegram identity mapping table
-- Existing assistant_action_logs already records approved assistant actions.
-- ============================================================================

alter table public.booking_notifications
  add column if not exists status text not null default 'sent',
  add column if not exists provider_message_id text,
  add column if not exists error text,
  add column if not exists metadata jsonb not null default '{}'::jsonb;

alter table public.booking_notifications
  drop constraint if exists booking_notifications_status_check;

alter table public.booking_notifications
  add constraint booking_notifications_status_check
  check (status in ('sent', 'skipped', 'failed'));

create index if not exists booking_notifications_status_idx
  on public.booking_notifications(status, sent_at desc);

create table if not exists public.telegram_connections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  profile_id uuid not null
    references public.profiles(id) on delete cascade,
  telegram_chat_id bigint,
  telegram_user_id bigint,
  username text,
  first_name text,
  last_name text,
  connect_token_hash text,
  token_expires_at timestamptz,
  connected_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists telegram_connections_active_profile_idx
  on public.telegram_connections(organization_id, profile_id)
  where revoked_at is null;

create unique index if not exists telegram_connections_active_chat_idx
  on public.telegram_connections(telegram_chat_id)
  where telegram_chat_id is not null and revoked_at is null;

create index if not exists telegram_connections_org_idx
  on public.telegram_connections(organization_id, connected_at desc);

drop trigger if exists telegram_connections_set_updated_at
  on public.telegram_connections;
create trigger telegram_connections_set_updated_at
  before update on public.telegram_connections
  for each row execute function public.set_updated_at();

alter table public.telegram_connections enable row level security;

grant select, insert, update, delete on public.telegram_connections to authenticated;

drop policy if exists "telegram_connections: owner read"
  on public.telegram_connections;
drop policy if exists "telegram_connections: org admin all"
  on public.telegram_connections;

create policy "telegram_connections: owner read"
  on public.telegram_connections for select
  using (
    profile_id = auth.uid()
    or public.is_organization_admin(organization_id)
  );

create policy "telegram_connections: org admin all"
  on public.telegram_connections for all
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

create or replace function public.create_booking_from_request(
  p_organization_id uuid,
  p_request_id uuid,
  p_owner_id uuid,
  p_scheduled_at timestamptz,
  p_scheduled_ends_at timestamptz
)
returns uuid
language plpgsql
as $$
declare
  req public.booking_requests%rowtype;
  new_property_id uuid;
  new_booking_id uuid;
begin
  select *
    into req
    from public.booking_requests
    where id = p_request_id
      and organization_id = p_organization_id
    for update;

  if not found then
    raise exception 'Booking request not found'
      using errcode = 'P0002';
  end if;

  if req.status = 'accepted' then
    raise exception 'Booking request already accepted'
      using errcode = 'P0001';
  end if;

  update public.profiles
    set organization_id = p_organization_id,
        full_name = req.contact_name,
        phone = req.contact_phone,
        brokerage = req.brokerage
    where id = p_owner_id;

  insert into public.properties (
    organization_id,
    owner_id,
    street_address,
    city,
    province,
    postal_code
  ) values (
    p_organization_id,
    p_owner_id,
    req.street_address,
    req.city,
    coalesce(req.province, 'ON'),
    req.postal_code
  )
  returning id into new_property_id;

  insert into public.bookings (
    organization_id,
    property_id,
    owner_id,
    status,
    scheduled_at,
    scheduled_ends_at,
    services,
    add_ons,
    square_footage,
    client_notes
  ) values (
    p_organization_id,
    new_property_id,
    p_owner_id,
    'confirmed',
    p_scheduled_at,
    p_scheduled_ends_at,
    req.services,
    req.add_ons,
    req.square_footage,
    req.notes
  )
  returning id into new_booking_id;

  update public.booking_requests
    set status = 'accepted',
        booking_id = new_booking_id
    where id = p_request_id
      and organization_id = p_organization_id;

  return new_booking_id;
end;
$$;

revoke all on function public.create_booking_from_request(
  uuid,
  uuid,
  uuid,
  timestamptz,
  timestamptz
) from public, anon, authenticated;

grant execute on function public.create_booking_from_request(
  uuid,
  uuid,
  uuid,
  timestamptz,
  timestamptz
) to service_role;

comment on table public.telegram_connections is
  'Tenant-scoped mapping between a photographer profile and their Telegram chat.';

comment on function public.create_booking_from_request(uuid, uuid, uuid, timestamptz, timestamptz) is
  'Atomically promotes a booking_request into property + confirmed booking + accepted request link.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0033_ai_operator_guardrails.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0034_realtor_alternate_phones.sql
-- ============================================================================

-- Allow a realtor profile to match more than one phone number.
alter table public.profiles
  add column if not exists alternate_phones text[] not null default '{}';

comment on column public.profiles.alternate_phones is
  'Additional phone numbers that can identify this realtor during public booking lookup.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0034_realtor_alternate_phones.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0035_realtor_archive.sql
-- ============================================================================

-- ============================================================================
-- Realtor archive / remove from active list
-- ----------------------------------------------------------------------------
-- Keep booking, property, listing, and delivery history intact while letting an
-- organization remove a realtor from active admin lists and portal access.
-- ============================================================================

alter table public.profiles
  add column if not exists archived_at timestamptz;

create index if not exists profiles_org_role_active_idx
  on public.profiles(organization_id, role, full_name, email)
  where archived_at is null;

comment on column public.profiles.archived_at is
  'Soft-delete marker for realtor profiles removed from active use. Historical bookings remain attached.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0035_realtor_archive.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0036_organization_booking_hero_media.sql
-- ============================================================================

alter table public.organizations
  add column if not exists booking_hero_image_url text,
  add column if not exists booking_hero_secondary_image_url text;

comment on column public.organizations.booking_hero_image_url is
  'Primary visual used in the public booking page hero.';

comment on column public.organizations.booking_hero_secondary_image_url is
  'Secondary visual used in the public booking page hero.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0036_organization_booking_hero_media.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0037_allow_admin_overlap.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 37: allow intentional admin double-booking
-- ----------------------------------------------------------------------------
-- The Phase 13 exclusion constraint rejected ANY overlapping active bookings
-- at the database level. In practice the photographer intentionally overlaps
-- shoots (e.g. books over the tail of a job that won't use its full slot), so
-- the hard constraint blocks a legitimate workflow.
--
-- Overlap protection for realtor-facing flows is unchanged: the public
-- booking flow only offers slots the availability engine says are free, and
-- both the public flow and the self-serve manage page re-check for conflicts
-- in application code before writing. Dropping the constraint only removes
-- the atomic backstop (a sub-second race between two simultaneous public
-- submissions), which is an accepted trade-off for admin flexibility.
-- ============================================================================

alter table public.bookings
  drop constraint if exists bookings_active_schedule_no_overlap;

-- ============================================================================
-- End supabase/bootstrap-migrations/0037_allow_admin_overlap.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0038_invoice_timing.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 38: invoice timing setting
-- ----------------------------------------------------------------------------
-- The photographer bills after a job is delivered, so the QuickBooks payment
-- link is emailed automatically with the "media ready" email by default.
-- Some companies prefer collecting up front, so the timing can be switched to
-- "at booking" — the invoice is then created when the public booking lands
-- and the payment link rides along in the confirmation email.
--
-- Billing stays best-effort everywhere: if QuickBooks is not connected or
-- invoice creation fails, booking and delivery emails go out unchanged.
-- ============================================================================

alter table public.organizations
  add column if not exists invoice_timing text not null default 'on_delivery'
    check (invoice_timing in ('on_delivery', 'at_booking'));

comment on column public.organizations.invoice_timing is
  'When the QuickBooks invoice payment link is emailed automatically: after media delivery (default) or as soon as the booking is made.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0038_invoice_timing.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0039_booking_reminders.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — Phase 39: day-before shoot reminders
-- ----------------------------------------------------------------------------
-- Realtors too often forget the shoot is happening and the property isn't
-- photo-ready (or accessible) when the photographer shows up. A daily Vercel
-- cron (/api/cron/reminders) emails every realtor whose shoot lands on
-- tomorrow's calendar date in the business timezone.
--
-- `reminder_sent_at` is the idempotency stamp: null means "not reminded yet",
-- and the cron only ever picks up rows where it is null, so retries and
-- overlapping runs can't double-email anyone.
-- ============================================================================

alter table public.bookings
  add column if not exists reminder_sent_at timestamptz;

comment on column public.bookings.reminder_sent_at is
  'When the day-before shoot reminder email was sent. Null = not yet sent; the reminders cron only considers null rows.';

-- Partial index matching the cron query shape (pending reminders scanned by
-- shoot time). Indexing reminder_sent_at alone would be near-useless — it is
-- null for almost every row — so index scheduled_at over the pending subset.
create index if not exists bookings_reminder_pending_idx
  on public.bookings (scheduled_at)
  where reminder_sent_at is null;

-- ============================================================================
-- End supabase/bootstrap-migrations/0039_booking_reminders.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0040_external_calendar_sources.sql
-- ============================================================================

-- ============================================================================
-- External calendar sources
-- ----------------------------------------------------------------------------
-- Keep the existing Google Calendar OAuth connection as the write target for
-- Pixel Blaster bookings, while allowing additional shared calendars to show
-- in the admin calendar and/or block public booking availability.
-- ============================================================================

alter table public.google_calendar_connection
  add column if not exists display_name text,
  add column if not exists source_type text not null default 'primary'
    check (source_type in ('primary', 'external')),
  add column if not exists show_on_admin_calendar boolean not null default true,
  add column if not exists block_availability boolean not null default true,
  add column if not exists write_bookings boolean not null default true;

update public.google_calendar_connection
set
  display_name = coalesce(display_name, 'Main booking calendar'),
  source_type = coalesce(source_type, 'primary'),
  show_on_admin_calendar = coalesce(show_on_admin_calendar, true),
  block_availability = coalesce(block_availability, true),
  write_bookings = coalesce(write_bookings, true);

drop index if exists public.google_calendar_connection_org_idx;

create unique index if not exists google_calendar_connection_org_calendar_idx
  on public.google_calendar_connection(organization_id, calendar_id);

create unique index if not exists google_calendar_connection_write_target_idx
  on public.google_calendar_connection(organization_id)
  where write_bookings is true;

create index if not exists google_calendar_connection_admin_sources_idx
  on public.google_calendar_connection(organization_id, show_on_admin_calendar);

create index if not exists google_calendar_connection_block_sources_idx
  on public.google_calendar_connection(organization_id, block_availability);

comment on column public.google_calendar_connection.display_name is
  'Human label for this calendar source in admin UI.';

comment on column public.google_calendar_connection.show_on_admin_calendar is
  'Whether events from this source are rendered in /admin/calendar.';

comment on column public.google_calendar_connection.block_availability is
  'Whether busy windows from this source remove public booking slots.';

comment on column public.google_calendar_connection.write_bookings is
  'The one source per organization where newly created Pixel Blaster bookings are written.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0040_external_calendar_sources.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/0041_calendar_source_colours.sql
-- ============================================================================

-- Calendar source colours for the Apple Calendar-style admin sidebar.

alter table public.google_calendar_connection
  add column if not exists source_color text not null default '#2f80b7'
    check (source_color ~ '^#[0-9A-Fa-f]{6}$');

update public.google_calendar_connection
set source_color = case
  when write_bookings is true then '#3f7356'
  else coalesce(source_color, '#2f80b7')
end;

comment on column public.google_calendar_connection.source_color is
  'Hex colour used for this Google Calendar source in admin calendar views.';

-- ============================================================================
-- End supabase/bootstrap-migrations/0041_calendar_source_colours.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/20260611175858_autoenhance_booking_workflow.sql
-- ============================================================================

-- ============================================================================
-- Autoenhance booking workflow
-- ----------------------------------------------------------------------------
-- Tracks Autoenhance orders created from a booking, then records which finished
-- images have been pushed into the linked iGUIDE gallery. This lets the admin
-- page resume after a refresh and keeps the future background worker path
-- idempotent.
-- ============================================================================

create table if not exists public.autoenhance_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  booking_id uuid not null
    references public.bookings(id) on delete cascade,
  property_id uuid not null
    references public.properties(id) on delete cascade,
  order_id text not null,
  order_name text not null,
  upload_mode text not null default 'hdr'
    check (upload_mode in ('hdr', 'single')),
  status text not null default 'uploading',
  process_status text,
  brackets_per_image integer not null default 3,
  settings jsonb not null default '{}'::jsonb,
  bracket_ids text[] not null default '{}',
  uploaded_image_ids text[] not null default '{}',
  finished_image_ids text[] not null default '{}',
  iguide_portal_id text,
  iguide_uploaded_image_ids text[] not null default '{}',
  iguide_failed_image_ids text[] not null default '{}',
  last_iguide_push_at timestamptz,
  last_error text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists autoenhance_batches_org_order_key
  on public.autoenhance_batches(organization_id, order_id);

create index if not exists autoenhance_batches_booking_idx
  on public.autoenhance_batches(booking_id, created_at desc);

create index if not exists autoenhance_batches_org_status_idx
  on public.autoenhance_batches(organization_id, status);

drop trigger if exists autoenhance_batches_set_updated_at
  on public.autoenhance_batches;
create trigger autoenhance_batches_set_updated_at
  before update on public.autoenhance_batches
  for each row execute function public.set_updated_at();

alter table public.autoenhance_batches enable row level security;

drop policy if exists "autoenhance_batches: org admin read"
  on public.autoenhance_batches;
create policy "autoenhance_batches: org admin read"
  on public.autoenhance_batches for select
  using (public.is_organization_admin(organization_id));

drop policy if exists "autoenhance_batches: org admin write"
  on public.autoenhance_batches;
create policy "autoenhance_batches: org admin write"
  on public.autoenhance_batches for all
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

create table if not exists public.autoenhance_iguide_uploads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references public.organizations(id) on delete cascade,
  batch_id uuid not null
    references public.autoenhance_batches(id) on delete cascade,
  booking_id uuid not null
    references public.bookings(id) on delete cascade,
  iguide_portal_id text not null,
  autoenhance_image_id text not null,
  filename text not null,
  status text not null default 'pending'
    check (status in ('pending', 'uploaded', 'failed')),
  iguide_asset_name text,
  iguide_job_id text,
  process_complete boolean,
  warning text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists autoenhance_iguide_uploads_image_key
  on public.autoenhance_iguide_uploads(
    organization_id,
    batch_id,
    iguide_portal_id,
    autoenhance_image_id
  );

create index if not exists autoenhance_iguide_uploads_booking_idx
  on public.autoenhance_iguide_uploads(booking_id, created_at desc);

drop trigger if exists autoenhance_iguide_uploads_set_updated_at
  on public.autoenhance_iguide_uploads;
create trigger autoenhance_iguide_uploads_set_updated_at
  before update on public.autoenhance_iguide_uploads
  for each row execute function public.set_updated_at();

alter table public.autoenhance_iguide_uploads enable row level security;

drop policy if exists "autoenhance_iguide_uploads: org admin read"
  on public.autoenhance_iguide_uploads;
create policy "autoenhance_iguide_uploads: org admin read"
  on public.autoenhance_iguide_uploads for select
  using (public.is_organization_admin(organization_id));

drop policy if exists "autoenhance_iguide_uploads: org admin write"
  on public.autoenhance_iguide_uploads;
create policy "autoenhance_iguide_uploads: org admin write"
  on public.autoenhance_iguide_uploads for all
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

comment on table public.autoenhance_batches is
  'Autoenhance orders created from booking media uploads.';

comment on table public.autoenhance_iguide_uploads is
  'Per-photo Autoenhance-to-iGUIDE upload attempts for idempotency and diagnostics.';

-- ============================================================================
-- End supabase/bootstrap-migrations/20260611175858_autoenhance_booking_workflow.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/20260709193816_booking_schedule_race_guard.sql
-- ============================================================================

-- Keep public/realtor booking writes race-safe while preserving the admin's
-- deliberate ability to overlap shoots. Migration 0037 removed the exclusion
-- constraint globally, which also removed the atomic protection from two
-- simultaneous public submissions.

alter table public.bookings
  add column if not exists allow_schedule_overlap boolean not null default false;

-- Preserve any deliberate overlaps that already exist, so ordinary status
-- changes on those bookings do not fail after the trigger is installed.
update public.bookings booking
set allow_schedule_overlap = true
where booking.status in ('requested', 'confirmed', 'shot', 'editing', 'delivered')
  and booking.scheduled_at is not null
  and booking.scheduled_ends_at is not null
  and exists (
    select 1
    from public.bookings other
    where other.organization_id = booking.organization_id
      and other.id <> booking.id
      and other.status in (
        'requested', 'confirmed', 'shot', 'editing', 'delivered'
      )
      and other.scheduled_at is not null
      and other.scheduled_ends_at is not null
      and pg_catalog.tstzrange(
        other.scheduled_at,
        other.scheduled_ends_at,
        '[)'
      ) && pg_catalog.tstzrange(
        booking.scheduled_at,
        booking.scheduled_ends_at,
        '[)'
      )
  );

create or replace function public.guard_booking_schedule_overlap()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('requested', 'confirmed', 'shot', 'editing', 'delivered')
     and new.scheduled_at is not null
     and new.scheduled_ends_at is not null then
    -- Serialize schedule writes per tenant so the check and write are atomic,
    -- including across separate Vercel/serverless invocations.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(new.organization_id::text, 0)
    );

    if not new.allow_schedule_overlap and exists (
      select 1
      from public.bookings existing
      where existing.organization_id = new.organization_id
        and existing.id <> new.id
        and existing.status in (
          'requested', 'confirmed', 'shot', 'editing', 'delivered'
        )
        and existing.scheduled_at is not null
        and existing.scheduled_ends_at is not null
        and pg_catalog.tstzrange(
          existing.scheduled_at,
          existing.scheduled_ends_at,
          '[)'
        ) && pg_catalog.tstzrange(
          new.scheduled_at,
          new.scheduled_ends_at,
          '[)'
        )
    ) then
      raise exception 'Booking overlaps an active booking'
        using errcode = '23P01';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists bookings_schedule_overlap_guard on public.bookings;
create trigger bookings_schedule_overlap_guard
before insert or update of
  organization_id,
  status,
  scheduled_at,
  scheduled_ends_at,
  allow_schedule_overlap
on public.bookings
for each row execute function public.guard_booking_schedule_overlap();

revoke all on function public.guard_booking_schedule_overlap()
  from public, anon, authenticated;

-- A realtor writing through the authenticated API can never opt into the
-- admin-only overlap escape hatch. Organization admins retain that ability.
drop policy if exists "bookings: owner or org admin insert" on public.bookings;
create policy "bookings: owner or org admin insert"
  on public.bookings for insert
  to authenticated
  with check (
    (
      owner_id = (select auth.uid())
      and organization_id = public.current_organization_id()
      and allow_schedule_overlap = false
    )
    or public.is_organization_admin(organization_id)
  );

comment on column public.bookings.allow_schedule_overlap is
  'Admin-only escape hatch for an intentional overlap. Public writes remain serialized and overlap-checked by trigger.';

comment on function public.guard_booking_schedule_overlap() is
  'Serializes schedule writes per organization and rejects overlapping non-admin bookings atomically.';

-- ============================================================================
-- End supabase/bootstrap-migrations/20260709193816_booking_schedule_race_guard.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/20260709200031_database_security_and_indexes.sql
-- ============================================================================

-- Security-advisor cleanup for helper functions. Every referenced relation is
-- schema-qualified, so an empty search_path removes object-shadowing risk.
alter function public.set_updated_at() set search_path = '';
alter function public.handle_new_auth_user() set search_path = '';
alter function public.is_admin() set search_path = '';
alter function public.current_organization_id() set search_path = '';
alter function public.is_organization_admin(uuid) set search_path = '';
alter function public.create_booking_from_request(
  uuid,
  uuid,
  uuid,
  timestamptz,
  timestamptz
) set search_path = '';

-- The old exclusion constraint installed btree_gist in the public API schema.
-- Keep the extension available, but move its objects out of the exposed schema.
create schema if not exists extensions;
do $$
declare
  extension_schema name;
begin
  select ns.nspname
    into extension_schema
    from pg_catalog.pg_extension ext
    join pg_catalog.pg_namespace ns
      on ns.oid = ext.extnamespace
    where ext.extname = 'btree_gist';

  if extension_schema is not null and extension_schema <> 'extensions' then
    alter extension btree_gist set schema extensions;
  end if;
end;
$$;

-- Trigger helpers do not need to be callable through PostgREST. The legacy
-- is_admin helper remains available only to authenticated users because a few
-- older RLS policies still reference it.
revoke all on function public.set_updated_at()
  from public, anon, authenticated;
revoke all on function public.handle_new_auth_user()
  from public, anon, authenticated;
revoke all on function public.is_admin()
  from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated;

-- Index foreign-key columns used by tenant dashboards and cleanup jobs. These
-- are small, mechanical indexes identified by the database performance advisor.
create index if not exists assistant_action_logs_target_realtor_idx
  on public.assistant_action_logs(target_realtor_id);
create index if not exists assistant_action_logs_undone_by_idx
  on public.assistant_action_logs(undone_by);
create index if not exists autoenhance_batches_created_by_idx
  on public.autoenhance_batches(created_by);
create index if not exists autoenhance_batches_property_idx
  on public.autoenhance_batches(property_id);
create index if not exists autoenhance_iguide_uploads_batch_idx
  on public.autoenhance_iguide_uploads(batch_id);
create index if not exists booking_line_items_catalog_item_idx
  on public.booking_line_items(catalog_item_id);
create index if not exists booking_requests_booking_idx
  on public.booking_requests(booking_id);
create index if not exists google_calendar_connection_connected_by_idx
  on public.google_calendar_connection(connected_by);
create index if not exists iguide_jobs_property_idx
  on public.iguide_jobs(property_id);
create index if not exists iguide_webhook_events_matched_booking_idx
  on public.iguide_webhook_events(matched_booking_id);
create index if not exists integration_credentials_updated_by_idx
  on public.integration_credentials(updated_by);
create index if not exists listing_websites_booking_idx
  on public.listing_websites(booking_id);
create index if not exists organization_members_profile_idx
  on public.organization_members(profile_id);
create index if not exists quickbooks_connection_connected_by_idx
  on public.quickbooks_connection(connected_by);
create index if not exists service_prices_updated_by_idx
  on public.service_prices(updated_by);
create index if not exists telegram_connections_profile_idx
  on public.telegram_connections(profile_id);

-- ============================================================================
-- End supabase/bootstrap-migrations/20260709200031_database_security_and_indexes.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/20260710142242_push_notifications.sql
-- ============================================================================

-- One row per browser/device that an authenticated admin explicitly allows to
-- receive app notifications. Endpoints and encryption keys are secrets: the
-- browser may manage only its own rows, and the service role handles sends.
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_organization_idx
  on public.push_subscriptions(organization_id);
create index if not exists push_subscriptions_profile_idx
  on public.push_subscriptions(profile_id);

drop trigger if exists push_subscriptions_set_updated_at
  on public.push_subscriptions;
create trigger push_subscriptions_set_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

alter table public.push_subscriptions enable row level security;

revoke all on table public.push_subscriptions
  from public, anon, authenticated;
grant select, insert, update, delete on table public.push_subscriptions
  to authenticated;
grant all on table public.push_subscriptions to service_role;

drop policy if exists "push_subscriptions: owner read"
  on public.push_subscriptions;
create policy "push_subscriptions: owner read"
  on public.push_subscriptions
  for select
  to authenticated
  using (
    (select auth.uid()) is not null
    and profile_id = (select auth.uid())
    and organization_id = public.current_organization_id()
  );

drop policy if exists "push_subscriptions: owner insert"
  on public.push_subscriptions;
create policy "push_subscriptions: owner insert"
  on public.push_subscriptions
  for insert
  to authenticated
  with check (
    (select auth.uid()) is not null
    and profile_id = (select auth.uid())
    and organization_id = public.current_organization_id()
    and public.is_organization_admin(organization_id)
  );

drop policy if exists "push_subscriptions: owner update"
  on public.push_subscriptions;
create policy "push_subscriptions: owner update"
  on public.push_subscriptions
  for update
  to authenticated
  using (
    profile_id = (select auth.uid())
    and organization_id = public.current_organization_id()
  )
  with check (
    profile_id = (select auth.uid())
    and organization_id = public.current_organization_id()
    and public.is_organization_admin(organization_id)
  );

drop policy if exists "push_subscriptions: owner delete"
  on public.push_subscriptions;
create policy "push_subscriptions: owner delete"
  on public.push_subscriptions
  for delete
  to authenticated
  using (
    profile_id = (select auth.uid())
    and organization_id = public.current_organization_id()
  );

comment on table public.push_subscriptions is
  'Tenant-scoped Web Push endpoints for admins who enabled app notifications.';

-- ============================================================================
-- End supabase/bootstrap-migrations/20260710142242_push_notifications.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/bootstrap-migrations/20260710153500_harden_push_subscription_grants.sql
-- ============================================================================

-- Supabase projects can grant broad table privileges through default
-- privileges. Keep browser clients to the four operations covered by RLS.
revoke all on table public.push_subscriptions from authenticated;
grant select, insert, update, delete on table public.push_subscriptions
  to authenticated;

-- ============================================================================
-- End supabase/bootstrap-migrations/20260710153500_harden_push_subscription_grants.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260716141227_catalog_merchandising_columns.sql
-- ============================================================================

-- ============================================================================
-- Pixel Blaster Booking — catalog merchandising columns (recovery)
--
-- Adds lightweight sales guidance to the catalog so the booking flow can steer
-- realtors toward the best-fit package without hard-coding marketing labels in
-- React components. This originally used the same 0012 version prefix as the
-- integration-credentials migration and was never applied to production. The
-- timestamped version repairs that history collision without replaying older
-- migrations. Every schema change and data default is safe to rerun.
-- ============================================================================

-- Fail quickly rather than queue behind a long transaction and block requests.
set lock_timeout = '5s';

alter table public.catalog_items
  add column if not exists badge text,
  add column if not exists highlight boolean not null default false,
  add column if not exists ideal_for text;

update public.catalog_items
set badge = 'Essential',
    highlight = false,
    ideal_for = 'Photos + iGUIDE basics for standard listings'
where slug = 'blue_print'
  and organization_id = '00000000-0000-0000-0000-000000000001'
  and badge is null
  and ideal_for is null
  and highlight = false;

update public.catalog_items
set badge = 'Most popular',
    highlight = true,
    ideal_for = 'Realtors who want photos, drone, reels, and iGUIDE in one package'
where slug = 'social_media_special'
  and organization_id = '00000000-0000-0000-0000-000000000001'
  and badge is null
  and ideal_for is null
  and highlight = false;

update public.catalog_items
set badge = 'Best value',
    highlight = true,
    ideal_for = 'Listings that need stronger video/social coverage'
where slug = 'social_media_plus'
  and organization_id = '00000000-0000-0000-0000-000000000001'
  and badge is null
  and ideal_for is null
  and highlight = false;

update public.catalog_items
set badge = 'Luxury',
    highlight = false,
    ideal_for = 'High-end listings that need the full media push'
where slug = 'ultimate'
  and organization_id = '00000000-0000-0000-0000-000000000001'
  and badge is null
  and ideal_for is null
  and highlight = false;

-- PostgREST normally reloads after DDL, but notify explicitly so the pricing
-- server action can write the new fields immediately after this migration.
notify pgrst, 'reload schema';

-- ============================================================================
-- End supabase/migrations/20260716141227_catalog_merchandising_columns.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260716183000_emergency_tenant_authorization_hardening.sql
-- ============================================================================

-- Emergency tenant authorization hardening.
--
-- This migration closes two release-blocking SaaS isolation defects:
-- 1. authenticated browser clients could change privileged profile fields;
-- 2. legacy global is_admin() policies crossed organization boundaries.

create or replace function public.prevent_profile_authorization_self_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null
     and (
       old.role is distinct from new.role
       or old.organization_id is distinct from new.organization_id
       or old.email is distinct from new.email
       or old.archived_at is distinct from new.archived_at
     ) then
    raise exception 'Profile authorization fields cannot be changed'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.prevent_profile_authorization_self_change()
  from public, anon, authenticated;

drop trigger if exists profiles_prevent_authorization_self_change
  on public.profiles;
create trigger profiles_prevent_authorization_self_change
  before update of role, organization_id, email, archived_at
  on public.profiles
  for each row execute function public.prevent_profile_authorization_self_change();

-- Browser RLS authority requires all three facts to agree: the caller has an
-- unarchived profile, that profile's active organization matches the target,
-- and a privileged membership exists in that same organization.
create or replace function public.is_organization_admin(target_org_id uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
      from public.profiles p
      join public.organization_members om
        on om.profile_id = p.id
       and om.organization_id = p.organization_id
     where p.id = (select auth.uid())
       and p.organization_id = target_org_id
       and p.archived_at is null
       and om.role in ('owner', 'admin')
  );
$$;

revoke all on function public.is_organization_admin(uuid)
  from public, anon;
grant execute on function public.is_organization_admin(uuid)
  to authenticated;

-- organization_members represents the active organization selected on profiles.
-- Enforce that invariant for service-role and browser writes alike. The lock
-- closes the gap between validating existing rows and installing the trigger.
lock table public.organization_members in share row exclusive mode;

do $$
begin
  if exists (
    select 1
      from public.organization_members om
      left join public.profiles p on p.id = om.profile_id
     where p.id is null
        or p.organization_id is distinct from om.organization_id
  ) then
    raise exception 'Existing organization membership does not match profile organization'
      using errcode = '23514';
  end if;
end;
$$;

create or replace function public.enforce_membership_organization_match()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
      from public.profiles p
     where p.id = new.profile_id
       and p.organization_id = new.organization_id
  ) then
    raise exception 'Membership organization must match profile organization'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_membership_organization_match()
  from public, anon, authenticated;

drop trigger if exists organization_members_enforce_profile_organization
  on public.organization_members;
create trigger organization_members_enforce_profile_organization
  before insert or update of organization_id, profile_id
  on public.organization_members
  for each row execute function public.enforce_membership_organization_match();

-- Organizations are visible and editable only inside the caller's membership.
-- Platform-wide creation/listing continues through server-only service-role code.
drop policy if exists "organizations: admin read" on public.organizations;
drop policy if exists "organizations: admin write" on public.organizations;
drop policy if exists "organizations: org admin read" on public.organizations;
drop policy if exists "organizations: org admin update" on public.organizations;

create policy "organizations: org admin read"
  on public.organizations for select
  to authenticated
  using (public.is_organization_admin(id));

create policy "organizations: org admin update"
  on public.organizations for update
  to authenticated
  using (public.is_organization_admin(id))
  with check (public.is_organization_admin(id));

-- Membership reads stay available to the member and that organization's
-- administrators. Writes can only target an organization the caller already
-- administers, preventing creation of a membership in another tenant.
drop policy if exists "organization_members: self or admin read"
  on public.organization_members;
drop policy if exists "organization_members: admin write"
  on public.organization_members;
drop policy if exists "organization_members: self or org admin read"
  on public.organization_members;
drop policy if exists "organization_members: org admin insert"
  on public.organization_members;
drop policy if exists "organization_members: org admin update"
  on public.organization_members;
drop policy if exists "organization_members: org admin delete"
  on public.organization_members;

create policy "organization_members: self or org admin read"
  on public.organization_members for select
  to authenticated
  using (
    profile_id = (select auth.uid())
    or public.is_organization_admin(organization_id)
  );

create policy "organization_members: org admin insert"
  on public.organization_members for insert
  to authenticated
  with check (public.is_organization_admin(organization_id));

create policy "organization_members: org admin update"
  on public.organization_members for update
  to authenticated
  using (public.is_organization_admin(organization_id))
  with check (public.is_organization_admin(organization_id));

create policy "organization_members: org admin delete"
  on public.organization_members for delete
  to authenticated
  using (public.is_organization_admin(organization_id));

-- These tables contain OAuth tokens, provider API credentials, or notification
-- recipient PII. Runtime management already goes through requireAdmin() plus the
-- service-role client, so authenticated browser clients need no direct policy.
drop policy if exists "google_calendar_connection: admin read"
  on public.google_calendar_connection;
drop policy if exists "google_calendar_connection: admin write"
  on public.google_calendar_connection;

drop policy if exists "booking_notifications_admin_all"
  on public.booking_notifications;

drop policy if exists "integration_credentials: admin read"
  on public.integration_credentials;
drop policy if exists "integration_credentials: admin write"
  on public.integration_credentials;
drop policy if exists "integration_credentials: org admin read"
  on public.integration_credentials;
drop policy if exists "integration_credentials: org admin write"
  on public.integration_credentials;

drop policy if exists "quickbooks_connection: admin read"
  on public.quickbooks_connection;
drop policy if exists "quickbooks_connection: admin write"
  on public.quickbooks_connection;
drop policy if exists "quickbooks_connection: org admin read"
  on public.quickbooks_connection;
drop policy if exists "quickbooks_connection: org admin write"
  on public.quickbooks_connection;

-- No remaining policy depends on the legacy global helper. Keep it unavailable
-- through PostgREST so tenant users cannot invoke a platform-wide role oracle.
revoke all on function public.is_admin()
  from public, anon, authenticated;

-- ============================================================================
-- End supabase/migrations/20260716183000_emergency_tenant_authorization_hardening.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260716210000_tenant_scope_deliverable_external_ids.sql
-- ============================================================================

-- Tenant-scope provider identities stored on deliverables.
-- A provider may reuse the same external ID in two unrelated accounts; those
-- rows must not conflict across organizations.

alter table public.deliverables
  add column if not exists organization_id uuid
  references public.organizations(id) on delete cascade;

-- Keep the backfill, validation, trigger installation, and constraint swap in
-- one migration transaction without a concurrent-write gap.
lock table public.deliverables in share row exclusive mode;

update public.deliverables d
set organization_id = b.organization_id
from public.bookings b
where b.id = d.booking_id
  and d.organization_id is distinct from b.organization_id;

do $$
begin
  if exists (
    select 1
    from public.deliverables d
    left join public.bookings b on b.id = d.booking_id
    left join public.properties p on p.id = d.property_id
    where b.id is null
       or p.id is null
       or b.property_id is distinct from d.property_id
       or b.organization_id is distinct from p.organization_id
       or d.organization_id is distinct from b.organization_id
  ) then
    raise exception 'Cannot tenant-scope deliverables: booking/property organization mismatch exists';
  end if;
end;
$$;

create or replace function public.set_deliverable_organization()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  booking_organization_id uuid;
  booking_property_id uuid;
  property_organization_id uuid;
begin
  select b.organization_id, b.property_id
    into booking_organization_id, booking_property_id
  from public.bookings b
  where b.id = new.booking_id;

  select p.organization_id
    into property_organization_id
  from public.properties p
  where p.id = new.property_id;

  if booking_organization_id is null or property_organization_id is null then
    raise exception 'Deliverable booking and property must exist';
  end if;

  if new.property_id is distinct from booking_property_id then
    raise exception 'Deliverable property must match its booking property';
  end if;

  if booking_organization_id is distinct from property_organization_id then
    raise exception 'Deliverable booking and property must belong to the same organization';
  end if;

  if new.organization_id is null then
    new.organization_id := booking_organization_id;
  elsif new.organization_id is distinct from booking_organization_id then
    raise exception 'Deliverable organization must match its booking and property';
  end if;

  return new;
end;
$$;

revoke all on function public.set_deliverable_organization() from public;
revoke all on function public.set_deliverable_organization() from anon;
revoke all on function public.set_deliverable_organization() from authenticated;

drop trigger if exists deliverables_set_organization on public.deliverables;
create trigger deliverables_set_organization
before insert or update of organization_id, booking_id, property_id
on public.deliverables
for each row execute function public.set_deliverable_organization();

alter table public.deliverables
  alter column organization_id set not null;

alter table public.deliverables
  drop constraint if exists deliverables_source_external_id_key;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.deliverables'::regclass
      and conname = 'deliverables_organization_source_external_id_key'
      and contype = 'u'
  ) then
    alter table public.deliverables
      add constraint deliverables_organization_source_external_id_key
      unique (organization_id, source, external_id);
  end if;
end;
$$;

create index if not exists deliverables_organization_idx
  on public.deliverables(organization_id);

-- ============================================================================
-- End supabase/migrations/20260716210000_tenant_scope_deliverable_external_ids.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260716223000_company_invitation_auth_recovery.sql
-- ============================================================================

-- Quarantine pending company owners, recover ambiguous Auth mutations, and
-- atomically claim tenant membership only after workspace provisioning succeeds.

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Pending invitation users must not inherit the default organization. Without
  -- a profile, all normal application authorization paths fail closed.
  if new.raw_app_meta_data ? 'company_invitation_id' then
    return new;
  end if;

  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', null)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create or replace function public.find_company_invitation_auth_user(
  p_invitation_id uuid
)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  matching_ids uuid[];
begin
  select array_agg(u.id order by u.id)
  into matching_ids
  from auth.users u
  where u.raw_app_meta_data ->> 'company_invitation_id' = p_invitation_id::text;

  if coalesce(cardinality(matching_ids), 0) = 0 then
    return null;
  end if;
  if cardinality(matching_ids) <> 1 then
    raise exception 'company invitation marker is not unique';
  end if;
  return matching_ids[1];
end;
$$;

create or replace function public.claim_company_invitation_owner(
  p_invitation_id uuid,
  p_user_id uuid,
  p_organization_id uuid,
  p_email text,
  p_full_name text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing_profile_org uuid;
  profile_exists boolean;
begin
  if not exists (
    select 1
    from auth.users u
    where u.id = p_user_id
      and lower(u.email) = lower(p_email)
      and u.raw_app_meta_data ->> 'company_invitation_id' = p_invitation_id::text
  ) then
    raise exception 'invitation identity mismatch';
  end if;

  select p.organization_id
  into existing_profile_org
  from public.profiles p
  where p.id = p_user_id
  for update;
  profile_exists := found;

  if profile_exists and existing_profile_org is distinct from p_organization_id then
    raise exception 'invitation user already belongs to another organization';
  end if;

  if exists (
    select 1
    from public.organization_members om
    where om.profile_id = p_user_id
      and om.organization_id <> p_organization_id
  ) then
    raise exception 'invitation user already has another organization membership';
  end if;

  if profile_exists then
    update public.profiles
    set email = lower(p_email),
        full_name = p_full_name,
        role = 'admin'
    where id = p_user_id
      and organization_id = p_organization_id;
  else
    insert into public.profiles (
      id,
      organization_id,
      email,
      full_name,
      role
    ) values (
      p_user_id,
      p_organization_id,
      lower(p_email),
      p_full_name,
      'admin'
    );
  end if;

  insert into public.organization_members (
    organization_id,
    profile_id,
    role
  ) values (
    p_organization_id,
    p_user_id,
    'owner'
  )
  on conflict (organization_id, profile_id)
  do update set role = 'owner';
end;
$$;

revoke all on function public.find_company_invitation_auth_user(uuid) from public;
revoke all on function public.find_company_invitation_auth_user(uuid) from anon;
revoke all on function public.find_company_invitation_auth_user(uuid) from authenticated;
grant execute on function public.find_company_invitation_auth_user(uuid) to service_role;

revoke all on function public.claim_company_invitation_owner(uuid, uuid, uuid, text, text) from public;
revoke all on function public.claim_company_invitation_owner(uuid, uuid, uuid, text, text) from anon;
revoke all on function public.claim_company_invitation_owner(uuid, uuid, uuid, text, text) from authenticated;
grant execute on function public.claim_company_invitation_owner(uuid, uuid, uuid, text, text) to service_role;

-- ============================================================================
-- End supabase/migrations/20260716223000_company_invitation_auth_recovery.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260717140806_quarantine_unprovisioned_auth_users.sql
-- ============================================================================

-- Close generic Supabase Auth signup at the database boundary and make realtor
-- provisioning explicitly tenant-bound. Existing legitimate realtors are marked
-- only when they have booking provenance; any ambiguous historical profile aborts
-- this migration for manual review instead of being guessed or deleted.

-- Historical booking-created realtors predate the trusted app_metadata marker.
-- A booking owned by the profile is durable evidence that the account was used in
-- the realtor workflow. Keep the profile organization as the trusted tenant.
do $$
declare
  mismatch_count integer;
begin
  select count(*)
  into mismatch_count
  from public.bookings b
  join public.profiles p on p.id = b.owner_id
  where b.organization_id is distinct from p.organization_id;

  if mismatch_count > 0 then
    raise exception 'cross-tenant booking owner/profile mismatch(es) remain: %', mismatch_count
      using errcode = 'P0001',
            hint = 'Reconcile booking and profile organizations before applying this migration.';
  end if;
end;
$$;

update auth.users u
set raw_app_meta_data =
  coalesce(u.raw_app_meta_data, '{}'::jsonb) ||
  jsonb_build_object('realtor_organization_id', p.organization_id::text)
from public.profiles p
where p.id = u.id
  and p.role = 'realtor'
  and not (coalesce(u.raw_app_meta_data, '{}'::jsonb) ? 'realtor_organization_id')
  and exists (
    select 1
    from public.bookings b
    where b.owner_id = p.id
      and b.organization_id = p.organization_id
  );

-- Fail closed if a realtor profile still lacks reviewed provenance. Operations
-- must remove an unauthorized profile and its memberships or set a reviewed
-- matching marker before retrying. Never auto-classify an account with no booking.
do $$
declare
  unreviewed_count integer;
  marker record;
  parsed_organization_id uuid;
begin
  for marker in
    select
      p.id,
      p.organization_id,
      u.raw_app_meta_data ->> 'realtor_organization_id' as marker_value
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role = 'realtor'
      and coalesce(u.raw_app_meta_data, '{}'::jsonb) ?
        'realtor_organization_id'
  loop
    begin
      parsed_organization_id := marker.marker_value::uuid;
    exception
      when invalid_text_representation then
        raise exception 'realtor % has malformed organization provenance', marker.id
          using errcode = '22023';
    end;

    if parsed_organization_id is distinct from marker.organization_id then
      raise exception 'realtor % provenance does not match profile organization', marker.id
        using errcode = 'P0001';
    end if;

    if not exists (
      select 1
      from public.organizations o
      where o.id = parsed_organization_id
    ) then
      raise exception 'realtor % provenance references a missing organization', marker.id
        using errcode = '23503';
    end if;
  end loop;

  select count(*)
  into unreviewed_count
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.role = 'realtor'
    and not (
      coalesce(u.raw_app_meta_data, '{}'::jsonb) ?
      'realtor_organization_id'
    );

  if unreviewed_count > 0 then
    raise exception 'unreviewed realtor profile(s) remain: %', unreviewed_count
      using errcode = 'P0001',
            hint = 'Review each unmarked realtor before applying this migration.';
  end if;
end;
$$;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  realtor_organization_id uuid;
begin
  -- Owner invitations intentionally remain profile-less until their token is
  -- claimed atomically by the invitation workflow.
  if new.raw_app_meta_data ? 'company_invitation_id' then
    return new;
  end if;

  -- raw_app_meta_data is controlled by Supabase admin/service-role operations.
  -- Rejecting here rolls back the auth.users insert, so direct anon signup/OAuth
  -- cannot reserve an email or create an unassigned Auth identity.
  if not (new.raw_app_meta_data ? 'realtor_organization_id') then
    raise exception 'public signup is disabled; trusted provisioning marker required'
      using errcode = '42501';
  end if;

  begin
    realtor_organization_id :=
      nullif(new.raw_app_meta_data ->> 'realtor_organization_id', '')::uuid;
  exception
    when invalid_text_representation then
      raise exception 'invalid realtor organization marker'
        using errcode = '22023';
  end;

  if realtor_organization_id is null or not exists (
    select 1
    from public.organizations o
    where o.id = realtor_organization_id
  ) then
    raise exception 'realtor organization does not exist'
      using errcode = '23503';
  end if;

  insert into public.profiles (
    id,
    email,
    full_name,
    organization_id,
    role
  )
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', null),
    realtor_organization_id,
    'realtor'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_auth_user()
  from public, anon, authenticated;

-- The service-only request-acceptance RPC must not move or reactivate an Auth
-- identity. Its owner must already be an active realtor in the requested tenant.
create or replace function public.create_booking_from_request(
  p_organization_id uuid,
  p_request_id uuid,
  p_owner_id uuid,
  p_scheduled_at timestamptz,
  p_scheduled_ends_at timestamptz
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  req public.booking_requests%rowtype;
  new_property_id uuid;
  new_booking_id uuid;
begin
  select *
    into req
    from public.booking_requests
    where id = p_request_id
      and organization_id = p_organization_id
    for update;

  if not found then
    raise exception 'Booking request not found'
      using errcode = 'P0002';
  end if;

  if req.status = 'accepted' then
    raise exception 'Booking request already accepted'
      using errcode = 'P0001';
  end if;

  perform 1
  from public.profiles p
  where p.id = p_owner_id
    and p.organization_id = p_organization_id
    and p.role = 'realtor'
    and p.archived_at is null
  for update;

  if not found then
    raise exception 'booking owner is not an active realtor in this organization'
      using errcode = '42501';
  end if;

  update public.profiles
    set full_name = req.contact_name,
        phone = req.contact_phone,
        brokerage = req.brokerage
    where id = p_owner_id
      and organization_id = p_organization_id;

  insert into public.properties (
    organization_id,
    owner_id,
    street_address,
    city,
    province,
    postal_code
  ) values (
    p_organization_id,
    p_owner_id,
    req.street_address,
    req.city,
    coalesce(req.province, 'ON'),
    req.postal_code
  )
  returning id into new_property_id;

  insert into public.bookings (
    organization_id,
    property_id,
    owner_id,
    status,
    scheduled_at,
    scheduled_ends_at,
    services,
    add_ons,
    square_footage,
    client_notes
  ) values (
    p_organization_id,
    new_property_id,
    p_owner_id,
    'confirmed',
    p_scheduled_at,
    p_scheduled_ends_at,
    req.services,
    req.add_ons,
    req.square_footage,
    req.notes
  )
  returning id into new_booking_id;

  update public.booking_requests
    set status = 'accepted',
        booking_id = new_booking_id
    where id = p_request_id
      and organization_id = p_organization_id;

  return new_booking_id;
end;
$$;

revoke all on function public.create_booking_from_request(
  uuid,
  uuid,
  uuid,
  timestamptz,
  timestamptz
) from public, anon, authenticated;

grant execute on function public.create_booking_from_request(
  uuid,
  uuid,
  uuid,
  timestamptz,
  timestamptz
) to service_role;

create table if not exists public.auth_recovery_grants (
  jti_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.auth_recovery_grants enable row level security;
revoke all on table public.auth_recovery_grants from public, anon, authenticated;
grant select, insert, update, delete on table public.auth_recovery_grants to service_role;

create or replace function public.consume_auth_recovery_grant(
  p_jti_hash text,
  p_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.auth_recovery_grants
  set consumed_at = now()
  where jti_hash = p_jti_hash
    and user_id = p_user_id
    and consumed_at is null
    and expires_at > now();
  return found;
end;
$$;

revoke all on function public.consume_auth_recovery_grant(text, uuid)
  from public, anon, authenticated;
grant execute on function public.consume_auth_recovery_grant(text, uuid)
  to service_role;

create table if not exists public.provisioning_cleanup_events (
  id uuid primary key,
  auth_user_id uuid,
  provisioning_id uuid,
  property_id uuid,
  status text not null check (status in ('quarantined', 'retained', 'failed')),
  context text not null,
  detail text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

alter table public.provisioning_cleanup_events enable row level security;
revoke all on table public.provisioning_cleanup_events from public, anon, authenticated;
grant select, insert, update on table public.provisioning_cleanup_events to service_role;

create or replace function public.find_realtor_provisioning_auth_user(
  p_provisioning_id uuid,
  p_organization_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  matched_ids uuid[];
begin
  select array_agg(u.id order by u.created_at)
  into matched_ids
  from auth.users u
  where u.raw_app_meta_data ->> 'realtor_provisioning_id' = p_provisioning_id::text
    and u.raw_app_meta_data ->> 'realtor_organization_id' = p_organization_id::text;

  if coalesce(array_length(matched_ids, 1), 0) > 1 then
    raise exception 'Provisioning marker is not unique.';
  end if;
  return matched_ids[1];
end;
$$;

revoke all on function public.find_realtor_provisioning_auth_user(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.find_realtor_provisioning_auth_user(uuid, uuid)
  to service_role;

create or replace function public.bootstrap_first_company_owner(
  p_invitation_id uuid,
  p_user_id uuid,
  p_email text,
  p_full_name text,
  p_company_name text,
  p_company_slug text,
  p_primary_color text,
  p_accent_color text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  default_organization_id constant uuid := '00000000-0000-0000-0000-000000000001';
begin
  perform pg_advisory_xact_lock(hashtext('pixel-blaster-first-company-bootstrap'));

  if exists (select 1 from public.profiles)
     or exists (
       select 1 from public.organization_members where role in ('owner', 'admin')
     ) then
    raise exception 'first company already bootstrapped';
  end if;

  if not exists (
    select 1 from auth.users u
    where u.id = p_user_id
      and lower(u.email) = lower(p_email)
      and u.raw_app_meta_data ->> 'company_invitation_id' = p_invitation_id::text
  ) then
    raise exception 'bootstrap identity mismatch';
  end if;

  insert into public.profiles (
    id, organization_id, email, full_name, role
  ) values (
    p_user_id, default_organization_id, lower(p_email), p_full_name, 'admin'
  );

  insert into public.organization_members (
    organization_id, profile_id, role
  ) values (
    default_organization_id, p_user_id, 'owner'
  );

  update public.organizations
  set name = p_company_name,
      slug = p_company_slug,
      primary_color = p_primary_color,
      accent_color = p_accent_color
  where id = default_organization_id;

  if not found then
    raise exception 'default organization missing';
  end if;
end;
$$;

revoke all on function public.bootstrap_first_company_owner(
  uuid, uuid, text, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.bootstrap_first_company_owner(
  uuid, uuid, text, text, text, text, text, text
) to service_role;

-- Quarantine a synthetic realtor only when no successful or concurrent work
-- depends on that identity. FK checks keep a concurrent insert from racing the
-- profile deletion; any such race aborts this transaction instead of deleting
-- an identity that another request has committed.
create or replace function public.quarantine_unbooked_realtor(
  p_user_id uuid,
  p_property_id uuid,
  p_provisioning_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from auth.users u
    where u.id = p_user_id
      and u.raw_app_meta_data ->> 'realtor_provisioning_id' = p_provisioning_id::text
  ) then
    return 'retained';
  end if;

  if exists (
    select 1 from public.bookings where owner_id = p_user_id
  ) or exists (
    select 1
    from public.organization_members
    where profile_id = p_user_id
      and role in ('owner', 'admin')
  ) then
    return 'retained';
  end if;

  if p_property_id is not null then
    delete from public.properties
    where id = p_property_id
      and owner_id = p_user_id
      and not exists (
        select 1 from public.bookings where property_id = p_property_id
      );
  end if;

  if exists (
    select 1 from public.properties where owner_id = p_user_id
  ) then
    return 'retained';
  end if;

  delete from public.organization_members
  where profile_id = p_user_id;

  delete from public.profiles
  where id = p_user_id
    and role = 'realtor';

  if found or not exists (
    select 1 from public.profiles where id = p_user_id
  ) then
    return 'quarantined';
  end if;

  return 'retained';
end;
$$;

revoke all on function public.quarantine_unbooked_realtor(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.quarantine_unbooked_realtor(uuid, uuid, uuid)
  to service_role;

-- ============================================================================
-- End supabase/migrations/20260717140806_quarantine_unprovisioned_auth_users.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260717211142_auth_user_metadata_update_provisioning.sql
-- ============================================================================

-- Supabase Auth applies admin app_metadata after the initial auth.users insert.
-- Keep the initial identity quarantined/profile-less, then provision only when
-- protected metadata is present. Public signup remains disabled at Auth config.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  realtor_organization_id uuid;
begin
  -- Owner invitations remain profile-less until atomic invitation claim.
  if coalesce(new.raw_app_meta_data, '{}'::jsonb) ? 'company_invitation_id' then
    return new;
  end if;

  -- A marker-less identity has no tenant authority and remains quarantined.
  -- Supabase Admin createUser writes protected app_metadata after INSERT, so an
  -- UPDATE trigger below performs trusted realtor provisioning.
  if not (
    coalesce(new.raw_app_meta_data, '{}'::jsonb) ?
    'realtor_organization_id'
  ) then
    return new;
  end if;

  begin
    realtor_organization_id :=
      nullif(new.raw_app_meta_data ->> 'realtor_organization_id', '')::uuid;
  exception
    when invalid_text_representation then
      raise exception 'invalid realtor organization marker'
        using errcode = '22023';
  end;

  if realtor_organization_id is null or not exists (
    select 1
    from public.organizations o
    where o.id = realtor_organization_id
  ) then
    raise exception 'realtor organization does not exist'
      using errcode = '23503';
  end if;

  insert into public.profiles (
    id,
    email,
    full_name,
    organization_id,
    role
  )
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', null),
    realtor_organization_id,
    'realtor'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_auth_user()
  from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert or update of raw_app_meta_data on auth.users
for each row execute function public.handle_new_auth_user();

-- ============================================================================
-- End supabase/migrations/20260717211142_auth_user_metadata_update_provisioning.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260718202432_atomic_public_booking_outbox.sql
-- ============================================================================

-- Commit the public booking aggregate and its consequential integration work in
-- one Postgres transaction. The RPCs are service-role-only and SECURITY INVOKER;
-- the function still independently verifies tenant, profile, membership, cart,
-- schedule, and request-idempotency invariants.

alter table public.bookings
  add column if not exists public_request_id uuid,
  add column if not exists public_request_fingerprint text;

alter table public.booking_line_items
  add column if not exists item_name text,
  add column if not exists item_slug text,
  add column if not exists item_kind text;

update public.booking_line_items line
set item_name = catalog.name,
    item_slug = catalog.slug,
    item_kind = catalog.kind::text
from public.catalog_items catalog
where catalog.id = line.catalog_item_id
  and (
    line.item_name is null
    or line.item_slug is null
    or line.item_kind is null
  );

create or replace function public.snapshot_booking_line_item_identity()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.catalog_item_id is distinct from old.catalog_item_id then
      raise exception 'Booking line catalog identity is immutable'
        using errcode = '23514';
    end if;
    new.item_name := old.item_name;
    new.item_slug := old.item_slug;
    new.item_kind := old.item_kind;
    new.unit_price_cents := old.unit_price_cents;
    new.unit_duration_minutes := old.unit_duration_minutes;
    return new;
  end if;

  select catalog.name, catalog.slug, catalog.kind::text
    into new.item_name, new.item_slug, new.item_kind
  from public.catalog_items catalog
  where catalog.id = new.catalog_item_id;

  if not found then
    raise exception 'Catalog item does not exist'
      using errcode = '23503';
  end if;
  return new;
end;
$$;

create trigger snapshot_booking_line_item_identity_trigger
before insert or update on public.booking_line_items
for each row execute function public.snapshot_booking_line_item_identity();

alter table public.booking_line_items
  alter column item_name set not null,
  alter column item_slug set not null,
  alter column item_kind set not null,
  add constraint booking_line_items_item_kind_check
    check (item_kind in ('bundle', 'a_la_carte', 'addon'));

create unique index if not exists bookings_public_request_org_idx
  on public.bookings(organization_id, public_request_id)
  where public_request_id is not null;

create unique index if not exists bookings_organization_id_id_idx
  on public.bookings(organization_id, id);

create or replace function public.is_valid_booking_integration_payload(
  p_payload jsonb,
  p_organization_id uuid,
  p_booking_id uuid
)
returns boolean
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  org jsonb;
  realtor jsonb;
  property_snapshot jsonb;
  booking_snapshot jsonb;
  item jsonb;
  cc jsonb;
  starts_at timestamptz;
  ends_at timestamptz;
begin
  if coalesce((jsonb_typeof(p_payload) <> 'object'
    or jsonb_typeof(p_payload->'schema_version') <> 'number'
    or (p_payload->>'schema_version')::numeric <> 1
    or jsonb_typeof(p_payload->'booking_id') <> 'string'
    or p_payload->>'booking_id' <> p_booking_id::text
    or jsonb_typeof(p_payload->'organization_id') <> 'string'
    or p_payload->>'organization_id' <> p_organization_id::text
    or jsonb_typeof(p_payload->'public_request_id') <> 'string'
    or p_payload->>'public_request_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or jsonb_typeof(p_payload->'app_url') <> 'string'
    or p_payload->>'app_url' ~* '^https?://[^/[:space:]]*@'
    or not (
      p_payload->>'app_url' = ''
      or p_payload->>'app_url' ~* '^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?([/?#][^[:space:]<>"'']*)?$'
      or p_payload->>'app_url' ~* '^http://(localhost|127\.0\.0\.1)(:(0|[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?([/?#][^[:space:]<>"'']*)?$'
    )
  ), true) then return false;
  end if;

  org := p_payload->'organization';
  realtor := p_payload->'realtor';
  property_snapshot := p_payload->'property';
  booking_snapshot := p_payload->'booking';
  if coalesce((jsonb_typeof(org) <> 'object'
    or jsonb_typeof(org->'name') <> 'string'
    or nullif(pg_catalog.btrim(org->>'name'), '') is null
    or jsonb_typeof(org->'from_name') <> 'string'
    or nullif(pg_catalog.btrim(org->>'from_name'), '') is null
    or not (org ?& array['reply_to_email', 'admin_notification_email'])
    or (jsonb_typeof(org->'reply_to_email') <> 'null' and (
      jsonb_typeof(org->'reply_to_email') <> 'string'
      or org->>'reply_to_email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    ))
    or (jsonb_typeof(org->'admin_notification_email') <> 'null' and (
      jsonb_typeof(org->'admin_notification_email') <> 'string'
      or org->>'admin_notification_email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    ))
  ), true) then return false;
  end if;

  if coalesce((jsonb_typeof(realtor) <> 'object'
    or jsonb_typeof(realtor->'id') <> 'string'
    or realtor->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or jsonb_typeof(realtor->'email') <> 'string'
    or realtor->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or jsonb_typeof(realtor->'full_name') <> 'string'
    or nullif(pg_catalog.btrim(realtor->>'full_name'), '') is null
    or not (realtor ?& array['phone', 'brokerage', 'delivery_cc_emails'])
    or jsonb_typeof(realtor->'phone') not in ('string', 'null')
    or jsonb_typeof(realtor->'brokerage') not in ('string', 'null')
    or jsonb_typeof(realtor->'delivery_cc_emails') <> 'array'
  ), true) then return false;
  end if;
  for cc in select value from jsonb_array_elements(realtor->'delivery_cc_emails') loop
    if jsonb_typeof(cc) <> 'string'
      or (cc #>> '{}') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    then return false;
    end if;
  end loop;

  if coalesce((jsonb_typeof(property_snapshot) <> 'object'
    or jsonb_typeof(property_snapshot->'street_address') <> 'string'
    or nullif(pg_catalog.btrim(property_snapshot->>'street_address'), '') is null
    or not (property_snapshot ?& array['city', 'postal_code', 'unit_number'])
    or jsonb_typeof(property_snapshot->'city') not in ('string', 'null')
    or jsonb_typeof(property_snapshot->'postal_code') not in ('string', 'null')
    or jsonb_typeof(property_snapshot->'unit_number') not in ('string', 'null')
  ), true) then return false;
  end if;

  if coalesce((jsonb_typeof(booking_snapshot) <> 'object'
    or not (booking_snapshot ?& array[
      'scheduled_at', 'scheduled_ends_at', 'square_footage',
      'is_vacant', 'include_basement', 'client_notes'
    ])
    or jsonb_typeof(booking_snapshot->'scheduled_at') <> 'string'
    or booking_snapshot->>'scheduled_at' !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]+)?(Z|[+-]((0[0-9]|1[0-3]):[0-5][0-9]|14:00))$'
    or jsonb_typeof(booking_snapshot->'scheduled_ends_at') <> 'string'
    or booking_snapshot->>'scheduled_ends_at' !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]+)?(Z|[+-]((0[0-9]|1[0-3]):[0-5][0-9]|14:00))$'
    or jsonb_typeof(booking_snapshot->'square_footage') not in ('number', 'null')
    or (jsonb_typeof(booking_snapshot->'square_footage') = 'number' and (
      (booking_snapshot->>'square_footage')::numeric < 0
      or (booking_snapshot->>'square_footage')::numeric <> pg_catalog.trunc((booking_snapshot->>'square_footage')::numeric)
      or (booking_snapshot->>'square_footage')::numeric > 9007199254740991
    ))
    or jsonb_typeof(booking_snapshot->'is_vacant') not in ('string', 'null')
    or (jsonb_typeof(booking_snapshot->'is_vacant') = 'string'
      and booking_snapshot->>'is_vacant' not in ('vacant', 'occupied', 'partial'))
    or jsonb_typeof(booking_snapshot->'include_basement') not in ('boolean', 'null')
    or jsonb_typeof(booking_snapshot->'client_notes') <> 'string'
  ), true) then return false;
  end if;
  starts_at := (booking_snapshot->>'scheduled_at')::timestamptz;
  ends_at := (booking_snapshot->>'scheduled_ends_at')::timestamptz;
  if not pg_catalog.isfinite(starts_at)
    or not pg_catalog.isfinite(ends_at)
    or ends_at <= starts_at
  then return false;
  end if;

  if coalesce((jsonb_typeof(p_payload->'line_items') <> 'array'
    or jsonb_array_length(p_payload->'line_items') = 0
  ), true) then return false;
  end if;
  for item in select value from jsonb_array_elements(p_payload->'line_items') loop
    if coalesce((jsonb_typeof(item) <> 'object'
      or jsonb_typeof(item->'catalog_item_id') <> 'string'
      or item->>'catalog_item_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or jsonb_typeof(item->'name') <> 'string'
      or nullif(pg_catalog.btrim(item->>'name'), '') is null
      or jsonb_typeof(item->'slug') <> 'string'
      or nullif(pg_catalog.btrim(item->>'slug'), '') is null
      or jsonb_typeof(item->'kind') <> 'string'
      or item->>'kind' not in ('bundle', 'a_la_carte', 'addon')
      or jsonb_typeof(item->'quantity') <> 'number'
      or (item->>'quantity')::numeric < 1
      or (item->>'quantity')::numeric <> pg_catalog.trunc((item->>'quantity')::numeric)
      or (item->>'quantity')::numeric > 9007199254740991
      or jsonb_typeof(item->'unit_price_cents') <> 'number'
      or (item->>'unit_price_cents')::numeric < 0
      or (item->>'unit_price_cents')::numeric <> pg_catalog.trunc((item->>'unit_price_cents')::numeric)
      or (item->>'unit_price_cents')::numeric > 9007199254740991
      or jsonb_typeof(item->'unit_duration_minutes') <> 'number'
      or (item->>'unit_duration_minutes')::numeric < 0
      or (item->>'unit_duration_minutes')::numeric <> pg_catalog.trunc((item->>'unit_duration_minutes')::numeric)
      or (item->>'unit_duration_minutes')::numeric > 9007199254740991
    ), true) then return false;
    end if;
  end loop;
  return true;
exception
  when others then return false;
end;
$$;

create table public.integration_jobs (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations(id) on delete restrict,
  booking_id            uuid not null,
  job_type              text not null check (job_type in (
                          'quickbooks.invoice.create',
                          'google_calendar.event.create',
                          'email.booking.confirmation',
                          'email.admin.new_booking',
                          'push.admin.new_booking'
                        )),
  idempotency_key       text not null,
  payload_version       integer not null default 1 check (payload_version = 1),
  payload               jsonb not null check (
                          public.is_valid_booking_integration_payload(
                            payload, organization_id, booking_id
                          )
                        ),
  status                text not null default 'pending'
                        check (status in (
                          'pending',
                          'processing',
                          'retryable',
                          'completed',
                          'skipped',
                          'cancelled',
                          'dead_letter'
                        )),
  attempts              integer not null default 0 check (attempts >= 0),
  max_attempts          integer not null default 8 check (max_attempts > 0),
  next_attempt_at       timestamptz not null default now(),
  lease_token           uuid,
  locked_by             text,
  locked_at             timestamptz,
  lease_expires_at      timestamptz,
  provider_external_id  text,
  provider_result       jsonb,
  last_error_code       text,
  last_error_message    text,
  last_error_at         timestamptz,
  completed_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint integration_jobs_booking_tenant_fk
    foreign key (organization_id, booking_id)
    references public.bookings(organization_id, id)
    on delete restrict,
  unique (organization_id, idempotency_key),
  unique (organization_id, booking_id, job_type),
  check (
    status <> 'processing'
    or (
      lease_token is not null
      and locked_by is not null
      and locked_at is not null
      and lease_expires_at is not null
    )
  ),
  check (
    status not in ('completed', 'skipped', 'cancelled', 'dead_letter')
    or completed_at is not null
  )
);

create index integration_jobs_ready_idx
  on public.integration_jobs(next_attempt_at, created_at)
  where status in ('pending', 'retryable');

create index integration_jobs_booking_idx
  on public.integration_jobs(organization_id, booking_id, created_at);

create index integration_jobs_processing_idx
  on public.integration_jobs(lease_expires_at)
  where status = 'processing';

alter table public.integration_jobs enable row level security;

revoke all on table public.integration_jobs from public, anon, authenticated;
grant select, insert, update, delete on table public.integration_jobs to service_role;

create or replace function public.preserve_integration_job_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.organization_id is distinct from old.organization_id
     or new.booking_id is distinct from old.booking_id
     or new.job_type is distinct from old.job_type
     or new.idempotency_key is distinct from old.idempotency_key
     or new.payload_version is distinct from old.payload_version
     or new.payload is distinct from old.payload then
    raise exception 'Integration job identity and payload are immutable'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger integration_jobs_preserve_identity_trigger
before update on public.integration_jobs
for each row execute function public.preserve_integration_job_identity();

comment on table public.integration_jobs is
  'Tenant-scoped durable outbox for consequential booking and delivery integrations.';
comment on column public.integration_jobs.idempotency_key is
  'Stable logical-effect key reused for provider idempotency and reconciliation.';
comment on column public.bookings.public_request_id is
  'Client-generated retry key for one public confirmation-page submission.';
comment on column public.bookings.public_request_fingerprint is
  'Normalized payload fingerprint; the same request id cannot silently accept changed booking data.';

create or replace function public.create_public_booking_with_jobs(
  p_request_id uuid,
  p_organization_id uuid,
  p_owner_id uuid,
  p_street_address text,
  p_city text,
  p_postal_code text,
  p_unit_number text,
  p_scheduled_at timestamptz,
  p_square_footage integer,
  p_is_vacant text,
  p_include_basement boolean,
  p_client_notes text,
  p_service_item_ids uuid[],
  p_add_on_item_ids uuid[],
  p_admin_notification_email text default null,
  p_app_url text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  existing_booking record;
  has_existing_booking boolean := false;
  new_property_id uuid;
  new_booking_id uuid;
  scheduled_ends_at timestamptz;
  total_duration_minutes integer;
  service_slugs text[];
  add_on_slugs text[];
  has_video boolean;
  request_fingerprint text;
  invoice_timing text;
  job_payload jsonb;
begin
  if p_request_id is null or p_organization_id is null or p_owner_id is null then
    raise exception 'Required public booking identity is missing'
      using errcode = 'PB003';
  end if;

  -- Resolve the durable request identity before mutable catalog and schedule
  -- validation. Active tenant membership is still required before returning a
  -- committed replay, and the normalized fingerprint rejects changed input.
  request_fingerprint := pg_catalog.md5(pg_catalog.concat_ws(
    E'\x1f',
    p_owner_id::text,
    pg_catalog.lower(pg_catalog.btrim(p_street_address)),
    pg_catalog.lower(pg_catalog.btrim(coalesce(p_city, ''))),
    pg_catalog.upper(pg_catalog.btrim(coalesce(p_postal_code, ''))),
    pg_catalog.btrim(coalesce(p_unit_number, '')),
    coalesce(p_scheduled_at::text, ''),
    coalesce(p_square_footage::text, ''),
    coalesce(p_is_vacant, ''),
    coalesce(p_include_basement::text, ''),
    coalesce(p_client_notes, ''),
    coalesce((
      select pg_catalog.string_agg(item_id::text, ',' order by item_id)
      from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
    ), ''),
    coalesce((
      select pg_catalog.string_agg(item_id::text, ',' order by item_id)
      from pg_catalog.unnest(coalesce(p_add_on_item_ids, '{}'::uuid[])) item_id
    ), '')
  ));

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'public-booking-request:' || p_organization_id::text || ':' || p_request_id::text,
      0
    )
  );

  select b.id, b.property_id, b.scheduled_ends_at, b.public_request_fingerprint
    into existing_booking
  from public.bookings b
  where b.organization_id = p_organization_id
    and b.public_request_id = p_request_id
  limit 1;

  has_existing_booking := found;

  -- Service-role invocation is not authority by itself. Only an active realtor
  -- with an ordinary member relationship in this exact tenant may own a public
  -- booking. Company owner/admin identities remain forbidden booking owners.
  perform 1
  from public.profiles p
  join public.organization_members om
    on om.profile_id = p.id
   and om.organization_id = p.organization_id
  where p.id = p_owner_id
    and p.organization_id = p_organization_id
    and p.role = 'realtor'
    and p.archived_at is null
    and om.organization_id = p_organization_id
    and om.role = 'member'
  for update of p;

  if not found then
    raise exception 'Active tenant realtor membership required'
      using errcode = 'PB001';
  end if;

  if has_existing_booking then
    if existing_booking.public_request_fingerprint is distinct from request_fingerprint then
      raise exception 'Public booking request was already used with different data'
        using errcode = 'PB004';
    end if;
    return pg_catalog.jsonb_build_object(
      'booking_id', existing_booking.id,
      'property_id', existing_booking.property_id,
      'scheduled_ends_at', existing_booking.scheduled_ends_at,
      'replayed', true
    );
  end if;

  if nullif(pg_catalog.btrim(p_street_address), '') is null
     or p_scheduled_at is null
     or p_scheduled_at <= pg_catalog.now()
     or p_square_footage is not null and p_square_footage < 0
     or p_is_vacant is not null
        and p_is_vacant not in ('vacant', 'occupied', 'partial') then
    raise exception 'Malformed public booking input'
      using errcode = 'PB003';
  end if;

  if pg_catalog.cardinality(coalesce(p_service_item_ids, '{}'::uuid[])) = 0
     or (
       select pg_catalog.count(distinct item_id)
       from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
     ) <> pg_catalog.cardinality(coalesce(p_service_item_ids, '{}'::uuid[]))
     or (
       select pg_catalog.count(distinct item_id)
       from pg_catalog.unnest(coalesce(p_add_on_item_ids, '{}'::uuid[])) item_id
     ) <> pg_catalog.cardinality(coalesce(p_add_on_item_ids, '{}'::uuid[]))
     or exists (
       select 1
       from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
       left join public.catalog_items catalog
         on catalog.id = item_id
        and catalog.organization_id = p_organization_id
        and catalog.active = true
        and catalog.kind in ('bundle', 'a_la_carte')
       where catalog.id is null
     )
     or exists (
       select 1
       from pg_catalog.unnest(coalesce(p_add_on_item_ids, '{}'::uuid[])) item_id
       left join public.catalog_items catalog
         on catalog.id = item_id
        and catalog.organization_id = p_organization_id
        and catalog.active = true
        and catalog.kind = 'addon'
       where catalog.id is null
     )
     or exists (
       select 1
       from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
       where item_id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
     )
     or (
       select pg_catalog.count(*)
       from public.catalog_items catalog
       where catalog.id = any(coalesce(p_service_item_ids, '{}'::uuid[]))
         and catalog.organization_id = p_organization_id
         and catalog.active = true
         and catalog.kind = 'bundle'
     ) > 1 then
    raise exception 'Invalid tenant catalog selection'
      using errcode = 'PB002';
  end if;

  select coalesce(pg_catalog.bool_or(catalog.is_video), false)
    into has_video
  from public.catalog_items catalog
  where catalog.id = any(p_service_item_ids)
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  if not has_video and exists (
    select 1
    from public.catalog_items catalog
    where catalog.id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
      and catalog.organization_id = p_organization_id
      and catalog.active = true
      and catalog.require_has_video = true
  ) then
    raise exception 'Selected add-on requires a video service'
      using errcode = 'PB002';
  end if;

  select pg_catalog.array_agg(
    catalog.slug order by pg_catalog.array_position(p_service_item_ids, catalog.id)
  )
  into service_slugs
  from public.catalog_items catalog
  where catalog.id = any(p_service_item_ids)
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  select greatest(coalesce(pg_catalog.sum(catalog.duration_minutes), 0), 60)
  into total_duration_minutes
  from public.catalog_items catalog
  where catalog.id = any(
      p_service_item_ids || coalesce(p_add_on_item_ids, '{}'::uuid[])
    )
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  select coalesce(
    pg_catalog.array_agg(
      catalog.slug order by pg_catalog.array_position(p_add_on_item_ids, catalog.id)
    ),
    '{}'::text[]
  )
  into add_on_slugs
  from public.catalog_items catalog
  where catalog.id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  scheduled_ends_at := p_scheduled_at
    + pg_catalog.make_interval(mins => total_duration_minutes);

  -- Serialize normalized property reuse without imposing a risky unique index on
  -- historical address data.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      p_organization_id::text || ':' || p_owner_id::text || ':' ||
      pg_catalog.lower(pg_catalog.btrim(p_street_address)),
      1
    )
  );

  select property.id
    into new_property_id
  from public.properties property
  where property.organization_id = p_organization_id
    and property.owner_id = p_owner_id
    and pg_catalog.lower(pg_catalog.btrim(property.street_address)) =
        pg_catalog.lower(pg_catalog.btrim(p_street_address))
  order by property.created_at asc, property.id asc
  limit 1
  for update;

  if new_property_id is null then
    insert into public.properties (
      organization_id,
      owner_id,
      street_address,
      city,
      postal_code
    ) values (
      p_organization_id,
      p_owner_id,
      pg_catalog.btrim(p_street_address),
      nullif(pg_catalog.btrim(p_city), ''),
      nullif(pg_catalog.btrim(p_postal_code), '')
    )
    returning id into new_property_id;
  end if;

  insert into public.bookings (
    organization_id,
    property_id,
    owner_id,
    public_request_id,
    public_request_fingerprint,
    status,
    scheduled_at,
    scheduled_ends_at,
    allow_schedule_overlap,
    services,
    add_ons,
    client_notes,
    unit_number,
    square_footage,
    is_vacant,
    include_basement
  ) values (
    p_organization_id,
    new_property_id,
    p_owner_id,
    p_request_id,
    request_fingerprint,
    'confirmed',
    p_scheduled_at,
    scheduled_ends_at,
    false,
    service_slugs,
    add_on_slugs,
    nullif(p_client_notes, ''),
    nullif(pg_catalog.btrim(p_unit_number), ''),
    p_square_footage,
    p_is_vacant,
    p_include_basement
  )
  returning id into new_booking_id;

  insert into public.booking_line_items (
    booking_id,
    catalog_item_id,
    item_name,
    item_slug,
    item_kind,
    quantity,
    unit_price_cents,
    unit_duration_minutes
  )
  select
    new_booking_id,
    catalog.id,
    catalog.name,
    catalog.slug,
    catalog.kind::text,
    1,
    catalog.price_cents + case
      when catalog.sqft_pricing_enabled
       and catalog.included_sqft is not null
       and catalog.included_sqft > 0
       and catalog.overage_increment_sqft is not null
       and catalog.overage_increment_sqft > 0
       and catalog.overage_price_cents is not null
       and catalog.overage_price_cents > 0
       and p_square_footage is not null
       and p_square_footage > catalog.included_sqft
      then pg_catalog.ceil(
        (p_square_footage - catalog.included_sqft)::numeric
        / catalog.overage_increment_sqft
      )::integer * catalog.overage_price_cents
      else 0
    end,
    catalog.duration_minutes
  from public.catalog_items catalog
  where catalog.organization_id = p_organization_id
    and catalog.active = true
    and catalog.id = any(
      p_service_item_ids || coalesce(p_add_on_item_ids, '{}'::uuid[])
    );

  if (select pg_catalog.count(*)
      from public.booking_line_items line
      where line.booking_id = new_booking_id)
      <> pg_catalog.cardinality(
        p_service_item_ids || coalesce(p_add_on_item_ids, '{}'::uuid[])
      ) then
    raise exception 'Booking line item snapshot count mismatch'
      using errcode = 'PB002';
  end if;

  select
    organization.invoice_timing,
    pg_catalog.jsonb_build_object(
      'schema_version', 1,
      'booking_id', new_booking_id,
      'organization_id', p_organization_id,
      'public_request_id', p_request_id,
      'app_url', coalesce(nullif(pg_catalog.btrim(p_app_url), ''), ''),
      'organization', pg_catalog.jsonb_build_object(
        'name', organization.name,
        'from_name', coalesce(nullif(organization.email_from_name, ''), organization.name),
        'reply_to_email', coalesce(
          nullif(organization.reply_to_email, ''),
          nullif(organization.admin_notification_email, ''),
          nullif(pg_catalog.btrim(p_admin_notification_email), '')
        ),
        'admin_notification_email', coalesce(
          nullif(organization.admin_notification_email, ''),
          nullif(pg_catalog.btrim(p_admin_notification_email), '')
        )
      ),
      'realtor', pg_catalog.jsonb_build_object(
        'id', profile.id,
        'email', profile.email,
        'full_name', coalesce(nullif(profile.full_name, ''), profile.email),
        'phone', profile.phone,
        'brokerage', profile.brokerage,
        'delivery_cc_emails', coalesce(profile.delivery_cc_emails, '{}'::text[])
      ),
      'property', pg_catalog.jsonb_build_object(
        'street_address', p_street_address,
        'city', nullif(p_city, ''),
        'postal_code', nullif(p_postal_code, ''),
        'unit_number', nullif(pg_catalog.btrim(p_unit_number), '')
      ),
      'booking', pg_catalog.jsonb_build_object(
        'scheduled_at', p_scheduled_at,
        'scheduled_ends_at', scheduled_ends_at,
        'square_footage', p_square_footage,
        'is_vacant', p_is_vacant,
        'include_basement', p_include_basement,
        'client_notes', coalesce(p_client_notes, '')
      ),
      'line_items', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'catalog_item_id', line.catalog_item_id,
            'name', line.item_name,
            'slug', line.item_slug,
            'kind', line.item_kind,
            'quantity', line.quantity,
            'unit_price_cents', line.unit_price_cents,
            'unit_duration_minutes', line.unit_duration_minutes
          ) order by
            case
              when line.item_kind = 'addon' then
                pg_catalog.cardinality(p_service_item_ids)
                + pg_catalog.array_position(p_add_on_item_ids, line.catalog_item_id)
              else pg_catalog.array_position(p_service_item_ids, line.catalog_item_id)
            end
        )
        from public.booking_line_items line
        where line.booking_id = new_booking_id
      ), '[]'::jsonb)
    )
    into invoice_timing, job_payload
  from public.organizations organization
  join public.profiles profile
    on profile.id = p_owner_id
   and profile.organization_id = organization.id
  where organization.id = p_organization_id;

  if job_payload is null then
    raise exception 'Unable to derive immutable integration payload'
      using errcode = 'PB001';
  end if;

  insert into public.integration_jobs (
    organization_id,
    booking_id,
    job_type,
    idempotency_key,
    payload
  )
  select
    p_organization_id,
    new_booking_id,
    job.job_type,
    'booking:' || new_booking_id::text || ':' || job.job_type || ':v1',
    job_payload
  from (
    values
      ('quickbooks.invoice.create'::text),
      ('google_calendar.event.create'::text),
      ('email.booking.confirmation'::text),
      ('email.admin.new_booking'::text),
      ('push.admin.new_booking'::text)
  ) as job(job_type)
  where job.job_type <> 'quickbooks.invoice.create'
     or invoice_timing = 'at_booking';

  return pg_catalog.jsonb_build_object(
    'booking_id', new_booking_id,
    'property_id', new_property_id,
    'scheduled_ends_at', scheduled_ends_at,
    'replayed', false
  );
end;
$$;

create or replace function public.claim_integration_job(
  p_organization_id uuid,
  p_booking_id uuid,
  p_job_type text,
  p_worker_id text,
  p_lease_token uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  claimed record;
begin
  if p_lease_token is null or nullif(pg_catalog.btrim(p_worker_id), '') is null then
    raise exception 'Integration job lease identity is required'
      using errcode = 'PB003';
  end if;

  -- Expired ambiguous provider attempts are terminalized for reconciliation instead
  -- of being blindly replayed. Email attempts are reclaimable because Resend is
  -- called with the durable provider idempotency key.
  update public.integration_jobs job
  set status = 'dead_letter',
      completed_at = pg_catalog.now(),
      last_error_code = 'lease_expired_ambiguous',
      last_error_message = 'Provider attempt lease expired; manual reconciliation required',
      last_error_at = pg_catalog.now(),
      lease_token = null,
      locked_by = null,
      locked_at = null,
      lease_expires_at = null,
      updated_at = pg_catalog.now()
  where job.organization_id = p_organization_id
    and job.booking_id = p_booking_id
    and job.job_type = p_job_type
    and job.status = 'processing'
    and job.lease_expires_at <= pg_catalog.now()
    and (
      job.job_type not in (
        'email.booking.confirmation',
        'email.admin.new_booking'
      )
      or job.attempts >= job.max_attempts
      or job.created_at <= pg_catalog.now() - interval '23 hours'
    );

  -- Retryable means a provider attempt already happened. Once Resend's
  -- idempotency window is near expiry, another email attempt is unsafe.
  update public.integration_jobs job
  set status = 'dead_letter',
      completed_at = pg_catalog.now(),
      last_error_code = 'provider_idempotency_window_expired',
      last_error_message = 'Email retry exceeded the safe provider idempotency window',
      last_error_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  where job.organization_id = p_organization_id
    and job.booking_id = p_booking_id
    and job.job_type = p_job_type
    and job.status = 'retryable'
    and job.job_type in ('email.booking.confirmation', 'email.admin.new_booking')
    and job.created_at <= pg_catalog.now() - interval '23 hours';

  update public.integration_jobs job
  set status = 'processing',
      attempts = job.attempts + 1,
      lease_token = p_lease_token,
      locked_by = pg_catalog.btrim(p_worker_id),
      locked_at = pg_catalog.now(),
      lease_expires_at = pg_catalog.now() + interval '10 minutes',
      completed_at = null,
      updated_at = pg_catalog.now()
  where job.organization_id = p_organization_id
    and job.booking_id = p_booking_id
    and job.job_type = p_job_type
    and job.attempts < job.max_attempts
    and (
      job.job_type <> 'email.booking.confirmation'
      or not exists (
        select 1
        from public.integration_jobs invoice_job
        where invoice_job.organization_id = job.organization_id
          and invoice_job.booking_id = job.booking_id
          and invoice_job.job_type = 'quickbooks.invoice.create'
          and invoice_job.status not in ('completed', 'skipped', 'cancelled', 'dead_letter')
      )
    )
    and (
      (
        (
          job.status = 'pending'
          or (
            job.status = 'retryable'
            and (
              job.job_type not in ('email.booking.confirmation', 'email.admin.new_booking')
              or job.created_at > pg_catalog.now() - interval '23 hours'
            )
          )
        )
        and job.next_attempt_at <= pg_catalog.now()
      )
      or (
        job.status = 'processing'
        and job.lease_expires_at <= pg_catalog.now()
        and job.created_at > pg_catalog.now() - interval '23 hours'
        and job.job_type in (
          'email.booking.confirmation',
          'email.admin.new_booking'
        )
      )
    )
  returning job.* into claimed;

  if not found then
    return null;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', claimed.id,
    'organization_id', claimed.organization_id,
    'booking_id', claimed.booking_id,
    'job_type', claimed.job_type,
    'payload_version', claimed.payload_version,
    'idempotency_key', claimed.idempotency_key,
    'payload', claimed.payload,
    'dependency_result', case
      when claimed.job_type = 'email.booking.confirmation' then (
        select invoice_job.provider_result
        from public.integration_jobs invoice_job
        where invoice_job.organization_id = claimed.organization_id
          and invoice_job.booking_id = claimed.booking_id
          and invoice_job.job_type = 'quickbooks.invoice.create'
          and invoice_job.status = 'completed'
        limit 1
      )
      else null
    end,
    'attempts', claimed.attempts,
    'max_attempts', claimed.max_attempts,
    'lease_token', p_lease_token
  );
end;
$$;

create or replace function public.finish_integration_job(
  p_organization_id uuid,
  p_job_id uuid,
  p_lease_token uuid,
  p_status text,
  p_provider_external_id text,
  p_provider_result jsonb,
  p_error_code text,
  p_error_message text,
  p_next_attempt_at timestamptz
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed_id uuid;
  current_attempts integer;
  current_max_attempts integer;
  final_status text;
begin
  if p_status not in ('completed', 'skipped', 'retryable', 'dead_letter') then
    raise exception 'Invalid integration job completion status'
      using errcode = 'PB003';
  end if;

  select job.attempts, job.max_attempts
    into current_attempts, current_max_attempts
  from public.integration_jobs job
  where job.id = p_job_id
    and job.organization_id = p_organization_id
    and job.status = 'processing'
    and job.lease_token = p_lease_token
    and job.lease_expires_at > pg_catalog.now()
  for update;

  if not found then
    return false;
  end if;

  final_status := case
    when p_status = 'retryable' and current_attempts >= current_max_attempts
      then 'dead_letter'
    else p_status
  end;

  update public.integration_jobs job
  set status = final_status,
      provider_external_id = nullif(p_provider_external_id, ''),
      provider_result = coalesce(p_provider_result, '{}'::jsonb),
      last_error_code = case
        when final_status in ('retryable', 'dead_letter') then nullif(p_error_code, '')
        else null
      end,
      last_error_message = case
        when final_status in ('retryable', 'dead_letter') then nullif(p_error_message, '')
        else null
      end,
      last_error_at = case
        when final_status in ('retryable', 'dead_letter') then pg_catalog.now()
        else null
      end,
      next_attempt_at = case
        when final_status = 'retryable'
          then coalesce(p_next_attempt_at, pg_catalog.now() + interval '5 minutes')
        else job.next_attempt_at
      end,
      completed_at = case
        when final_status in ('completed', 'skipped', 'dead_letter') then pg_catalog.now()
        else null
      end,
      lease_token = null,
      locked_by = null,
      locked_at = null,
      lease_expires_at = null,
      updated_at = pg_catalog.now()
  where job.id = p_job_id
    and job.organization_id = p_organization_id
    and job.status = 'processing'
    and job.lease_token = p_lease_token
  returning job.id into changed_id;

  return changed_id is not null;
end;
$$;

revoke all on function public.is_valid_booking_integration_payload(jsonb, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.is_valid_booking_integration_payload(jsonb, uuid, uuid)
  to service_role;

revoke all on function public.create_public_booking_with_jobs(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) from public, anon, authenticated;
grant execute on function public.create_public_booking_with_jobs(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) to service_role;

revoke all on function public.claim_integration_job(uuid, uuid, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_integration_job(uuid, uuid, text, text, uuid)
  to service_role;

revoke all on function public.finish_integration_job(
  uuid, uuid, uuid, text, text, jsonb, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.finish_integration_job(
  uuid, uuid, uuid, text, text, jsonb, text, text, timestamptz
) to service_role;

comment on function public.create_public_booking_with_jobs(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) is
  'Atomically derives tenant catalog pricing/duration, reuses or creates property, creates booking + snapshots, and commits durable integration jobs.';
comment on function public.claim_integration_job(uuid, uuid, text, text, uuid) is
  'Leases pending/retryable work, reclaims expired idempotent email attempts only inside a 23-hour provider window, and terminalizes older or ambiguous attempts.';
comment on function public.finish_integration_job(
  uuid, uuid, uuid, text, text, jsonb, text, text, timestamptz
) is
  'Completes a leased integration job only when tenant, job, and lease token all match.';

-- ============================================================================
-- End supabase/migrations/20260718202432_atomic_public_booking_outbox.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260719124500_integration_outbox_recovery_reconciliation.sql
-- ============================================================================

-- Add scheduled recovery discovery and operator reconciliation without changing
-- immutable job identity, lease fencing, provider idempotency, or ambiguity rules.

alter table public.integration_jobs
  add column if not exists reconciled_at timestamptz,
  add column if not exists reconciled_by uuid,
  add column if not exists reconciliation_category text,
  add column if not exists reconciliation_note text;

alter table public.integration_jobs
  add constraint integration_jobs_reconciliation_audit_check check (
    (reconciled_at is null
      and reconciled_by is null
      and reconciliation_category is null
      and reconciliation_note is null)
    or
    (reconciled_at is not null
      and reconciled_by is not null
      and reconciliation_category in (
        'provider_confirmed_completed',
        'provider_confirmed_absent',
        'duplicate_resolved',
        'accepted_manual_resolution'
      )
      and pg_catalog.char_length(reconciliation_note) between 10 and 2000)
  );

create or replace function public.preserve_integration_job_reconciliation_audit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.reconciled_at is not null
    and (
      new.reconciled_at,
      new.reconciled_by,
      new.reconciliation_category,
      new.reconciliation_note
    ) is distinct from (
      old.reconciled_at,
      old.reconciled_by,
      old.reconciliation_category,
      old.reconciliation_note
    )
  then
    raise exception 'Completed integration reconciliation audit is immutable'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger preserve_integration_job_reconciliation_audit_trigger
before update on public.integration_jobs
for each row execute function public.preserve_integration_job_reconciliation_audit();

-- A retryable state means a mutation can be attempted again automatically.
-- Only Resend jobs have a durable provider idempotency key and bounded window.
update public.integration_jobs job
set status = 'dead_letter',
    completed_at = pg_catalog.now(),
    last_error_code = 'unsafe_retryable_status',
    last_error_message = 'Non-email provider work cannot be automatically retried',
    last_error_at = pg_catalog.now(),
    lease_token = null,
    locked_by = null,
    locked_at = null,
    lease_expires_at = null,
    updated_at = pg_catalog.now()
where job.status = 'retryable'
  and job.job_type not in (
    'email.booking.confirmation',
    'email.admin.new_booking'
  );

alter table public.integration_jobs
  add constraint integration_jobs_retryable_email_only_check check (
    status <> 'retryable'
    or job_type in (
      'email.booking.confirmation',
      'email.admin.new_booking'
    )
  );

create index integration_jobs_unresolved_exceptions_idx
  on public.integration_jobs(organization_id, updated_at desc, id)
  where reconciled_at is null
    and status in ('retryable', 'dead_letter', 'processing');

create or replace function public.list_due_integration_jobs(
  p_limit integer,
  p_dispatch_not_before timestamptz
)
returns table (
  organization_id uuid,
  booking_id uuid,
  job_type text
)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception 'Integration dispatch limit must be between 1 and 50'
      using errcode = 'PB003';
  end if;
  if p_dispatch_not_before is null
    or not pg_catalog.isfinite(p_dispatch_not_before)
  then
    raise exception 'Integration dispatch watermark is required'
      using errcode = 'PB003';
  end if;

  return query
  with eligible as (
    select
      job.organization_id,
      job.booking_id,
      job.job_type,
      job.id,
      job.created_at,
      case
        when job.status = 'processing' then job.lease_expires_at
        else job.next_attempt_at
      end as due_at,
      case job.job_type
        when 'quickbooks.invoice.create' then 1
        when 'google_calendar.event.create' then 2
        when 'email.booking.confirmation' then 3
        when 'email.admin.new_booking' then 4
        when 'push.admin.new_booking' then 5
        else 99
      end as job_priority
    from public.integration_jobs job
    join public.bookings booking
      on booking.organization_id = job.organization_id
     and booking.id = job.booking_id
    where job.created_at >= p_dispatch_not_before
      and (
        (
          job.status = 'pending'
          and job.attempts < job.max_attempts
          and job.next_attempt_at <= pg_catalog.now()
        )
        or (
          job.status = 'retryable'
          and job.attempts < job.max_attempts
          and job.job_type in (
            'email.booking.confirmation',
            'email.admin.new_booking'
          )
          and job.next_attempt_at <= pg_catalog.now()
        )
        or (
          job.status = 'processing'
          and job.lease_expires_at <= pg_catalog.now()
        )
      )
  ), booking_heads as (
    select eligible.*,
      pg_catalog.row_number() over (
        partition by eligible.organization_id, eligible.booking_id
        order by eligible.job_priority, eligible.due_at, eligible.created_at, eligible.id
      ) as booking_position
    from eligible
  ), tenant_ranked as (
    select booking_heads.*,
      pg_catalog.row_number() over (
        partition by booking_heads.organization_id
        order by booking_heads.booking_position, booking_heads.due_at,
          booking_heads.job_priority, booking_heads.created_at,
          booking_heads.booking_id, booking_heads.id
      ) as tenant_position
    from booking_heads
  )
  select
    tenant_ranked.organization_id,
    tenant_ranked.booking_id,
    tenant_ranked.job_type
  from tenant_ranked
  order by
    tenant_ranked.tenant_position,
    tenant_ranked.due_at,
    tenant_ranked.job_priority,
    tenant_ranked.organization_id,
    tenant_ranked.booking_id
  limit p_limit;
end;
$$;

create or replace function public.reconcile_integration_job(
  p_organization_id uuid,
  p_job_id uuid,
  p_category text,
  p_note text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  changed_id uuid;
begin
  if actor_id is null then
    raise exception 'Authentication is required'
      using errcode = '42501';
  end if;
  if pg_catalog.btrim(coalesce(p_category, '')) not in (
    'provider_confirmed_completed',
    'provider_confirmed_absent',
    'duplicate_resolved',
    'accepted_manual_resolution'
  ) then
    raise exception 'A valid reconciliation category is required'
      using errcode = 'PB003';
  end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_note, ''))) not between 10 and 2000 then
    raise exception 'Reconciliation note must be between 10 and 2000 characters'
      using errcode = 'PB003';
  end if;
  if not exists (
    select 1
    from public.organization_members membership
    join public.profiles profile
      on profile.id = membership.profile_id
     and profile.organization_id = membership.organization_id
     and profile.archived_at is null
    where membership.organization_id = p_organization_id
      and membership.profile_id = actor_id
      and membership.role in ('owner', 'admin')
  ) then
    raise exception 'Organization admin access is required'
      using errcode = '42501';
  end if;

  update public.integration_jobs job
  set reconciled_at = pg_catalog.now(),
      reconciled_by = actor_id,
      reconciliation_category = pg_catalog.btrim(p_category),
      reconciliation_note = pg_catalog.btrim(p_note),
      updated_at = pg_catalog.now()
  where job.organization_id = p_organization_id
    and job.id = p_job_id
    and job.status = 'dead_letter'
    and job.reconciled_at is null
  returning job.id into changed_id;

  return changed_id is not null;
end;
$$;

-- Preserve the existing claim behavior while bounding stored worker identity.
create or replace function public.claim_integration_job(
  p_organization_id uuid,
  p_booking_id uuid,
  p_job_type text,
  p_worker_id text,
  p_lease_token uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  claimed record;
begin
  if p_lease_token is null
    or nullif(pg_catalog.btrim(p_worker_id), '') is null
    or pg_catalog.char_length(p_worker_id) > 96
  then
    raise exception 'Integration job lease identity is required and bounded'
      using errcode = 'PB003';
  end if;

  -- Cancellation is authoritative at claim time. Unleased work is terminalized
  -- without a provider call; an expired processing lease remains ambiguous.
  update public.integration_jobs job
  set status = 'cancelled',
      completed_at = pg_catalog.now(),
      last_error_code = 'booking_cancelled',
      last_error_message = 'Booking was cancelled before integration dispatch',
      last_error_at = pg_catalog.now(),
      lease_token = null,
      locked_by = null,
      locked_at = null,
      lease_expires_at = null,
      updated_at = pg_catalog.now()
  from public.bookings booking
  where job.organization_id = p_organization_id
    and job.booking_id = p_booking_id
    and job.job_type = p_job_type
    and booking.organization_id = job.organization_id
    and booking.id = job.booking_id
    and booking.status = 'cancelled'
    and job.status in ('pending', 'retryable');

  update public.integration_jobs job
  set status = 'dead_letter',
      completed_at = pg_catalog.now(),
      last_error_code = 'lease_expired_ambiguous',
      last_error_message = 'Provider attempt lease expired after booking cancellation; reconciliation required',
      last_error_at = pg_catalog.now(),
      lease_token = null,
      locked_by = null,
      locked_at = null,
      lease_expires_at = null,
      updated_at = pg_catalog.now()
  from public.bookings booking
  where job.organization_id = p_organization_id
    and job.booking_id = p_booking_id
    and job.job_type = p_job_type
    and booking.organization_id = job.organization_id
    and booking.id = job.booking_id
    and booking.status = 'cancelled'
    and job.status = 'processing'
    and job.lease_expires_at <= pg_catalog.now();

  update public.integration_jobs job
  set status = 'dead_letter',
      completed_at = pg_catalog.now(),
      last_error_code = 'lease_expired_ambiguous',
      last_error_message = 'Provider attempt lease expired; manual reconciliation required',
      last_error_at = pg_catalog.now(),
      lease_token = null,
      locked_by = null,
      locked_at = null,
      lease_expires_at = null,
      updated_at = pg_catalog.now()
  where job.organization_id = p_organization_id
    and job.booking_id = p_booking_id
    and job.job_type = p_job_type
    and job.status = 'processing'
    and job.lease_expires_at <= pg_catalog.now()
    and (
      job.job_type not in (
        'email.booking.confirmation',
        'email.admin.new_booking'
      )
      or job.attempts >= job.max_attempts
      or job.created_at <= pg_catalog.now() - interval '23 hours'
    );

  update public.integration_jobs job
  set status = 'dead_letter',
      completed_at = pg_catalog.now(),
      last_error_code = 'provider_idempotency_window_expired',
      last_error_message = 'Email retry exceeded the safe provider idempotency window',
      last_error_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  where job.organization_id = p_organization_id
    and job.booking_id = p_booking_id
    and job.job_type = p_job_type
    and job.status = 'retryable'
    and job.job_type in ('email.booking.confirmation', 'email.admin.new_booking')
    and job.created_at <= pg_catalog.now() - interval '23 hours';

  update public.integration_jobs job
  set status = 'processing',
      attempts = job.attempts + 1,
      lease_token = p_lease_token,
      locked_by = pg_catalog.btrim(p_worker_id),
      locked_at = pg_catalog.now(),
      lease_expires_at = pg_catalog.now() + interval '10 minutes',
      completed_at = null,
      updated_at = pg_catalog.now()
  where job.organization_id = p_organization_id
    and job.booking_id = p_booking_id
    and job.job_type = p_job_type
    and job.attempts < job.max_attempts
    and exists (
      select 1
      from public.bookings booking
      where booking.organization_id = job.organization_id
        and booking.id = job.booking_id
        and booking.status <> 'cancelled'
    )
    and (
      job.job_type <> 'email.booking.confirmation'
      or not exists (
        select 1
        from public.integration_jobs invoice_job
        where invoice_job.organization_id = job.organization_id
          and invoice_job.booking_id = job.booking_id
          and invoice_job.job_type = 'quickbooks.invoice.create'
          and invoice_job.status not in ('completed', 'skipped', 'cancelled', 'dead_letter')
      )
    )
    and (
      (
        (
          job.status = 'pending'
          or (
            job.status = 'retryable'
            and job.job_type in (
              'email.booking.confirmation',
              'email.admin.new_booking'
            )
            and job.created_at > pg_catalog.now() - interval '23 hours'
          )
        )
        and job.next_attempt_at <= pg_catalog.now()
      )
      or (
        job.status = 'processing'
        and job.lease_expires_at <= pg_catalog.now()
        and job.created_at > pg_catalog.now() - interval '23 hours'
        and job.job_type in (
          'email.booking.confirmation',
          'email.admin.new_booking'
        )
      )
    )
  returning job.* into claimed;

  if not found then
    return null;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', claimed.id,
    'organization_id', claimed.organization_id,
    'booking_id', claimed.booking_id,
    'job_type', claimed.job_type,
    'payload_version', claimed.payload_version,
    'idempotency_key', claimed.idempotency_key,
    'payload', claimed.payload,
    'dependency_result', case
      when claimed.job_type = 'email.booking.confirmation' then (
        select invoice_job.provider_result
        from public.integration_jobs invoice_job
        where invoice_job.organization_id = claimed.organization_id
          and invoice_job.booking_id = claimed.booking_id
          and invoice_job.job_type = 'quickbooks.invoice.create'
          and invoice_job.status = 'completed'
        limit 1
      )
      else null
    end,
    'attempts', claimed.attempts,
    'max_attempts', claimed.max_attempts,
    'lease_token', p_lease_token
  );
end;
$$;

revoke all on function public.list_due_integration_jobs(integer, timestamptz)
  from public, anon, authenticated;
grant execute on function public.list_due_integration_jobs(integer, timestamptz)
  to service_role;

revoke all on function public.reconcile_integration_job(uuid, uuid, text, text)
  from public, anon, service_role;
grant execute on function public.reconcile_integration_job(uuid, uuid, text, text)
  to authenticated;

revoke all on function public.claim_integration_job(uuid, uuid, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_integration_job(uuid, uuid, text, text, uuid)
  to service_role;

comment on function public.list_due_integration_jobs(integer, timestamptz) is
  'Service-only identities list for tenant-fair scheduled recovery, bounded by a rollout cutoff.';
comment on function public.reconcile_integration_job(uuid, uuid, text, text) is
  'Single-use tenant-admin audit acknowledgement for an unresolved dead-letter job; never retries provider work.';

-- ============================================================================
-- End supabase/migrations/20260719124500_integration_outbox_recovery_reconciliation.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260720120000_beta_company_invitations.sql
-- ============================================================================

-- Durable private-beta invitation state machine and hidden onboarding tenants.
-- Raw bearer tokens are never stored; only SHA-256 hex hashes are persisted.

set lock_timeout = '5s';

create table public.beta_company_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  token_hash text not null unique,
  invited_by uuid not null,
  created_at timestamptz not null default pg_catalog.now(),
  expires_at timestamptz not null,
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'confirmed', 'unconfirmed')),
  delivery_attempted_at timestamptz,
  status text not null default 'issued'
    check (status in ('issued', 'provisioning', 'completed', 'revoked', 'reconciliation_required')),
  revoked_at timestamptz,
  consumed_at timestamptz,
  organization_id uuid unique,
  auth_user_id uuid unique,
  auth_provisioning_key text,
  provisioning_deadline timestamptz,
  admin_name text,
  company_name text,
  company_slug text,
  primary_color text,
  accent_color text,
  copy_catalog boolean,
  source_catalog_organization_id uuid,
  constraint beta_company_invites_email_normalized_check
    check (email = lower(btrim(email)) and position('@' in email) > 1),
  constraint beta_company_invites_token_hash_check
    check (length(token_hash) = 64 and token_hash ~ '^[0-9a-f]{64}$'),
  constraint beta_company_invites_auth_provisioning_key_check
    check (
      auth_provisioning_key is null
      or (
        length(auth_provisioning_key) = 64
        and auth_provisioning_key ~ '^[0-9a-f]{64}$'
      )
    ),
  constraint beta_company_invites_expiry_check check (expires_at > created_at),
  constraint beta_company_invites_revocation_check
    check ((status = 'revoked') = (revoked_at is not null)),
  constraint beta_company_invites_completion_check
    check ((status = 'completed') = (consumed_at is not null)),
  constraint beta_company_invites_terminal_state_check
    check (not (consumed_at is not null and revoked_at is not null))
);

alter table public.organizations
  add column lifecycle_status text not null default 'active'
    check (lifecycle_status in ('onboarding', 'active', 'suspended')),
  add column beta_invitation_id uuid unique
    references public.beta_company_invites(id) on delete restrict;

alter table public.beta_company_invites
  add constraint beta_company_invites_organization_fkey
  foreign key (organization_id) references public.organizations(id) on delete restrict;

create index beta_company_invites_email_created_idx
  on public.beta_company_invites (email, created_at desc);

alter table public.beta_company_invites enable row level security;

create or replace function public.guard_beta_auth_email_reservation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_email text := lower(btrim(new.email));
  reservation record;
begin
  if normalized_email is null or normalized_email = '' then
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(normalized_email, 0)
  );

  select b.id, b.status, b.auth_provisioning_key
  into reservation
  from public.beta_company_invites b
  where b.email = normalized_email
    and b.status in ('issued', 'provisioning', 'reconciliation_required')
  order by b.created_at desc
  limit 1;

  if not found then
    return new;
  end if;

  if reservation.status <> 'provisioning'
     or reservation.auth_provisioning_key is null
     or coalesce(new.raw_user_meta_data ->> 'beta_provisioning_key', '')
        <> reservation.auth_provisioning_key then
    raise exception 'email is reserved for beta company provisioning';
  end if;

  return new;
end;
$$;

create trigger guard_beta_auth_email_reservation
before insert or update of email on auth.users
for each row execute function public.guard_beta_auth_email_reservation();

create or replace function public.protect_beta_organization_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null
     and (
       new.lifecycle_status is distinct from old.lifecycle_status
       or new.beta_invitation_id is distinct from old.beta_invitation_id
     ) then
    raise exception 'organization lifecycle is platform-controlled';
  end if;
  return new;
end;
$$;

create trigger protect_beta_organization_lifecycle
before update of lifecycle_status, beta_invitation_id on public.organizations
for each row execute function public.protect_beta_organization_lifecycle();

create or replace function public.is_beta_platform_actor(p_actor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.organization_members om
      on om.profile_id = p.id
     and om.organization_id = p.organization_id
    where p.id = p_actor_id
      and p.organization_id = '00000000-0000-0000-0000-000000000001'::uuid
      and p.archived_at is null
      and om.role in ('owner', 'admin')
  );
$$;

create or replace function public.find_beta_auth_user_by_email(p_email text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  normalized_email text := lower(btrim(p_email));
  found_count integer;
  auth_row jsonb;
begin
  if normalized_email = '' or position('@' in normalized_email) <= 1 then
    raise exception 'invalid beta invitation email';
  end if;
  select count(*) into found_count
  from auth.users u
  where lower(u.email) = normalized_email;
  if found_count > 1 then
    raise exception 'ambiguous beta auth identity';
  end if;
  select pg_catalog.jsonb_build_object(
    'user_id', u.id,
    'company_invitation_id', u.raw_app_meta_data ->> 'company_invitation_id',
    'has_profile', exists(select 1 from public.profiles p where p.id = u.id)
  ) into auth_row
  from auth.users u
  where lower(u.email) = normalized_email;
  return auth_row;
end;
$$;

create or replace function public.issue_beta_company_invite(
  p_email text,
  p_token_hash text,
  p_invited_by uuid,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_email text := lower(btrim(p_email));
  invite_id uuid;
begin
  if normalized_email = '' or position('@' in normalized_email) <= 1 then
    raise exception 'invalid beta invitation email';
  end if;
  if p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid beta invitation token hash';
  end if;
  if p_expires_at <= pg_catalog.now() + interval '1 hour'
     or p_expires_at > pg_catalog.now() + interval '14 days' then
    raise exception 'invalid beta invitation expiry';
  end if;
  if not public.is_beta_platform_actor(p_invited_by) then
    raise exception 'invalid beta invitation actor';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(normalized_email, 0)
  );

  if exists (
    select 1 from auth.users u where lower(u.email) = normalized_email
  ) then
    raise exception 'that email already has an Auth identity';
  end if;

  update public.beta_company_invites
  set status = 'revoked', revoked_at = pg_catalog.now()
  where email = normalized_email
    and status = 'issued'
    and expires_at <= pg_catalog.now();

  if exists (
    select 1 from public.beta_company_invites b
    where b.email = normalized_email
      and b.status in ('provisioning', 'reconciliation_required')
  ) then
    raise exception 'that email already has company provisioning in progress';
  end if;

  select b.id into invite_id
  from public.beta_company_invites b
  where b.email = normalized_email and b.status = 'issued'
  order by b.created_at desc
  limit 1;
  if invite_id is not null then
    return pg_catalog.jsonb_build_object(
      'id', invite_id,
      'created', false,
      'expires_at', (select b.expires_at from public.beta_company_invites b where b.id = invite_id),
      'delivery_status', (select b.delivery_status from public.beta_company_invites b where b.id = invite_id)
    );
  end if;

  insert into public.beta_company_invites (
    email, token_hash, invited_by, expires_at
  ) values (
    normalized_email, p_token_hash, p_invited_by, p_expires_at
  ) returning id into invite_id;

  return pg_catalog.jsonb_build_object(
    'id', invite_id,
    'created', true,
    'expires_at', p_expires_at,
    'delivery_status', 'pending'
  );
end;
$$;

create or replace function public.mark_beta_company_invite_delivery(
  p_invite_id uuid,
  p_delivery_status text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_delivery_status not in ('confirmed', 'unconfirmed') then
    return false;
  end if;
  update public.beta_company_invites
  set delivery_status = p_delivery_status,
      delivery_attempted_at = pg_catalog.now()
  where id = p_invite_id and status <> 'revoked';
  return found;
end;
$$;

create or replace function public.begin_beta_company_onboarding(
  p_token_hash text,
  p_admin_name text,
  p_company_name text,
  p_company_slug text,
  p_primary_color text,
  p_accent_color text,
  p_copy_catalog boolean,
  p_source_catalog_organization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite public.beta_company_invites%rowtype;
  normalized_admin_name text := btrim(p_admin_name);
  normalized_company_name text := btrim(p_company_name);
  normalized_slug text := lower(btrim(p_company_slug));
  normalized_primary text := lower(btrim(p_primary_color));
  normalized_accent text := lower(btrim(p_accent_color));
  new_organization_id uuid;
  new_auth_provisioning_key text;
begin
  if p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid beta invitation';
  end if;

  select * into invite
  from public.beta_company_invites b
  where b.token_hash = p_token_hash
  for update;

  if not found
     or invite.revoked_at is not null
     or invite.consumed_at is not null
     or invite.expires_at <= pg_catalog.now()
     or invite.status not in ('issued', 'provisioning') then
    raise exception 'invalid beta invitation';
  end if;
  if length(normalized_admin_name) < 2 or length(normalized_admin_name) > 80
     or length(normalized_company_name) < 2 or length(normalized_company_name) > 80
     or normalized_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or length(normalized_slug) > 60
     or normalized_primary !~ '^#[0-9a-f]{6}$'
     or normalized_accent !~ '^#[0-9a-f]{6}$'
     or not exists (
       select 1 from public.organizations o
       where o.id = p_source_catalog_organization_id
     ) then
    raise exception 'invalid beta company details';
  end if;

  if invite.status = 'provisioning' then
    if invite.provisioning_deadline <= pg_catalog.now() then
      update public.beta_company_invites
      set status = 'reconciliation_required'
      where id = invite.id;
      return pg_catalog.jsonb_build_object(
        'invitation_id', invite.id,
        'organization_id', invite.organization_id,
        'email', invite.email,
        'state', 'reconciliation_required'
      );
    end if;
    if invite.admin_name is distinct from normalized_admin_name
       or invite.company_name is distinct from normalized_company_name
       or invite.company_slug is distinct from normalized_slug
       or invite.primary_color is distinct from normalized_primary
       or invite.accent_color is distinct from normalized_accent
       or invite.copy_catalog is distinct from p_copy_catalog
       or invite.source_catalog_organization_id is distinct from p_source_catalog_organization_id then
      raise exception 'company inputs do not match the provisioning attempt';
    end if;
    return pg_catalog.jsonb_build_object(
      'invitation_id', invite.id,
      'organization_id', invite.organization_id,
      'email', invite.email,
      'auth_provisioning_key', invite.auth_provisioning_key,
      'state', 'resumed'
    );
  end if;

  new_organization_id := gen_random_uuid();
  new_auth_provisioning_key := encode(
    extensions.gen_random_bytes(32),
    'hex'
  );
  insert into public.organizations (
    id, name, slug, primary_color, accent_color,
    email_from_name, reply_to_email, admin_notification_email,
    lifecycle_status, beta_invitation_id
  ) values (
    new_organization_id, normalized_company_name, normalized_slug,
    normalized_primary, normalized_accent, normalized_company_name,
    invite.email, invite.email, 'onboarding', invite.id
  );

  update public.beta_company_invites
  set status = 'provisioning',
      organization_id = new_organization_id,
      auth_provisioning_key = new_auth_provisioning_key,
      provisioning_deadline = least(expires_at, pg_catalog.now() + interval '30 minutes'),
      admin_name = normalized_admin_name,
      company_name = normalized_company_name,
      company_slug = normalized_slug,
      primary_color = normalized_primary,
      accent_color = normalized_accent,
      copy_catalog = p_copy_catalog,
      source_catalog_organization_id = p_source_catalog_organization_id
  where id = invite.id;

  return pg_catalog.jsonb_build_object(
    'invitation_id', invite.id,
    'organization_id', new_organization_id,
    'email', invite.email,
    'auth_provisioning_key', new_auth_provisioning_key,
    'state', 'started'
  );
end;
$$;

create or replace function public.complete_beta_company_onboarding(
  p_token_hash text,
  p_auth_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite public.beta_company_invites%rowtype;
begin
  select * into invite
  from public.beta_company_invites b
  where b.token_hash = p_token_hash
  for update;

  if not found then return false; end if;
  if invite.status = 'completed' then
    return invite.auth_user_id = p_auth_user_id;
  end if;
  if invite.status <> 'provisioning'
     or invite.revoked_at is not null
     or invite.consumed_at is not null
     or invite.provisioning_deadline <= pg_catalog.now() then
    return false;
  end if;
  if not exists (
    select 1 from auth.users u
    where u.id = p_auth_user_id
      and lower(u.email) = invite.email
      and u.raw_app_meta_data ->> 'company_invitation_id' = invite.id::text
  ) then
    raise exception 'beta invitation identity mismatch';
  end if;
  if not exists (
    select 1
    from public.organization_members om
    join public.profiles p on p.id = om.profile_id
    where om.organization_id = invite.organization_id
      and om.profile_id = p_auth_user_id
      and om.role = 'owner'
      and p.organization_id = invite.organization_id
      and p.archived_at is null
      and lower(p.email) = invite.email
  ) then
    raise exception 'beta invitation owner mismatch';
  end if;

  update auth.users
  set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
    - 'beta_provisioning_key'
  where id = p_auth_user_id;

  update public.beta_company_invites
  set status = 'completed',
      auth_user_id = p_auth_user_id,
      auth_provisioning_key = null,
      consumed_at = pg_catalog.now()
  where id = invite.id;
  return true;
end;
$$;

create or replace function public.resume_beta_company_onboarding(
  p_invite_id uuid,
  p_actor_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_beta_platform_actor(p_actor_id) then
    raise exception 'invalid beta reconciliation actor';
  end if;
  update public.beta_company_invites b
  set status = 'provisioning',
      provisioning_deadline = pg_catalog.now() + interval '30 minutes'
  where b.id = p_invite_id
    and (
      b.status = 'reconciliation_required'
      or (
        b.status = 'provisioning'
        and b.provisioning_deadline <= pg_catalog.now()
      )
    )
    and b.organization_id is not null;
  return found;
end;
$$;

create or replace function public.revoke_beta_company_invite(
  p_invite_id uuid,
  p_actor_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_beta_platform_actor(p_actor_id) then
    raise exception 'invalid beta invitation actor';
  end if;
  update public.beta_company_invites
  set status = 'revoked', revoked_at = pg_catalog.now()
  where id = p_invite_id and status = 'issued';
  return found;
end;
$$;

create or replace function public.activate_beta_company(
  p_organization_id uuid,
  p_actor_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_beta_platform_actor(p_actor_id) then
    raise exception 'invalid beta activation actor';
  end if;
  update public.organizations o
  set lifecycle_status = 'active'
  where o.id = p_organization_id
    and o.lifecycle_status = 'onboarding'
    and exists (
      select 1 from public.beta_company_invites b
      where b.id = o.beta_invitation_id
        and b.status = 'completed'
        and b.organization_id = o.id
    );
  return found;
end;
$$;

revoke all on table public.beta_company_invites from public, anon, authenticated;
grant select on table public.beta_company_invites to service_role;

revoke all on function public.guard_beta_auth_email_reservation() from public, anon, authenticated;
revoke all on function public.protect_beta_organization_lifecycle() from public, anon, authenticated;
revoke all on function public.is_beta_platform_actor(uuid) from public, anon, authenticated;
grant execute on function public.is_beta_platform_actor(uuid) to service_role;
revoke all on function public.find_beta_auth_user_by_email(text) from public, anon, authenticated;
grant execute on function public.find_beta_auth_user_by_email(text) to service_role;

revoke all on function public.issue_beta_company_invite(text, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.issue_beta_company_invite(text, text, uuid, timestamptz) to service_role;
revoke all on function public.mark_beta_company_invite_delivery(uuid, text) from public, anon, authenticated;
grant execute on function public.mark_beta_company_invite_delivery(uuid, text) to service_role;
revoke all on function public.begin_beta_company_onboarding(text, text, text, text, text, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.begin_beta_company_onboarding(text, text, text, text, text, text, boolean, uuid) to service_role;
revoke all on function public.complete_beta_company_onboarding(text, uuid) from public, anon, authenticated;
grant execute on function public.complete_beta_company_onboarding(text, uuid) to service_role;
revoke all on function public.resume_beta_company_onboarding(uuid, uuid) from public, anon, authenticated;
grant execute on function public.resume_beta_company_onboarding(uuid, uuid) to service_role;
revoke all on function public.revoke_beta_company_invite(uuid, uuid) from public, anon, authenticated;
grant execute on function public.revoke_beta_company_invite(uuid, uuid) to service_role;
revoke all on function public.activate_beta_company(uuid, uuid) from public, anon, authenticated;
grant execute on function public.activate_beta_company(uuid, uuid) to service_role;

comment on table public.beta_company_invites is
  'Private-beta invitation state. Raw bearer and provider tokens are never stored.';

reset lock_timeout;

-- ============================================================================
-- End supabase/migrations/20260720120000_beta_company_invitations.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260720173000_persist_quiet_admin_bookings.sql
-- ============================================================================

-- Persist the admin's quiet-booking choice so later reminders and Calendar
-- reconciliation cannot contact the realtor after creation.

alter table public.bookings
  add column if not exists suppress_realtor_notifications boolean not null default false;

comment on column public.bookings.suppress_realtor_notifications is
  'When true, automatic realtor-facing booking emails, reminders, and Google Calendar attendee invitations are suppressed.';

-- ============================================================================
-- End supabase/migrations/20260720173000_persist_quiet_admin_bookings.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260810173824_aerial_addon_catalog_rules.sql
-- ============================================================================

alter table public.catalog_items
  add column if not exists is_iguide boolean not null default false,
  add column if not exists is_aerial boolean not null default false,
  add column if not exists require_has_media boolean not null default false,
  add column if not exists exclude_has_aerial boolean not null default false;

comment on column public.catalog_items.is_iguide is
  'True when this catalog item includes iGUIDE, floor-plan, or measurement coverage.';
comment on column public.catalog_items.is_aerial is
  'True when this catalog item includes aerial/drone coverage.';
comment on column public.catalog_items.require_has_media is
  'For add-ons, require a selected non-add-on with photo, video, or iGUIDE coverage.';
comment on column public.catalog_items.exclude_has_aerial is
  'For add-ons, hide and reject the item when a selected non-add-on already includes aerial coverage.';

alter table public.catalog_items
  add constraint catalog_item_addon_rules_only
  check (
    kind = 'addon'
    or (require_has_media = false and exclude_has_aerial = false)
  );

update public.catalog_items
set is_iguide = true
where slug in (
  'iguide_measurements',
  'blue_print',
  'social_media_special',
  'social_media_plus',
  'ultimate'
);

update public.catalog_items
set is_aerial = true
where slug in (
  'aerial_photography',
  'social_media_special',
  'social_media_plus',
  'ultimate'
);

insert into public.catalog_items (
  organization_id,
  kind,
  slug,
  name,
  description,
  duration_minutes,
  price_cents,
  taxable,
  active,
  display_order,
  is_aerial,
  require_has_media,
  exclude_has_aerial,
  badge,
  highlight,
  ideal_for
)
values (
  '00000000-0000-0000-0000-000000000001',
  'addon',
  'aerial_add_on',
  'Aerial Add-on',
  'Add aerial stills to a photo, iGUIDE, or video booking when aerial coverage is not already included.',
  30,
  10000,
  true,
  true,
  20,
  true,
  true,
  true,
  'Popular add-on',
  true,
  'Listings that benefit from exterior, lot, or neighbourhood context.'
)
on conflict (organization_id, slug) do update
set
  kind = excluded.kind,
  name = excluded.name,
  description = excluded.description,
  duration_minutes = excluded.duration_minutes,
  price_cents = excluded.price_cents,
  taxable = excluded.taxable,
  active = excluded.active,
  display_order = excluded.display_order,
  is_photo = false,
  is_video = false,
  is_iguide = false,
  is_aerial = excluded.is_aerial,
  require_has_video = false,
  require_has_media = excluded.require_has_media,
  exclude_has_aerial = excluded.exclude_has_aerial,
  badge = excluded.badge,
  highlight = excluded.highlight,
  ideal_for = excluded.ideal_for,
  updated_at = now();

-- Keep the original atomic booking implementation intact and put the new
-- capability checks in a small wrapper. This also preserves the original
-- replay behavior for an already-committed request id.
alter function public.create_public_booking_with_jobs(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) rename to create_public_booking_with_jobs_catalog_v1;

create function public.create_public_booking_with_jobs(
  p_request_id uuid,
  p_organization_id uuid,
  p_owner_id uuid,
  p_street_address text,
  p_city text,
  p_postal_code text,
  p_unit_number text,
  p_scheduled_at timestamptz,
  p_square_footage integer,
  p_is_vacant text,
  p_include_basement boolean,
  p_client_notes text,
  p_service_item_ids uuid[],
  p_add_on_item_ids uuid[],
  p_admin_notification_email text default null,
  p_app_url text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  has_video boolean := false;
  has_media boolean := false;
  has_aerial boolean := false;
begin
  if not exists (
    select 1
    from public.bookings booking
    where booking.organization_id = p_organization_id
      and booking.public_request_id = p_request_id
  ) then
    select
      coalesce(pg_catalog.bool_or(catalog.is_video), false),
      coalesce(
        pg_catalog.bool_or(
          catalog.is_photo or catalog.is_video or catalog.is_iguide
        ),
        false
      ),
      coalesce(pg_catalog.bool_or(catalog.is_aerial), false)
    into has_video, has_media, has_aerial
    from public.catalog_items catalog
    where catalog.id = any(coalesce(p_service_item_ids, '{}'::uuid[]))
      and catalog.organization_id = p_organization_id
      and catalog.active = true
      and catalog.kind in ('bundle', 'a_la_carte');

    if exists (
      select 1
      from public.catalog_items addon
      where addon.id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
        and addon.organization_id = p_organization_id
        and addon.active = true
        and addon.kind = 'addon'
        and (
          (addon.require_has_video and not has_video)
          or (addon.require_has_media and not has_media)
          or (addon.exclude_has_aerial and has_aerial)
        )
    ) then
      raise exception 'Selected add-on is not eligible for these services'
        using errcode = 'PB002';
    end if;
  end if;

  return public.create_public_booking_with_jobs_catalog_v1(
    p_request_id,
    p_organization_id,
    p_owner_id,
    p_street_address,
    p_city,
    p_postal_code,
    p_unit_number,
    p_scheduled_at,
    p_square_footage,
    p_is_vacant,
    p_include_basement,
    p_client_notes,
    p_service_item_ids,
    p_add_on_item_ids,
    p_admin_notification_email,
    p_app_url
  );
end;
$$;

revoke all on function public.create_public_booking_with_jobs(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) from public, anon, authenticated;
grant execute on function public.create_public_booking_with_jobs(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) to service_role;

revoke all on function public.create_public_booking_with_jobs_catalog_v1(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) from public, anon, authenticated;
grant execute on function public.create_public_booking_with_jobs_catalog_v1(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) to service_role;

comment on function public.create_public_booking_with_jobs(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) is
  'Validates tenant catalog and add-on capability rules before delegating to the atomic booking and integration-outbox transaction.';

-- ============================================================================
-- End supabase/migrations/20260810173824_aerial_addon_catalog_rules.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260811225000_canonical_media_releases.sql
-- ============================================================================

-- Canonical Release 1 media control plane.
-- Additive and code-dark: no application path writes these tables yet.

create unique index if not exists properties_organization_id_id_idx
  on public.properties (organization_id, id);
create unique index if not exists bookings_organization_id_id_property_id_idx
  on public.bookings (organization_id, id, property_id);
create unique index if not exists profiles_organization_id_id_idx
  on public.profiles (organization_id, id);
create unique index if not exists listing_websites_organization_id_id_property_id_idx
  on public.listing_websites (organization_id, id, property_id);

create table public.media_batches (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  property_id uuid not null,
  booking_id uuid not null,
  source_provider text not null,
  provider_connection_key text not null,
  provider_job_id text not null,
  provider_revision integer not null default 0,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint media_batches_provider_check check (
    source_provider = pg_catalog.btrim(source_provider)
    and pg_catalog.char_length(source_provider) between 1 and 96
    and provider_connection_key = pg_catalog.btrim(provider_connection_key)
    and pg_catalog.char_length(provider_connection_key) between 1 and 255
    and provider_job_id = pg_catalog.btrim(provider_job_id)
    and pg_catalog.char_length(provider_job_id) between 1 and 255
    and provider_revision >= 0
  ),
  constraint media_batches_organization_id_id_key unique (organization_id, id),
  constraint media_batches_org_id_property_id_key
    unique (organization_id, id, property_id),
  constraint media_batches_org_id_property_id_booking_id_key
    unique (organization_id, id, property_id, booking_id),
  constraint media_batches_provider_identity_key
    unique (
      organization_id, source_provider, provider_connection_key,
      provider_job_id, provider_revision
    ),
  constraint media_batches_provider_anchor_key
    unique (
      organization_id, id, property_id, source_provider,
      provider_connection_key, provider_job_id, provider_revision
    ),
  constraint media_batches_property_fkey
    foreign key (organization_id, property_id)
    references public.properties (organization_id, id) on delete restrict,
  constraint media_batches_booking_fkey
    foreign key (organization_id, booking_id, property_id)
    references public.bookings (organization_id, id, property_id) on delete restrict,
  constraint media_batches_created_by_fkey
    foreign key (organization_id, created_by)
    references public.profiles (organization_id, id) on delete restrict
);

create table public.media_assets (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  property_id uuid not null,
  batch_id uuid not null,
  source_provider text not null,
  provider_connection_key text not null,
  provider_job_id text not null,
  provider_output_id text not null,
  provider_revision integer not null default 0,
  media_kind text not null default 'image',
  original_filename text,
  capture_sequence integer,
  created_at timestamptz not null default now(),
  constraint media_assets_provider_check check (
    source_provider = pg_catalog.btrim(source_provider)
    and pg_catalog.char_length(source_provider) between 1 and 96
    and provider_connection_key = pg_catalog.btrim(provider_connection_key)
    and pg_catalog.char_length(provider_connection_key) between 1 and 255
    and provider_job_id = pg_catalog.btrim(provider_job_id)
    and pg_catalog.char_length(provider_job_id) between 1 and 255
    and provider_output_id = pg_catalog.btrim(provider_output_id)
    and pg_catalog.char_length(provider_output_id) between 1 and 255
    and provider_revision >= 0
  ),
  constraint media_assets_kind_check
    check (media_kind in ('image', 'video', 'floor_plan', 'document')),
  constraint media_assets_filename_check check (
    original_filename is null or (
      pg_catalog.char_length(original_filename) between 1 and 255
      and original_filename !~ '[\\/[:cntrl:]]'
    )
  ),
  constraint media_assets_sequence_check check (capture_sequence is null or capture_sequence >= 0),
  constraint media_assets_organization_id_id_key unique (organization_id, id),
  constraint media_assets_anchor_key unique (organization_id, id, property_id, batch_id),
  constraint media_assets_provider_output_key unique (
    organization_id, provider_connection_key, provider_job_id,
    provider_output_id, provider_revision
  ),
  constraint media_assets_batch_output_key
    unique (organization_id, batch_id, provider_output_id, provider_revision),
  constraint media_assets_batch_fkey foreign key (
    organization_id, batch_id, property_id, source_provider,
    provider_connection_key, provider_job_id, provider_revision
  ) references public.media_batches (
    organization_id, id, property_id, source_provider,
    provider_connection_key, provider_job_id, provider_revision
  ) on delete restrict
);

create table public.media_versions (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  property_id uuid not null,
  batch_id uuid not null,
  asset_id uuid not null,
  version_number integer not null,
  parent_version_id uuid,
  ingest_state text not null default 'discovered',
  object_tier text,
  bucket_name text,
  object_key text,
  sha256 bytea,
  byte_size bigint,
  mime_type text,
  width_px integer,
  height_px integer,
  edit_class text not null default 'original',
  disclosure_class text not null default 'none',
  rights_effective_at timestamptz,
  rights_expires_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint media_versions_number_check check (version_number >= 1),
  constraint media_versions_ingest_state_check check (ingest_state in (
    'discovered', 'url_ready', 'fetching', 'quarantined', 'validating', 'scanning',
    'accepted', 'deriving', 'review_pending', 'retryable', 'source_expired',
    'reconciliation_required', 'rejected', 'dead_letter'
  )),
  constraint media_versions_object_tier_check
    check (object_tier is null or object_tier in ('quarantine', 'master')),
  constraint media_versions_edit_class_check
    check (edit_class in ('original', 'corrective', 'hdr', 'virtual_staging', 'generative')),
  constraint media_versions_disclosure_class_check
    check (disclosure_class in ('none', 'virtually_staged', 'material_edit')),
  constraint media_versions_rights_check
    check (rights_expires_at is null or rights_effective_at is null or rights_expires_at > rights_effective_at),
  constraint media_versions_dimensions_check check (
    (byte_size is null or byte_size > 0)
    and (width_px is null or width_px > 0)
    and (height_px is null or height_px > 0)
  ),
  constraint media_versions_sha256_check
    check (sha256 is null or pg_catalog.octet_length(sha256) = 32),
  constraint media_versions_object_key_check check (
    object_key is null or (
      pg_catalog.char_length(object_key) between 1 and 1024
      and object_key !~ '(^|/)\.\.(/|$)'
      and object_key !~ '(^/|[\\[:cntrl:]])'
    )
  ),
  constraint media_versions_accepted_check check (
    (accepted_at is null and ingest_state not in ('accepted', 'deriving', 'review_pending'))
    or (
      accepted_at is not null
      and ingest_state in ('accepted', 'deriving', 'review_pending', 'reconciliation_required')
      and object_tier = 'master'
      and bucket_name is not null and pg_catalog.char_length(bucket_name) between 1 and 255
      and object_key is not null and sha256 is not null and byte_size is not null
      and mime_type is not null and pg_catalog.char_length(mime_type) between 1 and 255
      and width_px is not null and height_px is not null
    )
  ),
  constraint media_versions_organization_id_id_key unique (organization_id, id),
  constraint media_versions_asset_revision_key unique (organization_id, asset_id, version_number),
  constraint media_versions_anchor_key unique (organization_id, id, asset_id, property_id, batch_id),
  constraint media_versions_release_anchor_key unique (organization_id, id, property_id, batch_id),
  constraint media_versions_asset_fkey foreign key (
    organization_id, asset_id, property_id, batch_id
  ) references public.media_assets (
    organization_id, id, property_id, batch_id
  ) on delete restrict,
  constraint media_versions_parent_fkey foreign key (
    organization_id, parent_version_id, asset_id, property_id, batch_id
  ) references public.media_versions (
    organization_id, id, asset_id, property_id, batch_id
  ) on delete restrict
);

create unique index media_versions_accepted_sha256_idx
  on public.media_versions (organization_id, sha256)
  where accepted_at is not null;

create table public.media_derivatives (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  property_id uuid not null,
  batch_id uuid not null,
  source_version_id uuid not null,
  profile_id text not null,
  profile_version integer not null,
  derivative_class text not null,
  profile_status text not null,
  status text not null default 'queued',
  bucket_name text,
  object_key text,
  sha256 bytea,
  byte_size bigint,
  mime_type text,
  width_px integer,
  height_px integer,
  ready_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint media_derivatives_profile_id_check check (profile_id in (
    'original.camera.v1', 'client.fullres.share.v1',
    'ontario.proptx.provisional.2026-08-11.v1',
    'web.listing.320.v1', 'web.listing.640.v1', 'web.listing.1280.v1',
    'web.listing.2048.v1', 'thumbnail.admin.320.v1'
  )),
  constraint media_derivatives_profile_version_check check (profile_version >= 1),
  constraint media_derivatives_class_check
    check (derivative_class in ('master', 'full_res', 'mls', 'web', 'thumbnail')),
  constraint media_derivatives_profile_status_check
    check (profile_status in ('defined', 'provisional')),
  constraint media_derivatives_status_check check (
    status in ('queued', 'processing', 'ready', 'retryable', 'rejected', 'dead_letter')
  ),
  constraint media_derivatives_sha256_check
    check (sha256 is null or pg_catalog.octet_length(sha256) = 32),
  constraint media_derivatives_dimensions_check check (
    (byte_size is null or byte_size > 0)
    and (width_px is null or width_px > 0)
    and (height_px is null or height_px > 0)
  ),
  constraint media_derivatives_object_key_check check (
    object_key is null or (
      pg_catalog.char_length(object_key) between 1 and 1024
      and object_key !~ '(^|/)\.\.(/|$)'
      and object_key !~ '(^/|[\\[:cntrl:]])'
    )
  ),
  constraint media_derivatives_ready_check check (
    (status <> 'ready' and ready_at is null)
    or (
      status = 'ready' and ready_at is not null
      and bucket_name is not null and object_key is not null
      and sha256 is not null and byte_size is not null and mime_type is not null
      and width_px is not null and height_px is not null
    )
  ),
  constraint media_derivatives_organization_id_id_key unique (organization_id, id),
  constraint media_derivatives_profile_key unique (
    organization_id, source_version_id, profile_id, profile_version
  ),
  constraint media_derivatives_anchor_key unique (
    organization_id, id, source_version_id, property_id, batch_id
  ),
  constraint media_derivatives_source_fkey foreign key (
    organization_id, source_version_id, property_id, batch_id
  ) references public.media_versions (
    organization_id, id, property_id, batch_id
  ) on delete restrict
);

create table public.provider_events (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  provider text not null,
  provider_connection_key text not null,
  provider_event_id text not null,
  event_type text not null,
  batch_id uuid,
  payload_sha256 bytea not null,
  payload_redacted jsonb not null default '{}'::jsonb,
  occurred_at timestamptz,
  received_at timestamptz not null default now(),
  constraint provider_events_identity_check check (
    provider = pg_catalog.btrim(provider) and pg_catalog.char_length(provider) between 1 and 96
    and provider_connection_key = pg_catalog.btrim(provider_connection_key)
    and pg_catalog.char_length(provider_connection_key) between 1 and 255
    and provider_event_id = pg_catalog.btrim(provider_event_id)
    and pg_catalog.char_length(provider_event_id) between 1 and 255
    and event_type = pg_catalog.btrim(event_type)
    and pg_catalog.char_length(event_type) between 1 and 128
  ),
  constraint provider_events_payload_check check (
    pg_catalog.octet_length(payload_sha256) = 32
    and pg_catalog.jsonb_typeof(payload_redacted) = 'object'
    and pg_catalog.octet_length(payload_redacted::text) <= 65536
  ),
  constraint provider_events_organization_id_id_key unique (organization_id, id),
  constraint provider_events_external_key unique (
    organization_id, provider, provider_connection_key, provider_event_id
  ),
  constraint provider_events_batch_fkey foreign key (organization_id, batch_id)
    references public.media_batches (organization_id, id) on delete restrict
);

create table public.media_ingest_jobs (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  property_id uuid not null,
  batch_id uuid not null,
  provider_event_id uuid,
  job_kind text not null,
  idempotency_key text not null,
  state text not null default 'discovered',
  attempts integer not null default 0,
  max_attempts integer not null default 8,
  next_attempt_at timestamptz not null default now(),
  last_error_code text,
  last_error_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint media_ingest_jobs_kind_check check (job_kind in ('ingest', 'derive', 'package')),
  constraint media_ingest_jobs_state_check check (state in (
    'discovered', 'url_ready', 'fetching', 'quarantined', 'validating', 'scanning',
    'accepted', 'deriving', 'review_pending', 'retryable', 'source_expired',
    'reconciliation_required', 'rejected', 'dead_letter'
  )),
  constraint media_ingest_jobs_attempts_check
    check (max_attempts between 1 and 100 and attempts between 0 and max_attempts),
  constraint media_ingest_jobs_idempotency_check
    check (idempotency_key = pg_catalog.btrim(idempotency_key) and pg_catalog.char_length(idempotency_key) between 1 and 255),
  constraint media_ingest_jobs_error_check
    check (last_error_code is null or pg_catalog.char_length(last_error_code) between 1 and 96),
  constraint media_ingest_jobs_terminal_check check (
    state not in ('review_pending', 'rejected', 'dead_letter') or completed_at is not null
  ),
  constraint media_ingest_jobs_organization_id_id_key unique (organization_id, id),
  constraint media_ingest_jobs_idempotency_key unique (organization_id, idempotency_key),
  constraint media_ingest_jobs_anchor_key unique (organization_id, id, property_id, batch_id),
  constraint media_ingest_jobs_batch_fkey foreign key (organization_id, batch_id, property_id)
    references public.media_batches (organization_id, id, property_id) on delete restrict,
  constraint media_ingest_jobs_provider_event_fkey foreign key (organization_id, provider_event_id)
    references public.provider_events (organization_id, id) on delete restrict
);

create table public.media_job_attempts (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  property_id uuid not null,
  batch_id uuid not null,
  job_id uuid not null,
  attempt_number integer not null,
  worker_id text not null,
  outcome text not null,
  error_code text,
  started_at timestamptz not null,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  constraint media_job_attempts_number_check check (attempt_number >= 1),
  constraint media_job_attempts_worker_check
    check (worker_id = pg_catalog.btrim(worker_id) and pg_catalog.char_length(worker_id) between 1 and 96),
  constraint media_job_attempts_outcome_check check (
    outcome in ('processing', 'succeeded', 'retryable', 'reconciliation_required', 'rejected', 'dead_letter')
  ),
  constraint media_job_attempts_finished_check check (
    (outcome = 'processing' and finished_at is null)
    or (outcome <> 'processing' and finished_at is not null and finished_at >= started_at)
  ),
  constraint media_job_attempts_error_check
    check (error_code is null or pg_catalog.char_length(error_code) between 1 and 96),
  constraint media_job_attempts_organization_id_id_key unique (organization_id, id),
  constraint media_job_attempts_number_key unique (organization_id, job_id, attempt_number),
  constraint media_job_attempts_job_fkey foreign key (organization_id, job_id, property_id, batch_id)
    references public.media_ingest_jobs (organization_id, id, property_id, batch_id) on delete restrict
);

create table public.gallery_releases (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  property_id uuid not null,
  batch_id uuid not null,
  revision_number integer not null,
  supersedes_release_id uuid,
  state text not null default 'draft',
  manifest_version integer not null default 1,
  manifest jsonb,
  manifest_sha256 bytea,
  approved_by uuid,
  approved_at timestamptz,
  withdrawn_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint gallery_releases_revision_check check (revision_number >= 1 and manifest_version >= 1),
  constraint gallery_releases_state_check check (state in (
    'draft', 'review_pending', 'changes_requested', 'revision_processing',
    'approved', 'packaging', 'ready', 'published', 'superseded', 'withdrawn'
  )),
  constraint gallery_releases_manifest_check check (
    manifest is null or (
      pg_catalog.jsonb_typeof(manifest) = 'object'
      and pg_catalog.octet_length(manifest::text) <= 1048576
    )
  ),
  constraint gallery_releases_hash_check
    check (manifest_sha256 is null or pg_catalog.octet_length(manifest_sha256) = 32),
  constraint gallery_releases_approval_check check (
    state not in ('approved', 'packaging', 'ready', 'published', 'superseded') or (
      manifest is not null and manifest_sha256 is not null
      and approved_by is not null and approved_at is not null
    )
  ),
  constraint gallery_releases_withdrawal_check check (
    (state = 'withdrawn' and withdrawn_at is not null)
    or (state <> 'withdrawn' and withdrawn_at is null)
  ),
  constraint gallery_releases_organization_id_id_key unique (organization_id, id),
  constraint gallery_releases_revision_key
    unique (organization_id, property_id, batch_id, revision_number),
  constraint gallery_releases_anchor_key unique (organization_id, id, property_id, batch_id),
  constraint gallery_releases_manifest_anchor_key
    unique (organization_id, id, property_id, batch_id, manifest_sha256),
  constraint gallery_releases_batch_fkey foreign key (organization_id, batch_id, property_id)
    references public.media_batches (organization_id, id, property_id) on delete restrict,
  constraint gallery_releases_supersedes_fkey foreign key (
    organization_id, supersedes_release_id, property_id, batch_id
  ) references public.gallery_releases (
    organization_id, id, property_id, batch_id
  ) on delete restrict,
  constraint gallery_releases_approved_by_fkey foreign key (organization_id, approved_by)
    references public.profiles (organization_id, id) on delete restrict,
  constraint gallery_releases_created_by_fkey foreign key (organization_id, created_by)
    references public.profiles (organization_id, id) on delete restrict
);

create table public.gallery_release_items (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  property_id uuid not null,
  batch_id uuid not null,
  release_id uuid not null,
  media_version_id uuid not null,
  display_derivative_id uuid not null,
  download_derivative_id uuid,
  position integer not null,
  display_filename text not null,
  alt_text text,
  approval_state text not null default 'pending',
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint gallery_release_items_position_check check (position >= 0),
  constraint gallery_release_items_filename_check check (
    pg_catalog.char_length(display_filename) between 1 and 255
    and display_filename !~ '[\\/[:cntrl:]]'
  ),
  constraint gallery_release_items_alt_text_check
    check (alt_text is null or pg_catalog.char_length(alt_text) <= 500),
  constraint gallery_release_items_approval_state_check
    check (approval_state in ('pending', 'approved', 'rejected')),
  constraint gallery_release_items_approval_check check (
    (approval_state = 'approved' and approved_by is not null and approved_at is not null)
    or (approval_state <> 'approved' and approved_by is null and approved_at is null)
  ),
  constraint gallery_release_items_organization_id_id_key unique (organization_id, id),
  constraint gallery_release_items_position_key unique (organization_id, release_id, position),
  constraint gallery_release_items_version_key unique (organization_id, release_id, media_version_id),
  constraint gallery_release_items_anchor_key unique (
    organization_id, id, release_id, property_id, batch_id,
    media_version_id, display_derivative_id
  ),
  constraint gallery_release_items_release_fkey foreign key (
    organization_id, release_id, property_id, batch_id
  ) references public.gallery_releases (
    organization_id, id, property_id, batch_id
  ) on delete restrict,
  constraint gallery_release_items_version_fkey foreign key (
    organization_id, media_version_id, property_id, batch_id
  ) references public.media_versions (
    organization_id, id, property_id, batch_id
  ) on delete restrict,
  constraint gallery_release_items_display_derivative_fkey foreign key (
    organization_id, display_derivative_id, media_version_id, property_id, batch_id
  ) references public.media_derivatives (
    organization_id, id, source_version_id, property_id, batch_id
  ) on delete restrict,
  constraint gallery_release_items_download_derivative_fkey foreign key (
    organization_id, download_derivative_id, media_version_id, property_id, batch_id
  ) references public.media_derivatives (
    organization_id, id, source_version_id, property_id, batch_id
  ) on delete restrict,
  constraint gallery_release_items_approved_by_fkey foreign key (organization_id, approved_by)
    references public.profiles (organization_id, id) on delete restrict
);

create table public.media_packages (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  property_id uuid not null,
  batch_id uuid not null,
  release_id uuid not null,
  package_type text not null,
  manifest_sha256 bytea not null,
  status text not null default 'queued',
  bucket_name text,
  object_key text,
  package_sha256 bytea,
  byte_size bigint,
  entry_count integer,
  ready_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint media_packages_type_check check (package_type in ('full_res_zip', 'mls_zip')),
  constraint media_packages_status_check check (
    status in ('queued', 'building', 'ready', 'retryable', 'reconciliation_required', 'failed', 'dead_letter')
  ),
  constraint media_packages_hash_check check (
    pg_catalog.octet_length(manifest_sha256) = 32
    and (package_sha256 is null or pg_catalog.octet_length(package_sha256) = 32)
  ),
  constraint media_packages_size_check check (
    (byte_size is null or byte_size > 0) and (entry_count is null or entry_count >= 0)
  ),
  constraint media_packages_object_key_check check (
    object_key is null or (
      pg_catalog.char_length(object_key) between 1 and 1024
      and object_key !~ '(^|/)\.\.(/|$)'
      and object_key !~ '(^/|[\\[:cntrl:]])'
    )
  ),
  constraint media_packages_ready_check check (
    (status <> 'ready' and ready_at is null)
    or (
      status = 'ready' and ready_at is not null
      and bucket_name is not null and object_key is not null
      and package_sha256 is not null and byte_size is not null and entry_count is not null
    )
  ),
  constraint media_packages_organization_id_id_key unique (organization_id, id),
  constraint media_packages_release_manifest_key
    unique (organization_id, release_id, package_type, manifest_sha256),
  constraint media_packages_anchor_key unique (
    organization_id, id, release_id, property_id, batch_id
  ),
  constraint media_packages_release_fkey foreign key (
    organization_id, release_id, property_id, batch_id, manifest_sha256
  ) references public.gallery_releases (
    organization_id, id, property_id, batch_id, manifest_sha256
  ) on delete restrict
);

create table public.download_grants (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  property_id uuid not null,
  batch_id uuid not null,
  release_id uuid not null,
  package_id uuid not null,
  grantee_profile_id uuid,
  grantee_email_hash bytea,
  token_key_id text not null,
  token_hash bytea not null,
  expires_at timestamptz not null,
  max_resolutions integer not null default 1,
  resolution_count integer not null default 0,
  revoked_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint download_grants_principal_check check (
    (grantee_profile_id is not null) <> (grantee_email_hash is not null)
  ),
  constraint download_grants_email_hash_check
    check (grantee_email_hash is null or pg_catalog.octet_length(grantee_email_hash) = 32),
  constraint download_grants_token_key_check
    check (token_key_id = pg_catalog.btrim(token_key_id) and pg_catalog.char_length(token_key_id) between 1 and 96),
  constraint download_grants_token_hash_check
    check (pg_catalog.octet_length(token_hash) = 32),
  constraint download_grants_expiry_check check (expires_at > created_at),
  constraint download_grants_count_check check (
    max_resolutions between 1 and 1000 and resolution_count between 0 and max_resolutions
  ),
  constraint download_grants_organization_id_id_key unique (organization_id, id),
  constraint download_grants_token_key unique (token_key_id, token_hash),
  constraint download_grants_anchor_key unique (
    organization_id, id, package_id, release_id, property_id, batch_id
  ),
  constraint download_grants_package_fkey foreign key (
    organization_id, package_id, release_id, property_id, batch_id
  ) references public.media_packages (
    organization_id, id, release_id, property_id, batch_id
  ) on delete restrict,
  constraint download_grants_grantee_fkey foreign key (organization_id, grantee_profile_id)
    references public.profiles (organization_id, id) on delete restrict,
  constraint download_grants_created_by_fkey foreign key (organization_id, created_by)
    references public.profiles (organization_id, id) on delete restrict
);

create table public.download_events (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  property_id uuid not null,
  batch_id uuid not null,
  release_id uuid not null,
  package_id uuid not null,
  grant_id uuid not null,
  event_type text not null,
  actor_profile_id uuid,
  request_id uuid not null,
  ip_hash bytea,
  user_agent_hash bytea,
  occurred_at timestamptz not null default now(),
  constraint download_events_type_check check (
    event_type in ('grant_resolved', 'object_url_issued', 'controlled_proxy_completed', 'denied')
  ),
  constraint download_events_hash_check check (
    (ip_hash is null or pg_catalog.octet_length(ip_hash) = 32)
    and (user_agent_hash is null or pg_catalog.octet_length(user_agent_hash) = 32)
  ),
  constraint download_events_organization_id_id_key unique (organization_id, id),
  constraint download_events_request_key
    unique (organization_id, grant_id, request_id, event_type),
  constraint download_events_grant_fkey foreign key (
    organization_id, grant_id, package_id, release_id, property_id, batch_id
  ) references public.download_grants (
    organization_id, id, package_id, release_id, property_id, batch_id
  ) on delete restrict,
  constraint download_events_actor_fkey foreign key (organization_id, actor_profile_id)
    references public.profiles (organization_id, id) on delete restrict
);

create table public.listing_gallery_items (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  listing_website_id uuid not null,
  property_id uuid not null,
  batch_id uuid not null,
  release_id uuid not null,
  release_item_id uuid not null,
  media_version_id uuid not null,
  derivative_id uuid not null,
  position integer not null,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  constraint listing_gallery_items_position_check check (position >= 0),
  constraint listing_gallery_items_organization_id_id_key unique (organization_id, id),
  constraint listing_gallery_items_listing_fkey foreign key (
    organization_id, listing_website_id, property_id
  ) references public.listing_websites (
    organization_id, id, property_id
  ) on delete restrict,
  constraint listing_gallery_items_release_item_fkey foreign key (
    organization_id, release_item_id, release_id, property_id, batch_id,
    media_version_id, derivative_id
  ) references public.gallery_release_items (
    organization_id, id, release_id, property_id, batch_id,
    media_version_id, display_derivative_id
  ) on delete restrict
);

create unique index listing_gallery_items_active_position_idx
  on public.listing_gallery_items (organization_id, listing_website_id, position)
  where removed_at is null;
create unique index listing_gallery_items_active_release_item_idx
  on public.listing_gallery_items (organization_id, listing_website_id, release_item_id)
  where removed_at is null;

create index media_batches_property_created_idx
  on public.media_batches (organization_id, property_id, created_at desc);
create index media_assets_batch_sequence_idx
  on public.media_assets (organization_id, batch_id, capture_sequence, id);
create index media_versions_asset_version_idx
  on public.media_versions (organization_id, asset_id, version_number desc);
create index media_derivatives_work_idx
  on public.media_derivatives (organization_id, status, created_at)
  where status in ('queued', 'retryable');
create index provider_events_received_idx
  on public.provider_events (organization_id, received_at desc);
create index media_ingest_jobs_due_idx
  on public.media_ingest_jobs (next_attempt_at, created_at)
  where state in ('discovered', 'url_ready', 'retryable', 'reconciliation_required');
create index media_job_attempts_job_idx
  on public.media_job_attempts (organization_id, job_id, attempt_number desc);
create index gallery_releases_property_created_idx
  on public.gallery_releases (organization_id, property_id, created_at desc);
create index media_packages_release_status_idx
  on public.media_packages (organization_id, release_id, status);
create index download_grants_expiry_idx
  on public.download_grants (expires_at) where revoked_at is null;
create index download_events_release_idx
  on public.download_events (organization_id, release_id, occurred_at desc);

create or replace function public.is_valid_media_ingest_transition(from_state text, to_state text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case from_state
    when 'discovered' then to_state in ('url_ready', 'rejected', 'dead_letter')
    when 'url_ready' then to_state in ('fetching', 'source_expired', 'rejected', 'dead_letter')
    when 'fetching' then to_state in ('quarantined', 'retryable', 'source_expired', 'reconciliation_required', 'rejected', 'dead_letter')
    when 'quarantined' then to_state in ('validating', 'rejected', 'dead_letter')
    when 'validating' then to_state in ('scanning', 'rejected', 'dead_letter')
    when 'scanning' then to_state in ('accepted', 'retryable', 'reconciliation_required', 'rejected', 'dead_letter')
    when 'accepted' then to_state in ('deriving', 'review_pending', 'reconciliation_required')
    when 'deriving' then to_state in ('review_pending', 'retryable', 'reconciliation_required', 'dead_letter')
    when 'retryable' then to_state in ('fetching', 'validating', 'scanning', 'deriving', 'reconciliation_required', 'dead_letter')
    when 'source_expired' then to_state in ('url_ready', 'rejected', 'dead_letter')
    when 'reconciliation_required' then to_state in ('fetching', 'quarantined', 'validating', 'scanning', 'deriving', 'review_pending', 'rejected', 'dead_letter')
    else false
  end
$$;

create or replace function public.is_valid_gallery_release_transition(from_state text, to_state text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case from_state
    when 'draft' then to_state in ('review_pending', 'withdrawn')
    when 'review_pending' then to_state in ('changes_requested', 'approved', 'withdrawn')
    when 'changes_requested' then to_state in ('revision_processing', 'withdrawn')
    when 'revision_processing' then to_state in ('review_pending', 'changes_requested', 'withdrawn')
    when 'approved' then to_state in ('packaging', 'withdrawn')
    when 'packaging' then to_state in ('ready', 'withdrawn')
    when 'ready' then to_state in ('published', 'superseded', 'withdrawn')
    when 'published' then to_state in ('superseded', 'withdrawn')
    else false
  end
$$;

create or replace function public.prevent_media_row_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Canonical media rows are retained; use an explicit terminal state'
    using errcode = '23514';
end;
$$;

create or replace function public.prevent_media_append_only_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Canonical media evidence is append-only'
    using errcode = '23514';
end;
$$;

create or replace function public.prevent_media_storage_identity_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'media_versions' then
    if (new.id, new.organization_id, new.property_id, new.batch_id, new.asset_id,
        new.version_number, new.parent_version_id, new.created_at)
       is distinct from
       (old.id, old.organization_id, old.property_id, old.batch_id, old.asset_id,
        old.version_number, old.parent_version_id, old.created_at) then
      raise exception 'Media version identity is immutable' using errcode = '23514';
    end if;
    if new.ingest_state is distinct from old.ingest_state
       and not public.is_valid_media_ingest_transition(old.ingest_state, new.ingest_state) then
      raise exception 'Invalid media ingest transition' using errcode = '23514';
    end if;
    if old.accepted_at is not null and (
      new.object_tier is distinct from old.object_tier
      or new.bucket_name is distinct from old.bucket_name
      or new.object_key is distinct from old.object_key
      or new.sha256 is distinct from old.sha256
      or new.byte_size is distinct from old.byte_size
      or new.mime_type is distinct from old.mime_type
      or new.width_px is distinct from old.width_px
      or new.height_px is distinct from old.height_px
      or new.edit_class is distinct from old.edit_class
      or new.disclosure_class is distinct from old.disclosure_class
      or new.rights_effective_at is distinct from old.rights_effective_at
      or new.rights_expires_at is distinct from old.rights_expires_at
      or new.accepted_at is distinct from old.accepted_at
    ) then
      raise exception 'Accepted media object identity is immutable' using errcode = '23514';
    end if;
  elsif tg_table_name = 'media_derivatives' then
    if (new.id, new.organization_id, new.property_id, new.batch_id, new.source_version_id,
        new.profile_id, new.profile_version, new.derivative_class, new.profile_status, new.created_at)
       is distinct from
       (old.id, old.organization_id, old.property_id, old.batch_id, old.source_version_id,
        old.profile_id, old.profile_version, old.derivative_class, old.profile_status, old.created_at) then
      raise exception 'Derivative identity is immutable' using errcode = '23514';
    end if;
    if new.status is distinct from old.status and not (
      (old.status = 'queued' and new.status in ('processing', 'retryable', 'rejected', 'dead_letter'))
      or (old.status = 'processing' and new.status in ('ready', 'retryable', 'rejected', 'dead_letter'))
      or (old.status = 'retryable' and new.status in ('processing', 'rejected', 'dead_letter'))
    ) then
      raise exception 'Invalid derivative transition' using errcode = '23514';
    end if;
    if old.ready_at is not null and (
      new.bucket_name is distinct from old.bucket_name
      or new.object_key is distinct from old.object_key
      or new.sha256 is distinct from old.sha256
      or new.byte_size is distinct from old.byte_size
      or new.mime_type is distinct from old.mime_type
      or new.width_px is distinct from old.width_px
      or new.height_px is distinct from old.height_px
      or new.ready_at is distinct from old.ready_at
    ) then
      raise exception 'Ready derivative object identity is immutable' using errcode = '23514';
    end if;
    new.updated_at := now();
  elsif tg_table_name = 'media_packages' then
    if (new.id, new.organization_id, new.property_id, new.batch_id, new.release_id,
        new.package_type, new.manifest_sha256, new.created_at)
       is distinct from
       (old.id, old.organization_id, old.property_id, old.batch_id, old.release_id,
        old.package_type, old.manifest_sha256, old.created_at) then
      raise exception 'Package release identity is immutable' using errcode = '23514';
    end if;
    if new.status is distinct from old.status and not (
      (old.status = 'queued' and new.status in ('building', 'failed', 'dead_letter'))
      or (old.status = 'building' and new.status in ('ready', 'retryable', 'reconciliation_required', 'failed', 'dead_letter'))
      or (old.status in ('retryable', 'reconciliation_required') and new.status in ('building', 'failed', 'dead_letter'))
    ) then
      raise exception 'Invalid package transition' using errcode = '23514';
    end if;
    if old.ready_at is not null and (
      new.bucket_name is distinct from old.bucket_name
      or new.object_key is distinct from old.object_key
      or new.package_sha256 is distinct from old.package_sha256
      or new.byte_size is distinct from old.byte_size
      or new.entry_count is distinct from old.entry_count
      or new.ready_at is distinct from old.ready_at
    ) then
      raise exception 'Ready package object identity is immutable' using errcode = '23514';
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create or replace function public.enforce_media_initial_state()
returns trigger
language plpgsql
set search_path = ''
as $$
declare package_release_state text;
begin
  if tg_table_name = 'media_versions' and pg_catalog.to_jsonb(new)->>'ingest_state' is distinct from 'discovered' then
    raise exception 'Media versions must start discovered' using errcode = '23514';
  elsif tg_table_name = 'media_ingest_jobs' and pg_catalog.to_jsonb(new)->>'state' is distinct from 'discovered' then
    raise exception 'Media ingest jobs must start discovered' using errcode = '23514';
  elsif tg_table_name = 'media_derivatives' and pg_catalog.to_jsonb(new)->>'status' is distinct from 'queued' then
    raise exception 'Media derivatives must start queued' using errcode = '23514';
  elsif tg_table_name = 'media_packages' then
    if pg_catalog.to_jsonb(new)->>'status' is distinct from 'queued' then
      raise exception 'Media packages must start queued' using errcode = '23514';
    end if;
    select release.state into package_release_state
      from public.gallery_releases release
     where release.organization_id = (pg_catalog.to_jsonb(new)->>'organization_id')::uuid
       and release.id = (pg_catalog.to_jsonb(new)->>'release_id')::uuid
     for update;
    if package_release_state is null
       or package_release_state not in ('approved', 'packaging', 'ready', 'published') then
      raise exception 'Media packages require an approved release snapshot' using errcode = '23514';
    end if;
  elsif tg_table_name = 'gallery_releases' and pg_catalog.to_jsonb(new)->>'state' is distinct from 'draft' then
    raise exception 'Gallery releases must start draft' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function public.enforce_media_ingest_job_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.organization_id, new.property_id, new.batch_id, new.provider_event_id,
      new.job_kind, new.idempotency_key, new.created_at)
     is distinct from
     (old.id, old.organization_id, old.property_id, old.batch_id, old.provider_event_id,
      old.job_kind, old.idempotency_key, old.created_at) then
    raise exception 'Media ingest job identity is immutable' using errcode = '23514';
  end if;
  if new.state is distinct from old.state
     and not public.is_valid_media_ingest_transition(old.state, new.state) then
    raise exception 'Invalid media ingest job transition' using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.prevent_approved_release_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.organization_id, new.property_id, new.batch_id, new.revision_number,
      new.supersedes_release_id, new.created_by, new.created_at)
     is distinct from
     (old.id, old.organization_id, old.property_id, old.batch_id, old.revision_number,
      old.supersedes_release_id, old.created_by, old.created_at) then
    raise exception 'Release identity is immutable' using errcode = '23514';
  end if;
  if new.state is distinct from old.state
     and not public.is_valid_gallery_release_transition(old.state, new.state) then
    raise exception 'Invalid gallery release transition' using errcode = '23514';
  end if;
  if old.approved_at is not null and (
    new.manifest_version is distinct from old.manifest_version
    or new.manifest is distinct from old.manifest
    or new.manifest_sha256 is distinct from old.manifest_sha256
    or new.approved_by is distinct from old.approved_by
    or new.approved_at is distinct from old.approved_at
  ) then
    raise exception 'Approved release snapshot is immutable' using errcode = '23514';
  end if;
  if new.state = 'approved' and old.state is distinct from 'approved' then
    if not exists (
      select 1 from public.gallery_release_items item
       where item.organization_id = new.organization_id and item.release_id = new.id
    ) or exists (
      select 1 from public.gallery_release_items item
       where item.organization_id = new.organization_id and item.release_id = new.id
         and item.approval_state <> 'approved'
    ) then
      raise exception 'Every release item must be approved before release approval'
        using errcode = '23514';
    end if;
  end if;
  if new.state in ('superseded', 'withdrawn') and old.state is distinct from new.state
     and exists (
       select 1 from public.listing_gallery_items listing_item
        where listing_item.organization_id = new.organization_id
          and listing_item.release_id = new.id
          and listing_item.removed_at is null
     ) then
    raise exception 'Active listing items must be removed before release withdrawal or supersession'
      using errcode = '23514';
  end if;
  if new.state in ('superseded', 'withdrawn') and old.state is distinct from new.state
     and exists (
       select 1 from public.download_grants grant_row
        where grant_row.organization_id = new.organization_id
          and grant_row.release_id = new.id
          and grant_row.revoked_at is null
     ) then
    raise exception 'Active download grants must be revoked before release withdrawal or supersession'
      using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.enforce_release_item_mutability()
returns trigger
language plpgsql
set search_path = ''
as $$
declare release_approved_at timestamptz;
declare target_organization_id uuid;
declare target_release_id uuid;
begin
  target_organization_id := case when tg_op = 'DELETE' then old.organization_id else new.organization_id end;
  target_release_id := case when tg_op = 'DELETE' then old.release_id else new.release_id end;
  select release.approved_at into release_approved_at
    from public.gallery_releases release
   where release.organization_id = target_organization_id
     and release.id = target_release_id
   for update;
  if release_approved_at is not null then
    raise exception 'Approved release items are immutable' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and old.approval_state = 'approved' and (
    new.id is distinct from old.id
    or new.organization_id is distinct from old.organization_id
    or new.property_id is distinct from old.property_id
    or new.batch_id is distinct from old.batch_id
    or new.release_id is distinct from old.release_id
    or new.media_version_id is distinct from old.media_version_id
    or new.display_derivative_id is distinct from old.display_derivative_id
    or new.download_derivative_id is distinct from old.download_derivative_id
    or new.position is distinct from old.position
    or new.display_filename is distinct from old.display_filename
    or new.alt_text is distinct from old.alt_text
    or new.approval_state is distinct from old.approval_state
    or new.approved_by is distinct from old.approved_by
    or new.approved_at is distinct from old.approved_at
    or new.created_at is distinct from old.created_at
  ) then
    raise exception 'Approved release item approval is bound to immutable content'
      using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function public.enforce_download_grant_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.organization_id, new.property_id, new.batch_id, new.release_id, new.package_id,
      new.grantee_profile_id, new.grantee_email_hash, new.token_key_id, new.token_hash,
      new.expires_at, new.max_resolutions, new.created_by, new.created_at)
     is distinct from
     (old.id, old.organization_id, old.property_id, old.batch_id, old.release_id, old.package_id,
      old.grantee_profile_id, old.grantee_email_hash, old.token_key_id, old.token_hash,
      old.expires_at, old.max_resolutions, old.created_by, old.created_at) then
    raise exception 'Download grant identity is immutable' using errcode = '23514';
  end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception 'Download grant revocation is irreversible' using errcode = '23514';
  end if;
  if new.resolution_count < old.resolution_count then
    raise exception 'Download grant resolution count cannot decrease' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function public.enforce_download_grant_validity()
returns trigger
language plpgsql
set search_path = ''
as $$
declare release_state text;
begin
  select release.state into release_state
    from public.gallery_releases release
   where release.organization_id = new.organization_id
     and release.id = new.release_id
   for update;
  if release_state is null
     or release_state not in ('ready', 'published')
     or not exists (
       select 1
         from public.media_packages package_row
        where package_row.organization_id = new.organization_id
          and package_row.id = new.package_id
          and package_row.release_id = new.release_id
          and package_row.status = 'ready'
     ) then
    raise exception 'Download grants require a ready package and ready release'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function public.enforce_listing_gallery_item_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
declare release_state text;
declare item_state text;
declare derivative_state text;
begin
  if tg_op = 'UPDATE' then
    if (new.id, new.organization_id, new.listing_website_id, new.property_id, new.batch_id,
        new.release_id, new.release_item_id, new.media_version_id, new.derivative_id,
        new.position, new.created_at)
       is distinct from
       (old.id, old.organization_id, old.listing_website_id, old.property_id, old.batch_id,
        old.release_id, old.release_item_id, old.media_version_id, old.derivative_id,
        old.position, old.created_at) then
      raise exception 'Listing gallery identity is immutable' using errcode = '23514';
    end if;
    if old.removed_at is not null and new.removed_at is distinct from old.removed_at then
      raise exception 'Listing gallery removal is irreversible' using errcode = '23514';
    end if;
  end if;
  if new.removed_at is null then
    select release.state, item.approval_state, derivative.status
      into release_state, item_state, derivative_state
      from public.gallery_releases release
      join public.gallery_release_items item
        on item.organization_id = release.organization_id and item.release_id = release.id
      join public.media_derivatives derivative
        on derivative.organization_id = item.organization_id
       and derivative.id = item.display_derivative_id
     where release.organization_id = new.organization_id
       and release.id = new.release_id
       and item.id = new.release_item_id
       and derivative.id = new.derivative_id
     for update of release;
    if release_state not in ('approved', 'packaging', 'ready', 'published')
       or item_state <> 'approved' or derivative_state <> 'ready' then
      raise exception 'Listing gallery requires an approved release item and ready derivative'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger media_batches_append_only
before update on public.media_batches for each row execute function public.prevent_media_append_only_mutation();
create trigger media_assets_append_only
before update on public.media_assets for each row execute function public.prevent_media_append_only_mutation();
create trigger provider_events_append_only
before update on public.provider_events for each row execute function public.prevent_media_append_only_mutation();
create trigger media_job_attempts_append_only
before update on public.media_job_attempts for each row execute function public.prevent_media_append_only_mutation();
create trigger download_events_append_only
before update on public.download_events for each row execute function public.prevent_media_append_only_mutation();

create trigger media_versions_storage_identity
before update on public.media_versions for each row execute function public.prevent_media_storage_identity_mutation();
create trigger media_derivatives_storage_identity
before update on public.media_derivatives for each row execute function public.prevent_media_storage_identity_mutation();
create trigger media_packages_storage_identity
before update on public.media_packages for each row execute function public.prevent_media_storage_identity_mutation();
create trigger media_ingest_jobs_transition
before update on public.media_ingest_jobs for each row execute function public.enforce_media_ingest_job_transition();
create trigger gallery_releases_immutability
before update on public.gallery_releases for each row execute function public.prevent_approved_release_mutation();
create trigger gallery_release_items_mutability
before insert or update or delete on public.gallery_release_items
for each row execute function public.enforce_release_item_mutability();
create trigger download_grants_immutability
before update on public.download_grants for each row execute function public.enforce_download_grant_immutability();
create trigger download_grants_validity
before insert on public.download_grants for each row execute function public.enforce_download_grant_validity();
create trigger listing_gallery_items_approval
before insert or update on public.listing_gallery_items
for each row execute function public.enforce_listing_gallery_item_approval();

create trigger media_versions_initial_state before insert on public.media_versions
for each row execute function public.enforce_media_initial_state();
create trigger media_derivatives_initial_state before insert on public.media_derivatives
for each row execute function public.enforce_media_initial_state();
create trigger media_ingest_jobs_initial_state before insert on public.media_ingest_jobs
for each row execute function public.enforce_media_initial_state();
create trigger gallery_releases_initial_state before insert on public.gallery_releases
for each row execute function public.enforce_media_initial_state();
create trigger media_packages_initial_state before insert on public.media_packages
for each row execute function public.enforce_media_initial_state();

create trigger media_batches_no_delete before delete on public.media_batches
for each row execute function public.prevent_media_row_delete();
create trigger media_assets_no_delete before delete on public.media_assets
for each row execute function public.prevent_media_row_delete();
create trigger media_versions_no_delete before delete on public.media_versions
for each row execute function public.prevent_media_row_delete();
create trigger media_derivatives_no_delete before delete on public.media_derivatives
for each row execute function public.prevent_media_row_delete();
create trigger provider_events_no_delete before delete on public.provider_events
for each row execute function public.prevent_media_row_delete();
create trigger media_ingest_jobs_no_delete before delete on public.media_ingest_jobs
for each row execute function public.prevent_media_row_delete();
create trigger media_job_attempts_no_delete before delete on public.media_job_attempts
for each row execute function public.prevent_media_row_delete();
create trigger gallery_releases_no_delete before delete on public.gallery_releases
for each row execute function public.prevent_media_row_delete();
create trigger media_packages_no_delete before delete on public.media_packages
for each row execute function public.prevent_media_row_delete();
create trigger download_grants_no_delete before delete on public.download_grants
for each row execute function public.prevent_media_row_delete();
create trigger download_events_no_delete before delete on public.download_events
for each row execute function public.prevent_media_row_delete();
create trigger listing_gallery_items_no_delete before delete on public.listing_gallery_items
for each row execute function public.prevent_media_row_delete();

alter table public.media_batches enable row level security;
alter table public.media_batches force row level security;
alter table public.media_assets enable row level security;
alter table public.media_assets force row level security;
alter table public.media_versions enable row level security;
alter table public.media_versions force row level security;
alter table public.media_derivatives enable row level security;
alter table public.media_derivatives force row level security;
alter table public.provider_events enable row level security;
alter table public.provider_events force row level security;
alter table public.media_ingest_jobs enable row level security;
alter table public.media_ingest_jobs force row level security;
alter table public.media_job_attempts enable row level security;
alter table public.media_job_attempts force row level security;
alter table public.gallery_releases enable row level security;
alter table public.gallery_releases force row level security;
alter table public.gallery_release_items enable row level security;
alter table public.gallery_release_items force row level security;
alter table public.media_packages enable row level security;
alter table public.media_packages force row level security;
alter table public.download_grants enable row level security;
alter table public.download_grants force row level security;
alter table public.download_events enable row level security;
alter table public.download_events force row level security;
alter table public.listing_gallery_items enable row level security;
alter table public.listing_gallery_items force row level security;

revoke all on table
  public.media_batches, public.media_assets, public.media_versions,
  public.media_derivatives, public.provider_events, public.media_ingest_jobs,
  public.media_job_attempts, public.gallery_releases, public.gallery_release_items,
  public.media_packages, public.download_grants, public.download_events,
  public.listing_gallery_items
from public, anon, authenticated;

grant select, insert, update on table
  public.media_versions, public.media_derivatives, public.media_ingest_jobs,
  public.gallery_releases, public.gallery_release_items, public.media_packages,
  public.download_grants, public.listing_gallery_items
  to service_role;
grant select, insert on table
  public.media_batches, public.media_assets, public.provider_events,
  public.media_job_attempts, public.download_events
  to service_role;

revoke all on function public.is_valid_media_ingest_transition(text, text) from public, anon, authenticated;
revoke all on function public.is_valid_gallery_release_transition(text, text) from public, anon, authenticated;
revoke all on function public.prevent_media_row_delete() from public, anon, authenticated;
revoke all on function public.prevent_media_append_only_mutation() from public, anon, authenticated;
revoke all on function public.prevent_media_storage_identity_mutation() from public, anon, authenticated;
revoke all on function public.enforce_media_initial_state() from public, anon, authenticated;
revoke all on function public.enforce_media_ingest_job_transition() from public, anon, authenticated;
revoke all on function public.prevent_approved_release_mutation() from public, anon, authenticated;
revoke all on function public.enforce_release_item_mutability() from public, anon, authenticated;
revoke all on function public.enforce_download_grant_immutability() from public, anon, authenticated;
revoke all on function public.enforce_download_grant_validity() from public, anon, authenticated;
revoke all on function public.enforce_listing_gallery_item_approval() from public, anon, authenticated;

grant execute on function public.is_valid_media_ingest_transition(text, text) to service_role;
grant execute on function public.is_valid_gallery_release_transition(text, text) to service_role;
grant execute on function public.prevent_media_row_delete() to service_role;
grant execute on function public.prevent_media_append_only_mutation() to service_role;
grant execute on function public.prevent_media_storage_identity_mutation() to service_role;
grant execute on function public.enforce_media_initial_state() to service_role;
grant execute on function public.enforce_media_ingest_job_transition() to service_role;
grant execute on function public.prevent_approved_release_mutation() to service_role;
grant execute on function public.enforce_release_item_mutability() to service_role;
grant execute on function public.enforce_download_grant_immutability() to service_role;
grant execute on function public.enforce_download_grant_validity() to service_role;
grant execute on function public.enforce_listing_gallery_item_approval() to service_role;

-- ============================================================================
-- End supabase/migrations/20260811225000_canonical_media_releases.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260812180000_atomic_integration_credential_merge.sql
-- ============================================================================

-- Atomically merge tenant-scoped integration credential fields.
-- The service-role-only boundary prevents read/merge/write races from dropping
-- unrelated secrets when an enablement toggle and credential rotation overlap.

create or replace function public.merge_integration_credentials(
  p_organization_id uuid,
  p_provider text,
  p_fields jsonb,
  p_updated_by uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed_fields text[];
  v_credentials jsonb;
begin
  v_allowed_fields := case p_provider
    when 'admin_settings' then array['today_command_preferences']::text[]
    when 'autohdr' then array['api_key', 'enabled']::text[]
    when 'autoenhance' then array['api_key', 'webhook_secret', 'enabled']::text[]
    when 'fotello' then array['api_key']::text[]
    when 'google_maps' then array['api_key']::text[]
    when 'iguide' then array['app_id', 'app_token', 'webhook_secret']::text[]
    when 'openai' then array['api_key', 'model']::text[]
    when 'resend' then array['api_key']::text[]
    else null
  end;

  if p_organization_id is null
     or v_allowed_fields is null
     or p_fields is null
     or jsonb_typeof(p_fields) is distinct from 'object'
     or p_fields = '{}'::jsonb then
    raise exception using errcode = '22023', message = 'invalid credential merge input';
  end if;

  if exists (
    select 1
    from jsonb_each(p_fields) as field(key, value)
    where not (field.key = any(v_allowed_fields))
       or jsonb_typeof(field.value) is distinct from 'string'
       or btrim(field.value #>> '{}') = ''
       or (
         field.key = 'enabled'
         and lower(btrim(field.value #>> '{}')) not in ('true', 'false')
       )
  ) then
    raise exception using errcode = '22023', message = 'invalid credential merge field';
  end if;

  insert into public.integration_credentials (
    organization_id,
    provider,
    credentials,
    updated_by
  ) values (
    p_organization_id,
    p_provider,
    p_fields,
    p_updated_by
  )
  on conflict (organization_id, provider) do update
    set credentials = public.integration_credentials.credentials || excluded.credentials,
        updated_by = excluded.updated_by
  returning credentials into v_credentials;

  return v_credentials;
end;
$$;

revoke all on function public.merge_integration_credentials(uuid, text, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.merge_integration_credentials(uuid, text, jsonb, uuid)
  to service_role;

create or replace function public.clear_integration_credentials(
  p_organization_id uuid,
  p_provider text,
  p_fields text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed_fields text[];
  v_credentials jsonb;
begin
  v_allowed_fields := case p_provider
    when 'admin_settings' then array['today_command_preferences']::text[]
    when 'autohdr' then array['api_key', 'enabled']::text[]
    when 'autoenhance' then array['api_key', 'webhook_secret', 'enabled']::text[]
    when 'fotello' then array['api_key']::text[]
    when 'google_maps' then array['api_key']::text[]
    when 'iguide' then array['app_id', 'app_token', 'webhook_secret']::text[]
    when 'openai' then array['api_key', 'model']::text[]
    when 'resend' then array['api_key']::text[]
    else null
  end;

  if p_organization_id is null
     or v_allowed_fields is null
     or p_fields is null
     or cardinality(p_fields) = 0
     or exists (
       select 1 from unnest(p_fields) as field
       where field is null or not (field = any(v_allowed_fields))
     ) then
    raise exception using errcode = '22023', message = 'invalid credential clear input';
  end if;

  update public.integration_credentials
  set credentials = credentials - p_fields
  where organization_id = p_organization_id
    and provider = p_provider
  returning credentials into v_credentials;

  if v_credentials = '{}'::jsonb then
    delete from public.integration_credentials
    where organization_id = p_organization_id
      and provider = p_provider;
    return null;
  end if;
  return v_credentials;
end;
$$;

revoke all on function public.clear_integration_credentials(uuid, text, text[])
  from public, anon, authenticated;
grant execute on function public.clear_integration_credentials(uuid, text, text[])
  to service_role;

-- ============================================================================
-- End supabase/migrations/20260812180000_atomic_integration_credential_merge.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260816120000_catalog_item_examples.sql
-- ============================================================================

set local lock_timeout = '5s';
set local statement_timeout = '30s';

create unique index if not exists catalog_items_id_organization_unique
  on public.catalog_items (id, organization_id);

create table public.catalog_item_examples (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  catalog_item_id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text,
  kind text not null check (kind in ('video', 'interactive', 'link')),
  source_type text not null check (source_type in ('external_url', 'cloudflare_stream')),
  external_url text,
  stream_uid text,
  status text not null default 'ready' check (status in ('uploading', 'ready', 'failed', 'deleting')),
  active boolean not null default true,
  display_order integer not null default 0 check (display_order between 0 and 7),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint catalog_item_examples_catalog_tenant_fk
    foreign key (catalog_item_id, organization_id)
    references public.catalog_items(id, organization_id)
    on delete restrict,
  constraint catalog_item_examples_description_length
    check (description is null or char_length(description) <= 500),
  constraint catalog_item_examples_position_unique
    unique (organization_id, catalog_item_id, display_order),
  constraint catalog_item_examples_source_shape
    check (
      (source_type = 'external_url'
        and external_url like 'https://%'
        and char_length(external_url) <= 2048
        and stream_uid is null
        and status = 'ready')
      or
      (source_type = 'cloudflare_stream'
        and external_url is null
        and stream_uid ~ '^[0-9a-f]{32}$')
    )
);

create index catalog_item_examples_public_lookup_idx
  on public.catalog_item_examples (organization_id, catalog_item_id, active, status, display_order);

create unique index catalog_item_examples_stream_uid_unique
  on public.catalog_item_examples (stream_uid)
  where stream_uid is not null;
create unique index catalog_item_examples_id_organization_unique
  on public.catalog_item_examples (id, organization_id);

create table public.catalog_stream_upload_claims (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  catalog_item_id uuid,
  example_id uuid,
  stream_uid text unique check (stream_uid is null or stream_uid ~ '^[0-9a-f]{32}$'),
  state text not null default 'claimed'
    check (state in ('claimed', 'provider_unknown', 'provisioned', 'attached', 'completed', 'cleanup_required', 'cleaned')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint catalog_stream_upload_claims_catalog_tenant_fk
    foreign key (catalog_item_id, organization_id)
    references public.catalog_items(id, organization_id)
    on delete set null (catalog_item_id),
  constraint catalog_stream_upload_claims_example_tenant_fk
    foreign key (example_id, organization_id)
    references public.catalog_item_examples(id, organization_id)
    on delete set null (example_id)
);

create index catalog_stream_upload_claims_rate_idx
  on public.catalog_stream_upload_claims (organization_id, created_at desc);
create index catalog_stream_upload_claims_cleanup_idx
  on public.catalog_stream_upload_claims (state, created_at)
  where state in ('provider_unknown', 'cleanup_required');

alter table public.catalog_stream_upload_claims enable row level security;
alter table public.catalog_stream_upload_claims force row level security;
revoke all on table public.catalog_stream_upload_claims from public, anon, authenticated;
grant select, insert, update on table public.catalog_stream_upload_claims to service_role;

create or replace function public.claim_catalog_stream_upload(
  p_claim_id uuid,
  p_organization_id uuid,
  p_catalog_item_id uuid
) returns text
language plpgsql
set search_path = public, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text, 0));

  if exists (select 1 from public.catalog_stream_upload_claims where id = p_claim_id) then
    return 'duplicate';
  end if;
  if not exists (
    select 1 from public.catalog_items
    where id = p_catalog_item_id and organization_id = p_organization_id
  ) then
    return 'catalog_not_found';
  end if;
  if (
    select count(*) from public.catalog_stream_upload_claims
    where organization_id = p_organization_id
      and created_at >= now() - interval '1 hour'
  ) >= 10 then
    return 'rate_limited';
  end if;
  if (
    select count(*) from public.catalog_stream_upload_claims
    where organization_id = p_organization_id
      and state in ('claimed', 'provider_unknown', 'provisioned', 'attached')
  ) >= 2 then
    return 'too_many_pending';
  end if;
  if (
    select count(*) from public.catalog_item_examples
    where organization_id = p_organization_id
      and catalog_item_id = p_catalog_item_id
  ) >= 8 then
    return 'max_examples';
  end if;

  insert into public.catalog_stream_upload_claims (
    id, organization_id, catalog_item_id
  ) values (
    p_claim_id, p_organization_id, p_catalog_item_id
  );
  return 'claimed';
end;
$$;

revoke all on function public.claim_catalog_stream_upload(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_catalog_stream_upload(uuid, uuid, uuid)
  to service_role;

create or replace function public.attach_catalog_stream_upload(
  p_claim_id uuid,
  p_organization_id uuid,
  p_catalog_item_id uuid,
  p_stream_uid text,
  p_title text,
  p_description text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_example_id uuid;
  v_display_order integer;
begin
  perform pg_advisory_xact_lock(
    hashtextextended('catalog-stream-attach:' || p_catalog_item_id::text, 0)
  );

  perform 1
  from public.catalog_stream_upload_claims
  where id = p_claim_id
    and organization_id = p_organization_id
    and catalog_item_id = p_catalog_item_id
    and stream_uid = p_stream_uid
    and state = 'provisioned'
  for update;

  if not found then
    return null;
  end if;

  select candidate
  into v_display_order
  from generate_series(0, 7) as candidate
  where not exists (
    select 1
    from public.catalog_item_examples
    where organization_id = p_organization_id
      and catalog_item_id = p_catalog_item_id
      and display_order = candidate
  )
  order by candidate
  limit 1;

  if v_display_order is null then
    return null;
  end if;

  insert into public.catalog_item_examples (
    organization_id, catalog_item_id, title, description, kind, source_type,
    stream_uid, status, active, display_order
  ) values (
    p_organization_id, p_catalog_item_id, p_title, nullif(p_description, ''),
    'video', 'cloudflare_stream', p_stream_uid, 'uploading', true, v_display_order
  )
  returning id into v_example_id;

  update public.catalog_stream_upload_claims
  set example_id = v_example_id,
      state = 'attached',
      updated_at = now()
  where id = p_claim_id
    and organization_id = p_organization_id
    and catalog_item_id = p_catalog_item_id
    and stream_uid = p_stream_uid
    and state = 'provisioned';

  if not found then
    raise exception 'catalog stream upload claim changed during attachment';
  end if;

  return v_example_id;
end;
$$;

revoke all on function public.attach_catalog_stream_upload(uuid, uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.attach_catalog_stream_upload(uuid, uuid, uuid, text, text, text)
  to service_role;

create or replace function public.finalize_catalog_stream_upload(
  p_example_id uuid,
  p_organization_id uuid,
  p_stream_uid text,
  p_outcome text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_outcome not in ('ready', 'failed') then
    return false;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('catalog-stream-example:' || p_example_id::text, 0)
  );

  if exists (
    select 1
    from public.catalog_stream_upload_claims c
    join public.catalog_item_examples e
      on e.id = c.example_id and e.organization_id = c.organization_id
    where c.organization_id = p_organization_id
      and c.example_id = p_example_id
      and c.stream_uid = p_stream_uid
      and c.state = 'completed'
      and e.status = p_outcome
  ) then
    return true;
  end if;

  perform 1
  from public.catalog_stream_upload_claims
  where organization_id = p_organization_id
    and example_id = p_example_id
    and stream_uid = p_stream_uid
    and state = 'attached'
  for update;
  if not found then return false; end if;

  perform 1
  from public.catalog_item_examples
  where organization_id = p_organization_id
    and id = p_example_id
    and stream_uid = p_stream_uid
    and status = 'uploading'
    and active = true
  for update;
  if not found then return false; end if;

  update public.catalog_stream_upload_claims
  set state = 'completed', updated_at = now()
  where organization_id = p_organization_id
    and example_id = p_example_id
    and stream_uid = p_stream_uid
    and state = 'attached';
  if not found then raise exception 'catalog Stream claim finalization race'; end if;

  update public.catalog_item_examples
  set status = p_outcome,
      active = (p_outcome = 'ready')
  where organization_id = p_organization_id
    and id = p_example_id
    and stream_uid = p_stream_uid
    and status = 'uploading'
    and active = true;
  if not found then raise exception 'catalog Stream example finalization race'; end if;

  return true;
end;
$$;

revoke all on function public.finalize_catalog_stream_upload(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.finalize_catalog_stream_upload(uuid, uuid, text, text)
  to service_role;

create or replace function public.begin_catalog_stream_example_deletion(
  p_example_id uuid,
  p_organization_id uuid
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_stream_uid text;
begin
  perform pg_advisory_xact_lock(
    hashtextextended('catalog-stream-example:' || p_example_id::text, 0)
  );

  select stream_uid
  into v_stream_uid
  from public.catalog_item_examples
  where organization_id = p_organization_id
    and id = p_example_id
    and source_type = 'cloudflare_stream'
    and stream_uid is not null
    and status in ('uploading', 'ready', 'failed', 'deleting')
  for update;
  if not found then return null; end if;

  perform 1
  from public.catalog_stream_upload_claims
  where organization_id = p_organization_id
    and example_id = p_example_id
    and stream_uid = v_stream_uid
    and state in ('attached', 'completed', 'cleanup_required')
  for update;
  if not found then return null; end if;

  update public.catalog_item_examples
  set active = false, status = 'deleting'
  where organization_id = p_organization_id
    and id = p_example_id
    and stream_uid = v_stream_uid;

  update public.catalog_stream_upload_claims
  set state = 'cleanup_required', updated_at = now()
  where organization_id = p_organization_id
    and example_id = p_example_id
    and stream_uid = v_stream_uid
    and state in ('attached', 'completed', 'cleanup_required');
  if not found then raise exception 'catalog Stream deletion transition race'; end if;

  return v_stream_uid;
end;
$$;

revoke all on function public.begin_catalog_stream_example_deletion(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.begin_catalog_stream_example_deletion(uuid, uuid)
  to service_role;

alter table public.catalog_item_examples enable row level security;
alter table public.catalog_item_examples force row level security;

revoke all on table public.catalog_item_examples from public, anon, authenticated;
grant select, insert, update, delete on table public.catalog_item_examples to service_role;

comment on table public.catalog_item_examples is
  'Tenant-scoped examples attached to bookable catalog items. Public booking reads use server-side service access; clients never mutate this table directly.';
comment on table public.catalog_stream_upload_claims is
  'Durable, tenant-scoped Stream provisioning ledger used for quotas, idempotency, and orphan cleanup.';

-- ============================================================================
-- End supabase/migrations/20260816120000_catalog_item_examples.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260817130000_site_plan_addon.sql
-- ============================================================================

alter table public.catalog_items
  add column if not exists require_has_iguide boolean not null default false;

comment on column public.catalog_items.require_has_iguide is
  'For add-ons, require a selected non-add-on that includes iGUIDE coverage.';

alter table public.catalog_items
  drop constraint if exists catalog_item_addon_rules_only;

alter table public.catalog_items
  add constraint catalog_item_addon_rules_only
  check (
    kind = 'addon'
    or (
      require_has_video = false
      and require_has_media = false
      and require_has_iguide = false
      and exclude_has_aerial = false
    )
  );

insert into public.catalog_items (
  organization_id,
  kind,
  slug,
  name,
  description,
  duration_minutes,
  price_cents,
  taxable,
  active,
  display_order,
  is_photo,
  is_video,
  is_iguide,
  is_aerial,
  require_has_video,
  require_has_media,
  require_has_iguide,
  exclude_has_aerial,
  badge,
  highlight,
  ideal_for
)
values (
  '00000000-0000-0000-0000-000000000001',
  'addon',
  'site_plan',
  'Site Plan',
  'Add a clear property site plan to an iGUIDE booking.',
  20,
  10000,
  true,
  true,
  30,
  false,
  false,
  false,
  false,
  false,
  false,
  true,
  false,
  'iGUIDE add-on',
  false,
  'Listings where buyers benefit from seeing the property layout, structures, and outdoor context.'
)
on conflict (organization_id, slug) do update
set
  kind = excluded.kind,
  name = excluded.name,
  description = excluded.description,
  duration_minutes = excluded.duration_minutes,
  price_cents = excluded.price_cents,
  taxable = excluded.taxable,
  active = excluded.active,
  display_order = excluded.display_order,
  is_photo = excluded.is_photo,
  is_video = excluded.is_video,
  is_iguide = excluded.is_iguide,
  is_aerial = excluded.is_aerial,
  require_has_video = excluded.require_has_video,
  require_has_media = excluded.require_has_media,
  require_has_iguide = excluded.require_has_iguide,
  exclude_has_aerial = excluded.exclude_has_aerial,
  badge = excluded.badge,
  highlight = excluded.highlight,
  ideal_for = excluded.ideal_for,
  updated_at = now();

create or replace function public.create_public_booking_with_jobs(
  p_request_id uuid,
  p_organization_id uuid,
  p_owner_id uuid,
  p_street_address text,
  p_city text,
  p_postal_code text,
  p_unit_number text,
  p_scheduled_at timestamptz,
  p_square_footage integer,
  p_is_vacant text,
  p_include_basement boolean,
  p_client_notes text,
  p_service_item_ids uuid[],
  p_add_on_item_ids uuid[],
  p_admin_notification_email text default null,
  p_app_url text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  has_video boolean := false;
  has_media boolean := false;
  has_iguide boolean := false;
  has_aerial boolean := false;
begin
  if not exists (
    select 1
    from public.bookings booking
    where booking.organization_id = p_organization_id
      and booking.public_request_id = p_request_id
  ) then
    select
      coalesce(pg_catalog.bool_or(catalog.is_video), false),
      coalesce(
        pg_catalog.bool_or(
          catalog.is_photo or catalog.is_video or catalog.is_iguide
        ),
        false
      ),
      coalesce(pg_catalog.bool_or(catalog.is_iguide), false),
      coalesce(pg_catalog.bool_or(catalog.is_aerial), false)
    into has_video, has_media, has_iguide, has_aerial
    from public.catalog_items catalog
    where catalog.id = any(coalesce(p_service_item_ids, '{}'::uuid[]))
      and catalog.organization_id = p_organization_id
      and catalog.active = true
      and catalog.kind in ('bundle', 'a_la_carte');

    if exists (
      select 1
      from public.catalog_items addon
      where addon.id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
        and addon.organization_id = p_organization_id
        and addon.active = true
        and addon.kind = 'addon'
        and (
          (addon.require_has_video and not has_video)
          or (addon.require_has_media and not has_media)
          or (addon.require_has_iguide and not has_iguide)
          or (addon.exclude_has_aerial and has_aerial)
        )
    ) then
      raise exception 'Selected add-on is not eligible for these services'
        using errcode = 'PB002';
    end if;
  end if;

  return public.create_public_booking_with_jobs_catalog_v1(
    p_request_id,
    p_organization_id,
    p_owner_id,
    p_street_address,
    p_city,
    p_postal_code,
    p_unit_number,
    p_scheduled_at,
    p_square_footage,
    p_is_vacant,
    p_include_basement,
    p_client_notes,
    p_service_item_ids,
    p_add_on_item_ids,
    p_admin_notification_email,
    p_app_url
  );
end;
$$;

revoke all on function public.create_public_booking_with_jobs(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) from public, anon, authenticated;
grant execute on function public.create_public_booking_with_jobs(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) to service_role;

comment on function public.create_public_booking_with_jobs(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) is
  'Validates tenant catalog and add-on capability rules, including iGUIDE-only add-ons, before delegating to the atomic booking and integration-outbox transaction.';

-- ============================================================================
-- End supabase/migrations/20260817130000_site_plan_addon.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260817143000_shared_catalog_video_placements.sql
-- ============================================================================

set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table public.catalog_item_example_placements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  catalog_item_id uuid not null,
  source_example_id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text check (description is null or char_length(description) <= 500),
  display_order integer not null check (display_order between 0 and 7),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint catalog_item_example_placements_catalog_tenant_fk
    foreign key (catalog_item_id, organization_id)
    references public.catalog_items(id, organization_id)
    on delete restrict,
  constraint catalog_item_example_placements_source_tenant_fk
    foreign key (source_example_id, organization_id)
    references public.catalog_item_examples(id, organization_id)
    on delete restrict,
  constraint catalog_item_example_placements_source_unique
    unique (organization_id, catalog_item_id, source_example_id),
  constraint catalog_item_example_placements_position_unique
    unique (organization_id, catalog_item_id, display_order)
);

create index catalog_item_example_placements_source_idx
  on public.catalog_item_example_placements (organization_id, source_example_id)
  where active = true;

alter table public.catalog_item_example_placements enable row level security;
alter table public.catalog_item_example_placements force row level security;
revoke all on table public.catalog_item_example_placements from public, anon, authenticated;
grant select, insert, update, delete on table public.catalog_item_example_placements to service_role;

create or replace function public.next_catalog_example_display_order(
  p_organization_id uuid,
  p_catalog_item_id uuid
)
returns integer
language sql
security definer
set search_path = public, pg_temp
as $$
  select candidate
  from generate_series(0, 7) as candidate
  where not exists (
    select 1
    from public.catalog_item_examples e
    where e.organization_id = p_organization_id
      and e.catalog_item_id = p_catalog_item_id
      and e.display_order = candidate
  )
  and not exists (
    select 1
    from public.catalog_item_example_placements p
    where p.organization_id = p_organization_id
      and p.catalog_item_id = p_catalog_item_id
      and p.display_order = candidate
  )
  order by candidate
  limit 1
$$;
revoke all on function public.next_catalog_example_display_order(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.next_catalog_example_display_order(uuid, uuid)
  to service_role;

create or replace function public.guard_catalog_example_placement()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_source_catalog_item_id uuid;
  v_total integer;
begin
  perform pg_advisory_xact_lock(
    hashtextextended('catalog-example-slots:' || new.organization_id::text || ':' || new.catalog_item_id::text, 0)
  );

  select e.catalog_item_id
  into v_source_catalog_item_id
  from public.catalog_item_examples e
  where e.id = new.source_example_id
    and e.organization_id = new.organization_id
    and e.source_type = 'cloudflare_stream'
    and e.kind = 'video'
    and e.stream_uid is not null
    and e.status = 'ready'
    and e.active = true
  for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'shared catalog video source is unavailable';
  end if;
  if new.catalog_item_id = v_source_catalog_item_id then
    raise exception using errcode = 'P0001', message = 'source catalog item already owns this video';
  end if;

  if exists (
    select 1 from public.catalog_item_examples e
    where e.organization_id = new.organization_id
      and e.catalog_item_id = new.catalog_item_id
      and e.display_order = new.display_order
  ) then
    raise exception using errcode = 'P0001', message = 'catalog example display position is occupied';
  end if;

  select
    (select count(*) from public.catalog_item_examples e
      where e.organization_id = new.organization_id and e.catalog_item_id = new.catalog_item_id)
    +
    (select count(*) from public.catalog_item_example_placements p
      where p.organization_id = new.organization_id
        and p.catalog_item_id = new.catalog_item_id
        and (tg_op = 'INSERT' or p.id <> new.id))
  into v_total;
  if v_total >= 8 then
    raise exception using errcode = 'P0001', message = 'catalog item already has eight examples';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger guard_catalog_example_placement
before insert or update on public.catalog_item_example_placements
for each row execute function public.guard_catalog_example_placement();

create or replace function public.guard_catalog_example_base_slot()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_total integer;
begin
  if tg_op = 'UPDATE'
     and new.organization_id = old.organization_id
     and new.catalog_item_id = old.catalog_item_id
     and new.display_order = old.display_order then
    return new;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('catalog-example-slots:' || new.organization_id::text || ':' || new.catalog_item_id::text, 0)
  );
  if exists (
    select 1 from public.catalog_item_example_placements p
    where p.organization_id = new.organization_id
      and p.catalog_item_id = new.catalog_item_id
      and p.display_order = new.display_order
  ) then
    raise exception using errcode = 'P0001', message = 'catalog example display position is occupied';
  end if;

  select
    (select count(*) from public.catalog_item_examples e
      where e.organization_id = new.organization_id
        and e.catalog_item_id = new.catalog_item_id
        and (tg_op = 'INSERT' or e.id <> new.id))
    +
    (select count(*) from public.catalog_item_example_placements p
      where p.organization_id = new.organization_id and p.catalog_item_id = new.catalog_item_id)
  into v_total;
  if v_total >= 8 then
    raise exception using errcode = 'P0001', message = 'catalog item already has eight examples';
  end if;
  return new;
end;
$$;

create trigger guard_catalog_example_base_slot
before insert or update of organization_id, catalog_item_id, display_order
on public.catalog_item_examples
for each row execute function public.guard_catalog_example_base_slot();

create or replace function public.protect_shared_catalog_stream_source()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1
    from public.catalog_item_example_placements p
    where p.organization_id = old.organization_id
      and p.source_example_id = old.id
  ) then
    if tg_op = 'DELETE'
       or new.organization_id is distinct from old.organization_id
       or new.catalog_item_id is distinct from old.catalog_item_id
       or new.stream_uid is distinct from old.stream_uid
       or new.source_type is distinct from old.source_type
       or new.kind is distinct from old.kind
       or new.status is distinct from old.status
       or new.active is distinct from old.active then
      raise exception using errcode = 'P0001', message = 'catalog video is still shared';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger protect_shared_catalog_stream_source
before update or delete on public.catalog_item_examples
for each row execute function public.protect_shared_catalog_stream_source();

create or replace function public.attach_external_catalog_example(
  p_organization_id uuid,
  p_catalog_item_id uuid,
  p_title text,
  p_description text,
  p_kind text,
  p_external_url text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_display_order integer;
  v_id uuid;
begin
  if p_kind not in ('video', 'interactive', 'link')
     or char_length(btrim(coalesce(p_title, ''))) not between 1 and 120
     or char_length(coalesce(p_description, '')) > 500
     or p_external_url not like 'https://%'
     or char_length(p_external_url) > 2048 then
    return null;
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('catalog-example-slots:' || p_organization_id::text || ':' || p_catalog_item_id::text, 0)
  );
  if not exists (
    select 1 from public.catalog_items
    where id = p_catalog_item_id and organization_id = p_organization_id
  ) then return null; end if;
  v_display_order := public.next_catalog_example_display_order(p_organization_id, p_catalog_item_id);
  if v_display_order is null then return null; end if;

  insert into public.catalog_item_examples (
    organization_id, catalog_item_id, title, description, kind, source_type,
    external_url, status, active, display_order
  ) values (
    p_organization_id, p_catalog_item_id, btrim(p_title), nullif(btrim(p_description), ''),
    p_kind, 'external_url', p_external_url, 'ready', true, v_display_order
  ) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.attach_external_catalog_example(uuid, uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.attach_external_catalog_example(uuid, uuid, text, text, text, text)
  to service_role;

create or replace function public.attach_shared_catalog_stream_example(
  p_organization_id uuid,
  p_catalog_item_id uuid,
  p_source_example_id uuid,
  p_title text,
  p_description text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_display_order integer;
  v_id uuid;
begin
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 120
     or char_length(coalesce(p_description, '')) > 500 then
    return null;
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('catalog-stream-example:' || p_source_example_id::text, 0)
  );
  perform pg_advisory_xact_lock(
    hashtextextended('catalog-example-slots:' || p_organization_id::text || ':' || p_catalog_item_id::text, 0)
  );
  select id into v_id
  from public.catalog_item_example_placements
  where organization_id = p_organization_id
    and catalog_item_id = p_catalog_item_id
    and source_example_id = p_source_example_id;
  if found then return v_id; end if;
  v_display_order := public.next_catalog_example_display_order(p_organization_id, p_catalog_item_id);
  if v_display_order is null then return null; end if;

  insert into public.catalog_item_example_placements (
    organization_id, catalog_item_id, source_example_id, title, description,
    display_order, active
  ) values (
    p_organization_id, p_catalog_item_id, p_source_example_id, btrim(p_title),
    nullif(btrim(p_description), ''), v_display_order, true
  ) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.attach_shared_catalog_stream_example(uuid, uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.attach_shared_catalog_stream_example(uuid, uuid, uuid, text, text)
  to service_role;

create or replace function public.remove_shared_catalog_stream_placement(
  p_organization_id uuid,
  p_placement_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_catalog_item_id uuid;
  v_source_example_id uuid;
begin
  select catalog_item_id, source_example_id
  into v_catalog_item_id, v_source_example_id
  from public.catalog_item_example_placements
  where id = p_placement_id and organization_id = p_organization_id
  for update;
  if not found then return false; end if;

  perform pg_advisory_xact_lock(
    hashtextextended('catalog-stream-example:' || v_source_example_id::text, 0)
  );
  perform pg_advisory_xact_lock(
    hashtextextended('catalog-example-slots:' || p_organization_id::text || ':' || v_catalog_item_id::text, 0)
  );
  delete from public.catalog_item_example_placements
  where id = p_placement_id and organization_id = p_organization_id;
  return found;
end;
$$;
revoke all on function public.remove_shared_catalog_stream_placement(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.remove_shared_catalog_stream_placement(uuid, uuid)
  to service_role;

create or replace function public.claim_catalog_stream_upload(
  p_claim_id uuid,
  p_organization_id uuid,
  p_catalog_item_id uuid
) returns text
language plpgsql
set search_path = public, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text, 0));
  perform pg_advisory_xact_lock(
    hashtextextended('catalog-example-slots:' || p_organization_id::text || ':' || p_catalog_item_id::text, 0)
  );
  if exists (select 1 from public.catalog_stream_upload_claims where id = p_claim_id) then return 'duplicate'; end if;
  if not exists (
    select 1 from public.catalog_items where id = p_catalog_item_id and organization_id = p_organization_id
  ) then return 'catalog_not_found'; end if;
  if (
    select count(*) from public.catalog_stream_upload_claims
    where organization_id = p_organization_id and created_at >= now() - interval '1 hour'
  ) >= 10 then return 'rate_limited'; end if;
  if (
    select count(*) from public.catalog_stream_upload_claims
    where organization_id = p_organization_id
      and state in ('claimed', 'provider_unknown', 'provisioned', 'attached')
  ) >= 2 then return 'too_many_pending'; end if;
  if public.next_catalog_example_display_order(p_organization_id, p_catalog_item_id) is null then
    return 'max_examples';
  end if;
  insert into public.catalog_stream_upload_claims (id, organization_id, catalog_item_id)
  values (p_claim_id, p_organization_id, p_catalog_item_id);
  return 'claimed';
end;
$$;

create or replace function public.attach_catalog_stream_upload(
  p_claim_id uuid,
  p_organization_id uuid,
  p_catalog_item_id uuid,
  p_stream_uid text,
  p_title text,
  p_description text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_example_id uuid;
  v_display_order integer;
begin
  perform pg_advisory_xact_lock(
    hashtextextended('catalog-example-slots:' || p_organization_id::text || ':' || p_catalog_item_id::text, 0)
  );
  perform 1 from public.catalog_stream_upload_claims
  where id = p_claim_id and organization_id = p_organization_id
    and catalog_item_id = p_catalog_item_id and stream_uid = p_stream_uid and state = 'provisioned'
  for update;
  if not found then return null; end if;
  v_display_order := public.next_catalog_example_display_order(p_organization_id, p_catalog_item_id);
  if v_display_order is null then return null; end if;

  insert into public.catalog_item_examples (
    organization_id, catalog_item_id, title, description, kind, source_type,
    stream_uid, status, active, display_order
  ) values (
    p_organization_id, p_catalog_item_id, p_title, nullif(p_description, ''),
    'video', 'cloudflare_stream', p_stream_uid, 'uploading', true, v_display_order
  ) returning id into v_example_id;

  update public.catalog_stream_upload_claims
  set example_id = v_example_id, state = 'attached', updated_at = now()
  where id = p_claim_id and organization_id = p_organization_id
    and catalog_item_id = p_catalog_item_id and stream_uid = p_stream_uid and state = 'provisioned';
  if not found then raise exception 'catalog stream upload claim changed during attachment'; end if;
  return v_example_id;
end;
$$;

create or replace function public.begin_catalog_stream_example_deletion(
  p_example_id uuid,
  p_organization_id uuid
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_stream_uid text;
begin
  perform pg_advisory_xact_lock(hashtextextended('catalog-stream-example:' || p_example_id::text, 0));
  select stream_uid into v_stream_uid
  from public.catalog_item_examples
  where organization_id = p_organization_id and id = p_example_id
    and source_type = 'cloudflare_stream' and stream_uid is not null
    and status in ('uploading', 'ready', 'failed', 'deleting')
  for update;
  if not found then return null; end if;
  if exists (
    select 1 from public.catalog_item_example_placements
    where organization_id = p_organization_id and source_example_id = p_example_id
  ) then return null; end if;

  perform 1 from public.catalog_stream_upload_claims
  where organization_id = p_organization_id and example_id = p_example_id
    and stream_uid = v_stream_uid and state in ('attached', 'completed', 'cleanup_required')
  for update;
  if not found then return null; end if;

  update public.catalog_item_examples set active = false, status = 'deleting'
  where organization_id = p_organization_id and id = p_example_id and stream_uid = v_stream_uid;
  update public.catalog_stream_upload_claims set state = 'cleanup_required', updated_at = now()
  where organization_id = p_organization_id and example_id = p_example_id
    and stream_uid = v_stream_uid and state in ('attached', 'completed', 'cleanup_required');
  if not found then raise exception 'catalog Stream deletion transition race'; end if;
  return v_stream_uid;
end;
$$;

comment on table public.catalog_item_example_placements is
  'Tenant-scoped reusable placements of one ready managed video on additional catalog items. Removing a placement never deletes the provider asset.';

-- ============================================================================
-- End supabase/migrations/20260817143000_shared_catalog_video_placements.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260817173000_catalog_video_dimensions.sql
-- ============================================================================

set lock_timeout = '5s';

alter table public.catalog_item_examples
  add column if not exists video_width integer,
  add column if not exists video_height integer;

alter table public.catalog_item_examples
  drop constraint if exists catalog_item_examples_video_dimensions_check;
alter table public.catalog_item_examples
  add constraint catalog_item_examples_video_dimensions_check check (
    (video_width is null and video_height is null)
    or (
      video_width is not null
      and video_height is not null
      and
      source_type = 'cloudflare_stream'
      and kind = 'video'
      and video_width between 1 and 32768
      and video_height between 1 and 32768
    )
  );

create or replace function public.record_catalog_stream_example_dimensions(
  p_example_id uuid,
  p_organization_id uuid,
  p_stream_uid text,
  p_video_width integer,
  p_video_height integer
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_video_width is null
    or p_video_height is null
    or p_video_width not between 1 and 32768
    or p_video_height not between 1 and 32768 then
    return false;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('catalog-stream-example:' || p_example_id::text, 0)
  );

  if exists (
    select 1
    from public.catalog_item_examples
    where id = p_example_id
      and organization_id = p_organization_id
      and source_type = 'cloudflare_stream'
      and kind = 'video'
      and stream_uid = p_stream_uid
      and status = 'ready'
      and active = true
      and video_width = p_video_width
      and video_height = p_video_height
  ) then
    return true;
  end if;

  update public.catalog_item_examples
  set video_width = p_video_width,
      video_height = p_video_height
  where id = p_example_id
    and organization_id = p_organization_id
    and source_type = 'cloudflare_stream'
    and kind = 'video'
    and stream_uid = p_stream_uid
    and status = 'ready'
    and active = true
    and video_width is null
    and video_height is null;

  return found;
end;
$$;

revoke all on function public.record_catalog_stream_example_dimensions(uuid, uuid, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.record_catalog_stream_example_dimensions(uuid, uuid, text, integer, integer)
  to service_role;

create or replace function public.finalize_catalog_stream_upload_with_dimensions(
  p_example_id uuid,
  p_organization_id uuid,
  p_stream_uid text,
  p_video_width integer,
  p_video_height integer
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_video_width is null
    or p_video_height is null
    or p_video_width not between 1 and 32768
    or p_video_height not between 1 and 32768 then
    return false;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('catalog-stream-example:' || p_example_id::text, 0)
  );

  if exists (
    select 1
    from public.catalog_stream_upload_claims c
    join public.catalog_item_examples e
      on e.id = c.example_id and e.organization_id = c.organization_id
    where c.organization_id = p_organization_id
      and c.example_id = p_example_id
      and c.stream_uid = p_stream_uid
      and c.state = 'completed'
      and e.status = 'ready'
      and e.active = true
      and e.video_width = p_video_width
      and e.video_height = p_video_height
  ) then
    return true;
  end if;

  perform 1
  from public.catalog_stream_upload_claims
  where organization_id = p_organization_id
    and example_id = p_example_id
    and stream_uid = p_stream_uid
    and state = 'attached'
  for update;
  if not found then return false; end if;

  perform 1
  from public.catalog_item_examples
  where organization_id = p_organization_id
    and id = p_example_id
    and source_type = 'cloudflare_stream'
    and kind = 'video'
    and stream_uid = p_stream_uid
    and status = 'uploading'
    and active = true
  for update;
  if not found then return false; end if;

  update public.catalog_stream_upload_claims
  set state = 'completed', updated_at = now()
  where organization_id = p_organization_id
    and example_id = p_example_id
    and stream_uid = p_stream_uid
    and state = 'attached';
  if not found then raise exception 'catalog Stream claim dimension finalization race'; end if;

  update public.catalog_item_examples
  set status = 'ready',
      active = true,
      video_width = p_video_width,
      video_height = p_video_height
  where organization_id = p_organization_id
    and id = p_example_id
    and stream_uid = p_stream_uid
    and status = 'uploading'
    and active = true;
  if not found then raise exception 'catalog Stream dimension finalization race'; end if;

  return true;
end;
$$;

revoke all on function public.finalize_catalog_stream_upload_with_dimensions(uuid, uuid, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.finalize_catalog_stream_upload_with_dimensions(uuid, uuid, text, integer, integer)
  to service_role;

comment on column public.catalog_item_examples.video_width is
  'Validated native input width reported by Cloudflare Stream after processing.';
comment on column public.catalog_item_examples.video_height is
  'Validated native input height reported by Cloudflare Stream after processing.';

-- ============================================================================
-- End supabase/migrations/20260817173000_catalog_video_dimensions.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260817190000_grouped_catalog_sample_pills.sql
-- ============================================================================

set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.catalog_item_examples
  add column sample_group_key text,
  add column sample_group_label text;

alter table public.catalog_item_examples
  add constraint catalog_item_examples_sample_group_pair
  check (
    (sample_group_key is null and sample_group_label is null)
    or (
      sample_group_key is not null
      and sample_group_label is not null
      and sample_group_key ~ '^[a-z][a-z0-9_]{0,31}$'
      and char_length(btrim(sample_group_label)) between 1 and 24
      and sample_group_label !~ '[[:cntrl:]]'
    )
  );

comment on column public.catalog_item_examples.sample_group_key is
  'Optional stable group key for the capability pill that opens this example. Null legacy rows derive a safe group from kind.';
comment on column public.catalog_item_examples.sample_group_label is
  'Optional customer-facing capability pill label. Paired with sample_group_key and bounded to 24 characters.';

create or replace function public.attach_external_catalog_example(
  p_organization_id uuid,
  p_catalog_item_id uuid,
  p_title text,
  p_description text,
  p_kind text,
  p_external_url text,
  p_sample_group_key text,
  p_sample_group_label text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_display_order integer;
  v_id uuid;
begin
  if p_kind not in ('video', 'interactive', 'link')
     or char_length(btrim(coalesce(p_title, ''))) not between 1 and 120
     or char_length(coalesce(p_description, '')) > 500
     or p_external_url not like 'https://%'
     or char_length(p_external_url) > 2048
     or p_sample_group_key is null
     or p_sample_group_label is null
     or p_sample_group_key !~ '^[a-z][a-z0-9_]{0,31}$'
     or char_length(btrim(p_sample_group_label)) not between 1 and 24
     or p_sample_group_label ~ '[[:cntrl:]]' then
    return null;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('catalog-example-slots:' || p_organization_id::text || ':' || p_catalog_item_id::text, 0)
  );
  if not exists (
    select 1 from public.catalog_items
    where id = p_catalog_item_id and organization_id = p_organization_id
  ) then return null; end if;

  v_display_order := public.next_catalog_example_display_order(p_organization_id, p_catalog_item_id);
  if v_display_order is null then return null; end if;

  insert into public.catalog_item_examples (
    organization_id, catalog_item_id, title, description, kind, source_type,
    external_url, sample_group_key, sample_group_label, status, active, display_order
  ) values (
    p_organization_id, p_catalog_item_id, btrim(p_title), nullif(btrim(p_description), ''),
    p_kind, 'external_url', p_external_url, p_sample_group_key,
    btrim(p_sample_group_label), 'ready', true, v_display_order
  ) returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.attach_external_catalog_example(
  uuid, uuid, text, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.attach_external_catalog_example(
  uuid, uuid, text, text, text, text, text, text
) to service_role;

create or replace function public.protect_shared_catalog_stream_source()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1
    from public.catalog_item_example_placements p
    where p.organization_id = old.organization_id
      and p.source_example_id = old.id
  ) then
    if tg_op = 'DELETE'
       or new.organization_id is distinct from old.organization_id
       or new.catalog_item_id is distinct from old.catalog_item_id
       or new.stream_uid is distinct from old.stream_uid
       or new.source_type is distinct from old.source_type
       or new.kind is distinct from old.kind
       or new.sample_group_key is distinct from old.sample_group_key
       or new.sample_group_label is distinct from old.sample_group_label
       or new.status is distinct from old.status
       or new.active is distinct from old.active then
      raise exception using errcode = 'P0001', message = 'catalog video is still shared';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- Pixel Blaster's Reel remains one service and one price with two creative styles.
do $$
declare
  v_rows integer;
begin
  if not exists (
    select 1 from public.catalog_items
    where organization_id = '00000000-0000-0000-0000-000000000001'
      and slug in ('social_media_reel', 'social_media_special')
  ) then
    return;
  end if;

  update public.catalog_items
  set description = $copy$Short vertical video for social media. Choose a smooth One-Take walkthrough or an Edited Reel made from short clips cut to music. Both styles focus on the main spaces with a clean, streamlined finish. For detail shots, advanced colour work, and cinematic coverage, choose the Full Video Tour.$copy$,
      updated_at = now()
  where organization_id = '00000000-0000-0000-0000-000000000001'
    and slug = 'social_media_reel';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'Expected exactly one Pixel Social Media Reel row, found %', v_rows;
  end if;

  update public.catalog_items
  set description = $copy$Your choice of a One-Take Reel or Edited Reel, complemented by drone footage
Weekly analytics
Up to 7 drone photos
Up to 2,500 sq.ft of measuring included. Extra billed $40 per 500 sq. ft ($50 for iGuide Premium). Houses over 2,500 sq ft: +$50 video overage.$copy$,
      updated_at = now()
  where organization_id = '00000000-0000-0000-0000-000000000001'
    and slug = 'social_media_special';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'Expected exactly one Pixel Social Media Special row, found %', v_rows;
  end if;
end;
$$;

-- ============================================================================
-- End supabase/migrations/20260817190000_grouped_catalog_sample_pills.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260831144638_private_booking_internal_notes_expand.sql
-- ============================================================================

-- Expand phase: move booking shoot notes behind a service-only boundary while
-- preserving the currently deployed application's legacy writer until cutover.
-- The migration runner executes this file inside one transaction.

set local lock_timeout = '5s';
set local statement_timeout = '60s';
lock table public.bookings in share row exclusive mode;

do $$
begin
  if exists (
    select 1
    from public.bookings
    where internal_notes is not null
      and char_length(internal_notes) > 2000
  ) then
    raise exception using
      errcode = '22023',
      message = 'legacy booking internal note exceeds the private-note limit';
  end if;
end;
$$;

-- Production historically relied only on bookings.id as the primary key. The
-- private child is tenant-qualified, so establish the matching parent key in
-- this same bounded transaction before creating its composite foreign key.
alter table public.bookings
  add constraint bookings_organization_id_id_key
  unique (organization_id, id);

-- Close raw owner seeding immediately, before the private table is exposed to
-- any application version. Organization admins retain the legacy bridge during
-- the rolling deployment window.
drop policy if exists "bookings: owner or org admin insert" on public.bookings;
create policy "bookings: owner or org admin insert"
  on public.bookings for insert
  to authenticated
  with check (
    (
      owner_id = (select auth.uid())
      and organization_id = public.current_organization_id()
      and allow_schedule_overlap = false
      and internal_notes is null
    )
    or public.is_organization_admin(organization_id)
  );

create table public.booking_internal_notes (
  booking_id uuid primary key,
  organization_id uuid not null,
  notes text,
  revision bigint not null default 1,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint booking_internal_notes_booking_tenant_fk
    foreign key (organization_id, booking_id)
    references public.bookings (organization_id, id)
    on delete cascade,
  constraint booking_internal_notes_tenant_key
    unique (organization_id, booking_id),
  constraint booking_internal_notes_revision_check
    check (revision >= 1),
  constraint booking_internal_notes_length_check
    check (notes is null or char_length(notes) between 1 and 2000)
);

alter table public.booking_internal_notes enable row level security;
alter table public.booking_internal_notes force row level security;
revoke all on table public.booking_internal_notes
  from public, anon, authenticated, service_role;

insert into public.booking_internal_notes (
  booking_id,
  organization_id,
  notes,
  revision,
  updated_by,
  created_at,
  updated_at
)
select
  booking.id,
  booking.organization_id,
  booking.internal_notes,
  1,
  null,
  booking.created_at,
  booking.updated_at
from public.bookings booking
where booking.internal_notes is not null;

create function public.mirror_legacy_booking_internal_notes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.internal_notes is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.internal_notes is not distinct from old.internal_notes then
    return new;
  end if;
  if new.internal_notes is not null and char_length(new.internal_notes) > 2000 then
    raise exception using
      errcode = '22023',
      message = 'booking internal note exceeds the private-note limit';
  end if;
  if exists (
    select 1
    from public.booking_internal_notes note
    where note.organization_id = new.organization_id
      and note.booking_id = new.id
      and note.notes is not distinct from new.internal_notes
  ) then
    return new;
  end if;

  insert into public.booking_internal_notes (
    booking_id,
    organization_id,
    notes,
    revision,
    updated_by,
    created_at,
    updated_at
  ) values (
    new.id,
    new.organization_id,
    new.internal_notes,
    1,
    auth.uid(),
    now(),
    now()
  )
  on conflict (booking_id) do update
    set organization_id = excluded.organization_id,
        notes = excluded.notes,
        revision = public.booking_internal_notes.revision + 1,
        updated_by = excluded.updated_by,
        updated_at = now();
  return new;
end;
$$;

revoke all on function public.mirror_legacy_booking_internal_notes()
  from public, anon, authenticated, service_role;

create trigger bookings_mirror_legacy_internal_notes
  after insert or update of internal_notes
  on public.bookings
  for each row execute function public.mirror_legacy_booking_internal_notes();

create function public.get_booking_internal_notes(
  p_organization_id uuid,
  p_booking_ids uuid[],
  p_actor_id uuid
)
returns table (
  booking_id uuid,
  notes text,
  revision bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_booking_ids is null or cardinality(p_booking_ids) > 1000 then
    raise exception using errcode = '22023', message = 'invalid private-note read scope';
  end if;
  if not exists (
    select 1
    from public.organization_members membership
    join public.profiles profile
      on profile.id = membership.profile_id
     and profile.organization_id = membership.organization_id
    where membership.organization_id = p_organization_id
      and membership.profile_id = p_actor_id
      and membership.role in ('owner', 'admin')
      and profile.role = 'admin'
      and profile.archived_at is null
  ) then
    raise exception using errcode = '42501', message = 'private-note actor is not an active organization admin';
  end if;

  return query
    select note.booking_id, note.notes, note.revision
    from public.booking_internal_notes note
    join public.bookings booking
      on booking.organization_id = note.organization_id
     and booking.id = note.booking_id
    where note.organization_id = p_organization_id
      and note.booking_id = any(p_booking_ids);
end;
$$;

revoke all on function public.get_booking_internal_notes(uuid, uuid[], uuid)
  from public, anon, authenticated;
grant execute on function public.get_booking_internal_notes(uuid, uuid[], uuid)
  to service_role;

create function public.update_booking_internal_notes(
  p_organization_id uuid,
  p_booking_id uuid,
  p_expected_revision bigint,
  p_notes text,
  p_actor_id uuid
)
returns table (
  result_status text,
  result_notes text,
  result_revision bigint
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current_notes text;
  v_current_revision bigint;
begin
  if p_expected_revision is null or p_expected_revision < 0 then
    raise exception using errcode = '22023', message = 'invalid expected private-note revision';
  end if;
  if p_notes is not null and (
    p_notes is distinct from btrim(p_notes)
    or char_length(p_notes) < 1
    or char_length(p_notes) > 2000
  ) then
    raise exception using errcode = '22023', message = 'invalid normalized private note';
  end if;
  if not exists (
    select 1
    from public.organization_members membership
    join public.profiles profile
      on profile.id = membership.profile_id
     and profile.organization_id = membership.organization_id
    where membership.organization_id = p_organization_id
      and membership.profile_id = p_actor_id
      and membership.role in ('owner', 'admin')
      and profile.role = 'admin'
      and profile.archived_at is null
  ) then
    raise exception using errcode = '42501', message = 'private-note actor is not an active organization admin';
  end if;

  perform 1
  from public.bookings booking
  where booking.organization_id = p_organization_id
    and booking.id = p_booking_id
  for update;
  if not found then
    return query select 'not_found'::text, null::text, null::bigint;
    return;
  end if;

  select note.notes, note.revision
  into v_current_notes, v_current_revision
  from public.booking_internal_notes note
  where note.organization_id = p_organization_id
    and note.booking_id = p_booking_id
  for update;
  v_current_revision := coalesce(v_current_revision, 0);

  if p_expected_revision <> v_current_revision then
    return query
      select 'conflict'::text, v_current_notes, v_current_revision;
    return;
  end if;
  if v_current_revision > 0 and v_current_notes is not distinct from p_notes then
    update public.bookings booking
    set internal_notes = p_notes
    where booking.organization_id = p_organization_id
      and booking.id = p_booking_id
      and booking.internal_notes is distinct from p_notes;
    return query select 'saved'::text, v_current_notes, v_current_revision;
    return;
  end if;

  if v_current_revision = 0 then
    insert into public.booking_internal_notes (
      booking_id,
      organization_id,
      notes,
      revision,
      updated_by
    ) values (
      p_booking_id,
      p_organization_id,
      p_notes,
      1,
      p_actor_id
    )
    returning notes, revision into v_current_notes, v_current_revision;
  else
    update public.booking_internal_notes note
    set notes = p_notes,
        revision = note.revision + 1,
        updated_by = p_actor_id,
        updated_at = now()
    where note.organization_id = p_organization_id
      and note.booking_id = p_booking_id
    returning note.notes, note.revision
    into v_current_notes, v_current_revision;
  end if;

  update public.bookings booking
  set internal_notes = v_current_notes
  where booking.organization_id = p_organization_id
    and booking.id = p_booking_id
    and booking.internal_notes is distinct from v_current_notes;

  return query select 'saved'::text, v_current_notes, v_current_revision;
end;
$$;

revoke all on function public.update_booking_internal_notes(uuid, uuid, bigint, text, uuid)
  from public, anon, authenticated;
grant execute on function public.update_booking_internal_notes(uuid, uuid, bigint, text, uuid)
  to service_role;

comment on table public.booking_internal_notes is
  'Service-only private shoot notes. Browser roles must never read or mutate this table.';
comment on function public.update_booking_internal_notes(uuid, uuid, bigint, text, uuid) is
  'Service-role-only tenant-scoped optimistic mutation boundary for private shoot notes.';

-- ============================================================================
-- End supabase/migrations/20260831144638_private_booking_internal_notes_expand.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260831144639_private_booking_internal_notes_contract.sql
-- ============================================================================

-- Contract phase: run only after the application has switched every booking-note
-- reader/writer to booking_internal_notes and the revisioned service-only RPC.
-- The enclosing migration runner executes this file in one transaction.

set local lock_timeout = '5s';
set local statement_timeout = '60s';
lock table public.bookings in access exclusive mode;
lock table public.booking_internal_notes in share row exclusive mode;

do $$
begin
  if exists (
    select 1
    from public.bookings booking
    left join public.booking_internal_notes note
      on note.organization_id = booking.organization_id
     and note.booking_id = booking.id
    where (booking.internal_notes is not null or note.booking_id is not null)
      and booking.internal_notes is distinct from note.notes
  ) then
    raise exception using
      errcode = 'P0001',
      message = 'legacy and private booking notes are not exactly synchronized';
  end if;
end;
$$;

drop trigger if exists bookings_mirror_legacy_internal_notes on public.bookings;

update public.bookings
set internal_notes = null
where internal_notes is not null;

alter table public.bookings
  add constraint bookings_internal_notes_must_be_null
  check (internal_notes is null)
  not valid;

alter table public.bookings
  validate constraint bookings_internal_notes_must_be_null;

drop function if exists public.mirror_legacy_booking_internal_notes();

create or replace function public.update_booking_internal_notes(
  p_organization_id uuid,
  p_booking_id uuid,
  p_expected_revision bigint,
  p_notes text,
  p_actor_id uuid
)
returns table (
  result_status text,
  result_notes text,
  result_revision bigint
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current_notes text;
  v_current_revision bigint;
begin
  if p_expected_revision is null or p_expected_revision < 0 then
    raise exception using errcode = '22023', message = 'invalid expected private-note revision';
  end if;
  if p_notes is not null and (
    p_notes is distinct from btrim(p_notes)
    or char_length(p_notes) < 1
    or char_length(p_notes) > 2000
  ) then
    raise exception using errcode = '22023', message = 'invalid normalized private note';
  end if;
  if not exists (
    select 1
    from public.organization_members membership
    join public.profiles profile
      on profile.id = membership.profile_id
     and profile.organization_id = membership.organization_id
    where membership.organization_id = p_organization_id
      and membership.profile_id = p_actor_id
      and membership.role in ('owner', 'admin')
      and profile.role = 'admin'
      and profile.archived_at is null
  ) then
    raise exception using errcode = '42501', message = 'private-note actor is not an active organization admin';
  end if;

  perform 1
  from public.bookings booking
  where booking.organization_id = p_organization_id
    and booking.id = p_booking_id
  for update;
  if not found then
    return query select 'not_found'::text, null::text, null::bigint;
    return;
  end if;

  select note.notes, note.revision
  into v_current_notes, v_current_revision
  from public.booking_internal_notes note
  where note.organization_id = p_organization_id
    and note.booking_id = p_booking_id
  for update;
  v_current_revision := coalesce(v_current_revision, 0);

  if p_expected_revision <> v_current_revision then
    return query select 'conflict'::text, v_current_notes, v_current_revision;
    return;
  end if;
  if v_current_revision > 0 and v_current_notes is not distinct from p_notes then
    return query select 'saved'::text, v_current_notes, v_current_revision;
    return;
  end if;

  if v_current_revision = 0 then
    insert into public.booking_internal_notes (
      booking_id,
      organization_id,
      notes,
      revision,
      updated_by
    ) values (
      p_booking_id,
      p_organization_id,
      p_notes,
      1,
      p_actor_id
    )
    returning notes, revision into v_current_notes, v_current_revision;
  else
    update public.booking_internal_notes note
    set notes = p_notes,
        revision = note.revision + 1,
        updated_by = p_actor_id,
        updated_at = now()
    where note.organization_id = p_organization_id
      and note.booking_id = p_booking_id
    returning note.notes, note.revision
    into v_current_notes, v_current_revision;
  end if;

  return query select 'saved'::text, v_current_notes, v_current_revision;
end;
$$;

revoke all on table public.booking_internal_notes
  from public, anon, authenticated, service_role;
revoke all on function public.update_booking_internal_notes(uuid, uuid, bigint, text, uuid)
  from public, anon, authenticated;
grant execute on function public.update_booking_internal_notes(uuid, uuid, bigint, text, uuid)
  to service_role;

comment on column public.bookings.internal_notes is
  'Legacy compatibility column. Must remain NULL; private notes live in service-only booking_internal_notes.';
comment on function public.update_booking_internal_notes(uuid, uuid, bigint, text, uuid) is
  'Service-role-only post-contract tenant-scoped optimistic mutation boundary for private shoot notes.';

-- ============================================================================
-- End supabase/migrations/20260831144639_private_booking_internal_notes_contract.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260905100200_admin_booking_lifecycle.sql
-- ============================================================================

-- Service-only admin aggregate. No provider calls or new browser grants.
alter table public.bookings add column lifecycle_version bigint not null default 1;
create function public.bump_booking_lifecycle_version() returns trigger language plpgsql set search_path='' as $$
begin
  if old.status='cancelled' and (new.status is distinct from old.status or new.scheduled_at is distinct from old.scheduled_at or new.scheduled_ends_at is distinct from old.scheduled_ends_at) then
    raise exception 'Cancelled booking cannot be moved or reopened' using errcode='PB004';
  end if;
  new.lifecycle_version := old.lifecycle_version + 1;
  return new;
end $$;
create trigger bookings_lifecycle_version before update on public.bookings for each row execute function public.bump_booking_lifecycle_version();

create table public.admin_booking_requests (
 organization_id uuid not null, request_id uuid not null, actor_id uuid not null,
 input jsonb not null, booking_id uuid not null references public.bookings(id), result jsonb not null,
 primary key(organization_id,request_id)
);
alter table public.admin_booking_requests enable row level security;
revoke all on public.admin_booking_requests from public,anon,authenticated;
grant all on public.admin_booking_requests to service_role;

create function public.save_admin_booking_aggregate(p_organization_id uuid,p_actor_id uuid,p_request_id uuid,p_booking_id uuid,p_expected_version bigint,p_input jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_owner uuid := (p_input->>'owner_id')::uuid;
  v_ids uuid[]; v_property uuid; v_booking uuid; v_start timestamptz := (p_input->>'scheduled_at')::timestamptz;
  v_sqft integer := (p_input->>'square_footage')::integer;
  v_duration integer; v_services text[]; v_addons text[];
  v_old public.bookings%rowtype; v_request public.admin_booking_requests%rowtype;
  v_fingerprint jsonb; v_result jsonb; v_retained boolean := false; v_version bigint;
begin
  if not exists(select 1 from public.profiles p join public.organization_members m on m.profile_id=p.id and m.organization_id=p_organization_id where p.id=p_actor_id and p.organization_id=p_organization_id and p.archived_at is null and m.role in ('owner','admin'))
    or not exists(select 1 from public.profiles p where p.id=v_owner and p.organization_id=p_organization_id and p.role='realtor' and p.archived_at is null) then
    raise exception 'Not authorized' using errcode='PB001';
  end if;
  if p_request_id is null then raise exception 'Request key required' using errcode='PB002'; end if;
  select array_agg(value::uuid order by value::uuid) into v_ids from jsonb_array_elements_text(p_input->'catalog_item_ids');
  v_fingerprint := jsonb_build_object('booking',p_booking_id,'version',p_expected_version,'input',p_input || jsonb_build_object('catalog_item_ids',to_jsonb(v_ids)));
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||p_request_id::text,2));
  select * into v_request from public.admin_booking_requests where organization_id=p_organization_id and request_id=p_request_id;
  if found then
    if v_request.actor_id<>p_actor_id or v_request.input is distinct from v_fingerprint then raise exception 'Changed request' using errcode='PB003'; end if;
    return v_request.result || '{"replayed":true}'::jsonb;
  end if;
  if p_booking_id is not null then
    select * into v_old from public.bookings where id=p_booking_id and organization_id=p_organization_id and owner_id=v_owner for update;
    if not found or p_expected_version is null or v_old.lifecycle_version<>p_expected_version or v_old.status='cancelled' then raise exception 'Booking changed; reload' using errcode='PB004'; end if;
    v_retained := v_ids is not distinct from (select array_agg(catalog_item_id order by catalog_item_id) from public.booking_line_items where booking_id=p_booking_id);
  end if;
  if nullif(btrim(p_input->>'street_address'),'') is null or (p_booking_id is null and v_start is null) or v_sqft<0 then raise exception 'Invalid input' using errcode='PB002'; end if;
  if not v_retained then
  if coalesce(cardinality(v_ids),0)=0 or cardinality(v_ids)<>(select count(distinct x) from unnest(v_ids) x)
    or exists(select 1 from unnest(v_ids) x left join public.catalog_items c on c.id=x and c.organization_id=p_organization_id and (c.active or exists(select 1 from public.booking_line_items l where l.booking_id=p_booking_id and l.catalog_item_id=x)) where c.id is null)
    or not exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind in ('bundle','a_la_carte'))
    or (select count(*) from public.catalog_items c where c.id=any(v_ids) and c.kind='bundle')>1 then
    raise exception 'Invalid catalog selection' using errcode='PB002';
  end if;
  if exists(select 1 from public.catalog_items a where a.id=any(v_ids) and a.kind='addon' and (
    (a.require_has_video and not exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind<>'addon' and c.is_video)) or
    (a.require_has_media and not exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind<>'addon' and (c.is_video or c.is_photo or c.is_iguide))) or
    (a.exclude_has_aerial and exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind<>'addon' and c.is_aerial)))) then
    raise exception 'Ineligible add-on' using errcode='PB002';
  end if;
  select greatest(sum(coalesce(l.unit_duration_minutes*l.quantity,c.duration_minutes)),60), coalesce(array_agg(coalesce(l.item_slug,c.slug) order by array_position(v_ids,c.id)) filter(where coalesce(l.item_kind,c.kind::text)<>'addon'),'{}'), coalesce(array_agg(coalesce(l.item_slug,c.slug) order by array_position(v_ids,c.id)) filter(where coalesce(l.item_kind,c.kind::text)='addon'),'{}') into v_duration,v_services,v_addons from public.catalog_items c left join public.booking_line_items l on l.booking_id=p_booking_id and l.catalog_item_id=c.id where c.id=any(v_ids);
  else
    select greatest(sum(unit_duration_minutes*quantity),60),coalesce(array_agg(item_slug) filter(where item_kind<>'addon'),'{}'),coalesce(array_agg(item_slug) filter(where item_kind='addon'),'{}') into v_duration,v_services,v_addons from public.booking_line_items where booking_id=p_booking_id;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||v_owner::text||':'||lower(btrim(p_input->>'street_address')),1));
  select id into v_property from public.properties where organization_id=p_organization_id and owner_id=v_owner and lower(btrim(street_address))=lower(btrim(p_input->>'street_address')) and city is not distinct from nullif(p_input->>'city','') and province is not distinct from coalesce(nullif(p_input->>'province',''),'ON') and postal_code is not distinct from nullif(p_input->>'postal_code','') order by created_at,id limit 1;
  if v_property is null then
    insert into public.properties(organization_id,owner_id,street_address,city,province,postal_code) values(p_organization_id,v_owner,btrim(p_input->>'street_address'),nullif(p_input->>'city',''),coalesce(nullif(p_input->>'province',''),'ON'),nullif(p_input->>'postal_code','')) returning id into v_property;
  end if;
  if p_booking_id is null then
  insert into public.bookings(organization_id,owner_id,property_id,status,scheduled_at,scheduled_ends_at,allow_schedule_overlap,services,add_ons,square_footage,unit_number,client_notes,suppress_realtor_notifications)
  values(p_organization_id,v_owner,v_property,'confirmed',v_start,v_start+make_interval(mins=>v_duration),true,v_services,v_addons,v_sqft,nullif(p_input->>'unit_number',''),nullif(p_input->>'client_notes',''),coalesce((p_input->>'suppress_realtor_notifications')::boolean,false)) returning id,lifecycle_version into v_booking,v_version;
  else
    update public.bookings set property_id=v_property,scheduled_at=v_start,scheduled_ends_at=v_start+make_interval(mins=>v_duration),allow_schedule_overlap=true,services=v_services,add_ons=v_addons,square_footage=v_sqft,unit_number=nullif(p_input->>'unit_number',''),client_notes=nullif(p_input->>'client_notes','') where id=p_booking_id returning id,lifecycle_version into v_booking,v_version;
  end if;
  if not v_retained then
    delete from public.booking_line_items where booking_id=v_booking and not (catalog_item_id=any(v_ids));
  insert into public.booking_line_items(booking_id,catalog_item_id,item_name,item_slug,item_kind,quantity,unit_price_cents,unit_duration_minutes)
  select v_booking,id,name,slug,kind::text,1,price_cents+case when sqft_pricing_enabled and included_sqft>0 and overage_increment_sqft>0 and overage_price_cents>0 and v_sqft>included_sqft then ceil((v_sqft-included_sqft)::numeric/overage_increment_sqft)::integer*overage_price_cents else 0 end,duration_minutes from public.catalog_items c where id=any(v_ids) and not exists(select 1 from public.booking_line_items l where l.booking_id=v_booking and l.catalog_item_id=c.id);
  end if;
  if p_input ? 'contact_name' then
    if nullif(btrim(p_input->>'contact_name'),'') is null then raise exception 'Contact name required' using errcode='PB002'; end if;
    update public.profiles set full_name=btrim(p_input->>'contact_name'),phone=nullif(p_input->>'contact_phone',''),brokerage=nullif(p_input->>'brokerage','') where id=v_owner and organization_id=p_organization_id;
  end if;
  if p_booking_id is null then
    insert into public.integration_jobs(organization_id,booking_id,job_type,idempotency_key,payload)
    select p_organization_id,v_booking,j.kind,'booking:'||v_booking||':'||j.kind||':admin-v1',
      jsonb_build_object(
        'schema_version',1,'booking_id',v_booking,'organization_id',p_organization_id,'public_request_id',p_request_id,
        'app_url',coalesce(p_input->>'app_url',''),
        'organization',jsonb_build_object('name',o.name,'from_name',coalesce(nullif(o.email_from_name,''),o.name),
          'reply_to_email',coalesce(nullif(o.reply_to_email,''),nullif(o.admin_notification_email,''),nullif(p_input->>'admin_notification_email','')),
          'admin_notification_email',coalesce(nullif(o.admin_notification_email,''),nullif(p_input->>'admin_notification_email',''))),
        'realtor',jsonb_build_object('id',p.id,'email',p.email,'full_name',coalesce(nullif(p.full_name,''),p.email),'phone',p.phone,'brokerage',p.brokerage,'delivery_cc_emails',coalesce(p.delivery_cc_emails,'{}'::text[])),
        'property',jsonb_build_object('street_address',a.street_address,'city',a.city,'postal_code',a.postal_code,'unit_number',b.unit_number),
        'booking',jsonb_build_object('scheduled_at',b.scheduled_at,'scheduled_ends_at',b.scheduled_ends_at,'square_footage',b.square_footage,'is_vacant',b.is_vacant,'include_basement',b.include_basement,'client_notes',coalesce(b.client_notes,'')),
        'line_items',(select jsonb_agg(jsonb_build_object('catalog_item_id',l.catalog_item_id,'name',l.item_name,'slug',l.item_slug,'kind',l.item_kind,'quantity',l.quantity,'unit_price_cents',l.unit_price_cents,'unit_duration_minutes',l.unit_duration_minutes) order by array_position(v_ids,l.catalog_item_id)) from public.booking_line_items l where l.booking_id=v_booking))
    from public.bookings b join public.properties a on a.id=b.property_id and a.organization_id=b.organization_id
    join public.organizations o on o.id=b.organization_id join public.profiles p on p.id=b.owner_id and p.organization_id=b.organization_id
    cross join (values ('google_calendar.event.create'),('email.booking.confirmation'),('email.admin.new_booking'),('push.admin.new_booking'),('quickbooks.invoice.create')) j(kind)
    where b.id=v_booking and (j.kind<>'quickbooks.invoice.create' or o.invoice_timing='at_booking');
  end if;
  -- Migration-safe hook: finish effect bookkeeping on final snapshots before
  -- capturing CAS. Deferred triggers subsequently see the same payload (no-op).
  if to_regprocedure('public.refresh_booking_effects(uuid,uuid)') is not null then
    execute 'select public.refresh_booking_effects($1,$2)' using p_organization_id,v_booking;
  end if;
  select lifecycle_version into v_version from public.bookings where id=v_booking and organization_id=p_organization_id;
  v_result := jsonb_build_object('booking_id',v_booking,'property_id',v_property,'lifecycle_version',v_version,'replayed',false);
  insert into public.admin_booking_requests values(p_organization_id,p_request_id,p_actor_id,v_fingerprint,v_booking,v_result);
  return v_result;
end $$;
revoke all on function public.save_admin_booking_aggregate(uuid,uuid,uuid,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.save_admin_booking_aggregate(uuid,uuid,uuid,uuid,bigint,jsonb) to service_role;
revoke all on function public.bump_booking_lifecycle_version() from public,anon,authenticated;

-- ============================================================================
-- End supabase/migrations/20260905100200_admin_booking_lifecycle.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260905100300_listing_integrity_admin_search.sql
-- ============================================================================

-- Additive: fail the transaction on historical inconsistency; never repair/delete rows.
create unique index listing_profile_tenant_key on public.profiles(id, organization_id);
create unique index listing_property_owner_tenant_key on public.properties(id, owner_id, organization_id);
create unique index listing_booking_owner_tenant_key on public.bookings(id, property_id, owner_id, organization_id);
alter table public.listing_websites
  add constraint listing_owner_tenant_fk foreign key(owner_id, organization_id)
    references public.profiles(id, organization_id),
  add constraint listing_property_owner_tenant_fk foreign key(property_id, owner_id, organization_id)
    references public.properties(id, owner_id, organization_id) on delete cascade,
  add constraint listing_booking_owner_tenant_fk foreign key(booking_id, property_id, owner_id, organization_id)
    references public.bookings(id, property_id, owner_id, organization_id) on delete set null (booking_id);

-- Policies are invoker-scoped; constraints also fence privileged writers/parent changes.
drop policy "listing_websites: owner or org admin insert" on public.listing_websites;
drop policy "listing_websites: owner or org admin update" on public.listing_websites;
create policy "listing_websites: owner or org admin insert" on public.listing_websites for insert to authenticated
with check (
 ((owner_id=auth.uid() and organization_id=public.current_organization_id()) or public.is_organization_admin(organization_id))
 and exists(select 1 from public.profiles p where p.id=owner_id and p.organization_id=listing_websites.organization_id)
 and exists(select 1 from public.properties p where p.id=property_id and p.owner_id=listing_websites.owner_id and p.organization_id=listing_websites.organization_id)
 and (booking_id is null or exists(select 1 from public.bookings b where b.id=booking_id and b.property_id=listing_websites.property_id and b.owner_id=listing_websites.owner_id and b.organization_id=listing_websites.organization_id))
);
create policy "listing_websites: owner or org admin update" on public.listing_websites for update to authenticated
using ((owner_id=auth.uid() and organization_id=public.current_organization_id()) or public.is_organization_admin(organization_id))
with check (
 ((owner_id=auth.uid() and organization_id=public.current_organization_id()) or public.is_organization_admin(organization_id))
 and exists(select 1 from public.profiles p where p.id=owner_id and p.organization_id=listing_websites.organization_id)
 and exists(select 1 from public.properties p where p.id=property_id and p.owner_id=listing_websites.owner_id and p.organization_id=listing_websites.organization_id)
 and (booking_id is null or exists(select 1 from public.bookings b where b.id=booking_id and b.property_id=listing_websites.property_id and b.owner_id=listing_websites.owner_id and b.organization_id=listing_websites.organization_id))
);

-- ============================================================================
-- End supabase/migrations/20260905100300_listing_integrity_admin_search.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260905100400_admin_search.sql
-- ============================================================================

-- Bounded keyset windows; predicates and full-history aggregates precede the limit.
-- SECURITY DEFINER is restricted to current, non-archived organization admins.
create function public.admin_booking_search(p_organization_id uuid, p_query text default '', p_filter text default 'active', p_after jsonb default null)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if p_organization_id is distinct from public.current_organization_id() or not public.is_organization_admin(p_organization_id)
 or not exists(select 1 from public.profiles caller where caller.id=auth.uid() and caller.organization_id=p_organization_id and caller.archived_at is null) then
 raise exception 'Admin scope required' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(r) order by r.priority,r.scheduled_at asc nulls first,r.created_at desc,r.id),'[]'::jsonb) from (
 select b.id,b.status,b.scheduled_at,b.services,b.created_at,
 k.priority, jsonb_build_object('priority',k.priority,'scheduled_at',b.scheduled_at,'created_at',b.created_at,'id',b.id) as _cursor,
 jsonb_build_object('street_address',p.street_address,'city',p.city) as properties,
 jsonb_build_object('full_name',u.full_name,'email',u.email) as profiles
 from public.bookings b
 join public.properties p on p.id=b.property_id and p.organization_id=b.organization_id and p.owner_id=b.owner_id
 join public.profiles u on u.id=b.owner_id and u.organization_id=b.organization_id
 cross join lateral (select case when p_filter='active' and b.status='requested' and b.scheduled_at is null then 0 else 1 end as priority) k
 where b.organization_id=p_organization_id and (p_after is null or
 (k.priority,coalesce(b.scheduled_at,'-infinity'::timestamptz),-extract(epoch from b.created_at),b.id) >
 ((p_after->>'priority')::int,coalesce((p_after->>'scheduled_at')::timestamptz,'-infinity'::timestamptz),-extract(epoch from (p_after->>'created_at')::timestamptz),(p_after->>'id')::uuid))
 and (p_filter='all' or (p_filter='active' and b.status::text in ('requested','confirmed','shot','editing')) or b.status::text=p_filter)
 and strpos(lower(concat_ws(' ',p.street_address,p.city,u.full_name,u.email,b.status::text,array_to_string(b.services,' '), (select string_agg(case s
 when 'real_estate_photos' then 'Real Estate Photography' when 'iguide_tour' then 'iGuide Virtual Tour'
 when 'floor_plan' then 'Floor Plan Only' when 'drone' then 'Drone / Aerial' when 'walkthrough_video' then 'Walkthrough Video'
 when 'twilight' then 'Twilight exterior' when 'virtual_staging' then 'Virtual staging' when 'rush_24h' then 'Rush — 24h delivery'
 -- Checked exhaustively against labelForService by tenant-search-labels.test.mjs.
 when 'blue_print' then 'The Blue Print' when 'social_media_special' then 'Social Media Special'
 when 'social_media_plus' then 'Social Media PLUS' when 'ultimate' then 'The Ultimate'
 when 'residential_photography' then 'Residential Photography' when 'aerial_photography' then 'Aerial Photography'
 when 'iguide_measurements' then 'iGuide + Measurements' when 'social_media_reel' then 'Social Media Reel'
 when 'video_tour' then 'Video Tour' when 'interior_retakes' then 'Interior Retakes'
 when 'exterior_retakes' then 'Exterior Retakes' when 'on_camera' then 'Put me on camera'
 else s end,' ') from unnest(b.services) s))),lower(coalesce(p_query,'')))>0
 order by k.priority,b.scheduled_at asc nulls first,b.created_at desc,b.id limit 51
 ) r);
end $$;
create function public.admin_realtor_search(p_organization_id uuid, p_query text default '', p_after jsonb default null)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if p_organization_id is distinct from public.current_organization_id() or not public.is_organization_admin(p_organization_id)
 or not exists(select 1 from public.profiles caller where caller.id=auth.uid() and caller.organization_id=p_organization_id and caller.archived_at is null) then
 raise exception 'Admin scope required' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(r.payload order by r.full_name asc nulls last,r.email,r.id),'[]'::jsonb) from (
 select p.id,p.full_name,p.email, (jsonb_build_object(
 '_cursor',jsonb_build_object('full_name',p.full_name,'email',p.email,'id',p.id),
 'id',p.id,'email',p.email,'full_name',p.full_name,'phone',p.phone,'alternate_phones',p.alternate_phones,
 'brokerage',p.brokerage,'profile_photo_url',p.profile_photo_url,'brokerage_logo_url',p.brokerage_logo_url,
 'website_url',p.website_url,'instagram_url',p.instagram_url,'delivery_cc_emails',p.delivery_cc_emails,
 'internal_notes',p.internal_notes,'ai_memory',p.ai_memory,'created_at',p.created_at,
 'bookingCount',stats.total,'activeBookingCount',stats.active,'deliveredBookingCount',stats.delivered,
 'latestBooking',latest.payload)) as payload
 from public.profiles p
 cross join lateral (select count(*) total,count(*) filter(where b.status::text in ('requested','confirmed','shot','editing')) active,
 count(*) filter(where b.status::text='delivered') delivered from public.bookings b
 where b.organization_id=p_organization_id and b.owner_id=p.id) stats
 left join lateral (select jsonb_build_object('id',b.id,'status',b.status,'scheduled_at',b.scheduled_at,
 'address',concat_ws(', ',prop.street_address,prop.city)) payload
 from public.bookings b left join public.properties prop on prop.id=b.property_id and prop.organization_id=b.organization_id and prop.owner_id=b.owner_id
 where b.organization_id=p_organization_id and b.owner_id=p.id
 order by coalesce(b.scheduled_at,b.created_at) desc,b.id desc limit 1) latest on true
 where p.organization_id=p_organization_id and p.role='realtor' and p.archived_at is null
 and (p_after is null or
 (p.full_name is null,coalesce(p.full_name,''),p.email,p.id) >
 (p_after->>'full_name' is null,coalesce(p_after->>'full_name',''),p_after->>'email',(p_after->>'id')::uuid))
 and strpos(lower(concat_ws(' ',p.full_name,p.email,p.phone,array_to_string(p.alternate_phones,' '),p.brokerage)),lower(coalesce(p_query,'')))>0
 order by p.full_name asc nulls last,p.email,p.id limit 51
 ) r);
end $$;
revoke all on function public.admin_booking_search(uuid,text,text,jsonb) from public,anon,service_role;
revoke all on function public.admin_realtor_search(uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.admin_booking_search(uuid,text,text,jsonb) to authenticated;
grant execute on function public.admin_realtor_search(uuid,text,jsonb) to authenticated;
create index admin_booking_owner_history_idx on public.bookings(organization_id,owner_id);

-- ============================================================================
-- End supabase/migrations/20260905100400_admin_search.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260905100500_booking_effect_generations.sql
-- ============================================================================

-- Append-only booking effect generations. Provider requests are never rewritten.
-- Migration-first compatible with the existing claim-by-booking/type API.
alter table public.bookings
  add column effect_version bigint not null default 1 check(effect_version > 0),
  add column schedule_version bigint not null default 1 check(schedule_version > 0);
alter table public.integration_jobs
  add column effect_version bigint not null default 1 check(effect_version > 0);
alter table public.integration_jobs drop constraint integration_jobs_organization_id_booking_id_job_type_key;
create unique index integration_jobs_effect_generation_key
  on public.integration_jobs(organization_id,booking_id,job_type,effect_version);
-- Only one unresolved dispatch candidate per type; retain all terminal history.
create unique index integration_jobs_active_effect_key
  on public.integration_jobs(organization_id,booking_id,job_type)
  where status in ('pending','retryable','processing');

create function public.guard_integration_effect_generation() returns trigger language plpgsql set search_path='' as $$
begin
  if new.effect_version is distinct from old.effect_version then
    raise exception 'Integration effect generation is immutable' using errcode='23514';
  end if;
  return new;
end $$;
create trigger integration_effect_generation_immutable before update on public.integration_jobs
for each row execute function public.guard_integration_effect_generation();
revoke all on function public.guard_integration_effect_generation() from public,anon,authenticated;

create function public.version_booking_schedule() returns trigger
language plpgsql set search_path='' as $$
begin
  if (new.scheduled_at,new.scheduled_ends_at) is distinct from (old.scheduled_at,old.scheduled_ends_at) then
    new.schedule_version := old.schedule_version+1;
    new.reminder_sent_at := null;
  else
    new.schedule_version := old.schedule_version;
  end if;
  return new;
end;
$$;
create trigger booking_schedule_generation before update on public.bookings
for each row execute function public.version_booking_schedule();

create function public.refresh_booking_effects(p_organization_id uuid,p_booking_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  b public.bookings%rowtype;
  seed jsonb;
  current_payload jsonb;
  generation bigint;
  job public.integration_jobs%rowtype;
begin
  select * into b from public.bookings where organization_id=p_organization_id and id=p_booking_id for update;
  if not found then return; end if;
  select payload into seed from public.integration_jobs
  where organization_id=b.organization_id and booking_id=b.id
  order by effect_version desc,created_at desc,id limit 1;
  -- Existing non-outbox admin bookings do not acquire new creation effects.
  if seed is null then return; end if;
  select seed || jsonb_build_object(
    'realtor',jsonb_build_object('id',r.id,'email',r.email,'full_name',coalesce(nullif(r.full_name,''),r.email),
      'phone',r.phone,'brokerage',r.brokerage,'delivery_cc_emails',coalesce(r.delivery_cc_emails,'{}'::text[])),
    'booking',jsonb_build_object('scheduled_at',b.scheduled_at,'scheduled_ends_at',b.scheduled_ends_at,
      'square_footage',b.square_footage,'is_vacant',b.is_vacant,'include_basement',b.include_basement,
      'client_notes',coalesce(b.client_notes,'')),
    'property',jsonb_build_object('street_address',p.street_address,'city',p.city,'postal_code',p.postal_code,'unit_number',b.unit_number),
    'line_items',coalesce((select jsonb_agg(jsonb_build_object(
      'catalog_item_id',l.catalog_item_id,'name',l.item_name,'slug',l.item_slug,'kind',l.item_kind,
      'quantity',l.quantity,'unit_price_cents',l.unit_price_cents,'unit_duration_minutes',l.unit_duration_minutes)
      order by case when l.item_kind='addon' then 1 else 0 end,
      case when l.item_kind='addon' then array_position(b.add_ons,l.item_slug) else array_position(b.services,l.item_slug) end,l.id)
      from public.booking_line_items l where l.booking_id=b.id),'[]'::jsonb))
    into current_payload from public.properties p
    join public.profiles r on r.id=b.owner_id and r.organization_id=b.organization_id
    where p.id=b.property_id and p.organization_id=b.organization_id;
  if current_payload is null then raise exception 'Booking effect property scope mismatch' using errcode='23514'; end if;
  generation := b.effect_version;
  if exists(select 1 from public.integration_jobs where organization_id=b.organization_id and booking_id=b.id
    and job_type in ('email.booking.confirmation','email.admin.new_booking','quickbooks.invoice.create')
    and status in ('pending','retryable') and attempts=0 and payload is distinct from current_payload) then
    generation := b.effect_version+1;
    update public.bookings set effect_version=generation where id=b.id and organization_id=b.organization_id;
  end if;
  -- Never replace attempted requests with a new key: the provider may have
  -- accepted them. Keep active leases, terminalize obsolete attempts on recovery.
  update public.integration_jobs set status='dead_letter',completed_at=now(),
    last_error_code='booking_effect_superseded_ambiguous',
    last_error_message='Booking changed after provider attempt; reconcile before any replacement',
    last_error_at=now(),lease_token=null,locked_by=null,locked_at=null,lease_expires_at=null
  where organization_id=b.organization_id and booking_id=b.id
    and job_type in ('email.booking.confirmation','email.admin.new_booking','quickbooks.invoice.create')
    and payload is distinct from current_payload and attempts>0
    and (status in ('pending','retryable') or (status='processing' and lease_expires_at<=now()));
  for job in select * from public.integration_jobs where organization_id=b.organization_id and booking_id=b.id
    and job_type in ('email.booking.confirmation','email.admin.new_booking','quickbooks.invoice.create')
    and status in ('pending','retryable') and attempts=0 and payload is distinct from current_payload for update
  loop
    update public.integration_jobs set status='cancelled',completed_at=now(),last_error_code='booking_effect_superseded',
      last_error_message='Unclaimed effect superseded by a newer booking generation',last_error_at=now(),updated_at=now()
      where id=job.id;
    if b.status <> 'cancelled' then
      insert into public.integration_jobs(organization_id,booking_id,job_type,idempotency_key,payload,effect_version)
      values(b.organization_id,b.id,job.job_type,'booking:'||b.id||':'||job.job_type||':generation:'||generation,current_payload,generation);
    end if;
  end loop;
end;
$$;

create function public.refresh_booking_effects_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
declare b record;
begin
  if tg_table_name='bookings' then
    perform public.refresh_booking_effects(new.organization_id,new.id);
  elsif tg_table_name='properties' then
    for b in select id,organization_id from public.bookings where property_id=new.id and organization_id=new.organization_id order by id loop
      perform public.refresh_booking_effects(b.organization_id,b.id);
    end loop;
  else
    for b in select id,organization_id from public.bookings where id=case when tg_op='DELETE' then old.booking_id else new.booking_id end loop
      perform public.refresh_booking_effects(b.organization_id,b.id);
    end loop;
  end if;
  return null;
end;
$$;
-- Deferred triggers observe the FINAL aggregate (including replacement lines),
-- not the intermediate state inside the admin aggregate transaction.
create constraint trigger booking_effect_refresh after update of scheduled_at,scheduled_ends_at,property_id,services,add_ons,client_notes,unit_number,square_footage,is_vacant,include_basement
on public.bookings deferrable initially deferred for each row execute function public.refresh_booking_effects_trigger();
create constraint trigger booking_lines_effect_refresh after insert or update or delete
on public.booking_line_items deferrable initially deferred for each row execute function public.refresh_booking_effects_trigger();
create constraint trigger property_booking_effect_refresh after update of street_address,city,postal_code
on public.properties deferrable initially deferred for each row execute function public.refresh_booking_effects_trigger();

revoke all on function public.version_booking_schedule(),public.refresh_booking_effects(uuid,uuid),public.refresh_booking_effects_trigger() from public,anon,authenticated;
grant execute on function public.refresh_booking_effects(uuid,uuid) to service_role;

alter function public.claim_integration_job(uuid,uuid,text,text,uuid) rename to claim_integration_job_before_generations;
revoke all on function public.claim_integration_job_before_generations(uuid,uuid,text,text,uuid) from public,anon,authenticated,service_role;
create function public.claim_integration_job(p_organization_id uuid,p_booking_id uuid,p_job_type text,p_worker_id text,p_lease_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  -- Same parent lock as aggregate edits. Refresh before leasing, including
  -- jobs whose earlier in-flight attempt has since settled or expired.
  perform public.refresh_booking_effects(p_organization_id,p_booking_id);
  return public.claim_integration_job_before_generations(p_organization_id,p_booking_id,p_job_type,p_worker_id,p_lease_token);
end $$;
revoke all on function public.claim_integration_job(uuid,uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.claim_integration_job(uuid,uuid,text,text,uuid) to service_role;

-- ============================================================================
-- End supabase/migrations/20260905100500_booking_effect_generations.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260905100600_quickbooks_invoice_intents.sql
-- ============================================================================

-- LIFE-07: private, one-intent-per-booking invoice control plane.
-- No blind replay of rejected/unknown work; requestid is correlation, not an
-- assumed infinite retention guarantee. Expired attempts require adoption.
create table public.quickbooks_invoice_intents (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 booking_id uuid not null,
 realm_id text,
 environment text check (environment in ('sandbox','production')),
 state text not null check (state in ('pending','processing','rejected','unknown','confirmed')),
 snapshot jsonb,
 invoice_body jsonb,
 lease_token uuid,
 lease_expires_at timestamptz,
 invoice_id text,
 error_code text,
 adopted_by uuid,
 adoption_note text,
 adopted_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (organization_id,booking_id),
 foreign key (organization_id,booking_id) references public.bookings(organization_id,id),
 unique (environment,realm_id,invoice_id),
 check (state <> 'processing' or (lease_token is not null and lease_expires_at is not null and snapshot is not null and realm_id is not null and environment is not null)),
 check (state <> 'confirmed' or (invoice_id is not null and realm_id is not null and environment is not null)),
 check (adopted_at is null or (adopted_by is not null and adoption_note is not null))
);
alter table public.quickbooks_invoice_intents enable row level security;
revoke all on public.quickbooks_invoice_intents from public, anon, authenticated, service_role;
grant select on public.quickbooks_invoice_intents to service_role;

-- Legacy creating is ambiguous, never a fresh permission to POST. Preserve it
-- for operator investigation; no fabricated lease or retrospective correlation.
insert into public.quickbooks_invoice_intents(organization_id,booking_id,realm_id,environment,state,error_code)
select b.organization_id,b.id,c.realm_id,c.environment,'unknown','legacy_creating'
from public.bookings b left join public.quickbooks_connection c on c.organization_id=b.organization_id
where b.quickbooks_invoice_status='creating' and b.quickbooks_invoice_id is null;

-- Rolling deployments still have legacy writers. Capture their committed start
-- permanently: their later creating -> NULL clear must not permit a fresh POST.
-- Every creating acquisition must capture an absent/pending intent. Reject all
-- non-replayable conflicts, including new unknown outcomes during rollback.
-- New begin uses this same gate before promoting its captured intent, under
-- the booking lock; no caller-controlled bypass or processing-lease exception.
create function public.capture_legacy_quickbooks_invoice()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.quickbooks_invoice_status='creating' and new.quickbooks_invoice_id is null then
  insert into public.quickbooks_invoice_intents(organization_id,booking_id,realm_id,environment,state,error_code)
  select new.organization_id,new.id,c.realm_id,c.environment,'unknown','legacy_creating'
  from (select 1) seed left join public.quickbooks_connection c on c.organization_id=new.organization_id
  on conflict(organization_id,booking_id) do update
   set state='unknown',error_code='legacy_creating',realm_id=excluded.realm_id,environment=excluded.environment,updated_at=now()
   where quickbooks_invoice_intents.state='pending';
  if not found then raise exception 'invoice mutation requires reconciliation'; end if;
 end if;
 return new;
end $$;
revoke all on function public.capture_legacy_quickbooks_invoice() from public,anon,authenticated,service_role;
create trigger capture_legacy_quickbooks_invoice
 after insert or update of quickbooks_invoice_status on public.bookings
 for each row execute function public.capture_legacy_quickbooks_invoice();

create function public.begin_quickbooks_invoice(p_organization_id uuid,p_booking_id uuid,p_realm_id text,p_environment text,p_snapshot jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare b public.bookings%rowtype; i public.quickbooks_invoice_intents%rowtype;
begin
 select * into b from public.bookings where id=p_booking_id and organization_id=p_organization_id for update;
 if not found then raise exception 'invoice booking unavailable'; end if;
 if b.quickbooks_invoice_id is not null then
  return jsonb_build_object('state','confirmed','invoice_id',b.quickbooks_invoice_id,'invoice_url',b.quickbooks_invoice_url);
 end if;
 select * into i from public.quickbooks_invoice_intents where organization_id=p_organization_id and booking_id=p_booking_id for update;
 if found and i.state<>'pending' then
  if i.state='processing' and i.lease_expires_at <= clock_timestamp() then
   update public.quickbooks_invoice_intents set state='unknown',error_code='lease_expired',lease_token=null,lease_expires_at=null,updated_at=now() where id=i.id returning * into i;
   update public.bookings set quickbooks_invoice_status='reconciliation_required' where id=b.id and organization_id=p_organization_id;
  end if;
  return jsonb_build_object('id',i.id,'state',i.state,'invoice_id',i.invoice_id);
 end if;
 if b.quickbooks_invoice_status='creating' then raise exception 'legacy invoice requires reconciliation'; end if;
 if b.status='cancelled' then raise exception 'cancelled booking'; end if;
 if not exists(select 1 from public.quickbooks_connection where organization_id=p_organization_id and realm_id=p_realm_id and environment=p_environment) then raise exception 'invoice connection changed'; end if;
 if coalesce(jsonb_typeof(p_snapshot)='object' and p_snapshot ?& array['realtor','property','lineItems','defaultItemId'] and jsonb_typeof(p_snapshot->'lineItems')='array',false) is not true then raise exception 'invoice snapshot invalid'; end if;
 if jsonb_array_length(p_snapshot->'lineItems') not between 1 and 100 then raise exception 'invoice lines missing'; end if;
 if coalesce(jsonb_typeof(p_snapshot->'realtor')='object' and jsonb_typeof(p_snapshot->'realtor'->'email')='string' and (p_snapshot->'realtor'->>'email') ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' and jsonb_typeof(p_snapshot->'property')='object' and jsonb_typeof(p_snapshot->'property'->'street_address')='string' and length(btrim(p_snapshot->'property'->>'street_address')) between 1 and 1000 and jsonb_typeof(p_snapshot->'defaultItemId')='string' and (p_snapshot->>'defaultItemId') ~ '^[0-9]{1,64}$',false) is not true then raise exception 'invoice snapshot invalid'; end if;
 if exists(select 1 from jsonb_array_elements(p_snapshot->'lineItems') l where coalesce(jsonb_typeof(l)='object' and jsonb_typeof(l->'description')='string' and length(btrim(l->>'description')) between 1 and 1000 and jsonb_typeof(l->'amountCents')='number' and (l->>'amountCents') ~ '^[0-9]{1,10}$',false) is not true) then raise exception 'invoice line invalid'; end if;
 if exists(select 1 from jsonb_array_elements(p_snapshot->'lineItems') l where (l->>'amountCents')::numeric not between 1 and 2147483647) then raise exception 'invoice amount invalid'; end if;
 if p_realm_id is null or p_realm_id !~ '^[0-9]{1,64}$' then raise exception 'invoice realm invalid'; end if;
 -- Eligibility was checked under the booking lock above. Acquire through the
 -- permanent legacy gate first, then promote only the capture made by this
 -- statement. Both writes commit atomically; old writers never gain a lease.
 update public.bookings set quickbooks_invoice_status='creating' where id=b.id and organization_id=p_organization_id;
 update public.quickbooks_invoice_intents
 set realm_id=p_realm_id,environment=p_environment,state='processing',snapshot=p_snapshot,
     lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '2 minutes',error_code=null,updated_at=now()
 where organization_id=p_organization_id and booking_id=p_booking_id and state='unknown' and error_code='legacy_creating'
 returning * into i;
 if not found then raise exception 'invoice acquisition capture missing'; end if;
 return to_jsonb(i);
end $$;
revoke all on function public.begin_quickbooks_invoice(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.begin_quickbooks_invoice(uuid,uuid,text,text,jsonb) to service_role;

-- Receipt and booking link commit together; no caller can clear an ambiguous
-- attempt to authorize a second POST. Consistent booking -> intent lock order.
create function public.finish_quickbooks_invoice(p_organization_id uuid,p_intent_id uuid,p_lease_token uuid,p_state text,p_invoice_id text default null,p_number text default null,p_total integer default null,p_balance integer default null)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare i public.quickbooks_invoice_intents%rowtype; b public.bookings%rowtype; u text;
begin
 select * into i from public.quickbooks_invoice_intents where id=p_intent_id and organization_id=p_organization_id;
 if not found then return false; end if;
 select * into b from public.bookings where id=i.booking_id and organization_id=p_organization_id for update;
 select * into i from public.quickbooks_invoice_intents where id=p_intent_id and organization_id=p_organization_id for update;
 if i.state <> 'processing' or p_lease_token is null or i.lease_token is distinct from p_lease_token or i.lease_expires_at <= clock_timestamp() then return false; end if;
 if p_state is null or p_state not in ('confirmed','rejected','unknown') then raise exception 'invalid invoice outcome'; end if;
 if p_state='confirmed' then
  if i.invoice_body is null then raise exception 'invoice request evidence missing'; end if;
  if exists(select 1 from public.bookings other join public.quickbooks_connection conn on conn.organization_id=other.organization_id where other.id<>b.id and other.quickbooks_invoice_id=p_invoice_id and conn.realm_id=i.realm_id and conn.environment=i.environment) then raise exception 'invoice already linked'; end if;
  if p_invoice_id is null or p_invoice_id !~ '^[0-9]{1,64}$' or p_total is null or p_balance is null or p_total<0 or p_balance<0 or p_balance>p_total or length(p_number)>128 then raise exception 'invalid invoice receipt'; end if;
  if b.quickbooks_invoice_id is not null and b.quickbooks_invoice_id<>p_invoice_id then raise exception 'invoice already linked'; end if;
  u := 'https://' || case when i.environment='production' then 'app.qbo.intuit.com' else 'app.sandbox.qbo.intuit.com' end || '/app/invoice?txnId=' || p_invoice_id || '&realmId=' || i.realm_id;
  update public.bookings set quickbooks_invoice_id=p_invoice_id,quickbooks_invoice_number=p_number,quickbooks_invoice_url=u,quickbooks_invoice_total_cents=p_total,quickbooks_invoice_status=case when p_balance>0 then 'open' else 'paid' end,quickbooks_invoice_synced_at=now() where id=b.id and organization_id=p_organization_id;
 else
  update public.bookings set quickbooks_invoice_status='reconciliation_required' where id=b.id and organization_id=p_organization_id;
 end if;
 update public.quickbooks_invoice_intents set state=p_state,invoice_id=case when p_state='confirmed' then p_invoice_id else null end,error_code=case when p_state='confirmed' then null else p_state end,lease_token=null,lease_expires_at=null,updated_at=now() where id=i.id;
 return true;
end $$;
revoke all on function public.finish_quickbooks_invoice(uuid,uuid,uuid,text,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.finish_quickbooks_invoice(uuid,uuid,uuid,text,text,text,integer,integer) to service_role;

create function public.stage_quickbooks_invoice(p_organization_id uuid,p_intent_id uuid,p_lease_token uuid,p_body jsonb)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if coalesce(jsonb_typeof(p_body)='object' and p_body->>'PrivateNote'='pixel-invoice-intent:'||p_intent_id::text and jsonb_typeof(p_body->'Line')='array' and jsonb_typeof(p_body->'CustomerRef'->'value')='string',false) is not true then raise exception 'invalid invoice body'; end if;
 update public.quickbooks_invoice_intents set invoice_body=p_body,updated_at=now() where id=p_intent_id and organization_id=p_organization_id and state='processing' and lease_token=p_lease_token and lease_expires_at>clock_timestamp() and invoice_body is null;
 return found;
end $$;
revoke all on function public.stage_quickbooks_invoice(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.stage_quickbooks_invoice(uuid,uuid,uuid,jsonb) to service_role;

-- Only server-side provider verification may call this service-only RPC.
create function public.request_quickbooks_invoice(p_organization_id uuid,p_booking_id uuid)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare b public.bookings%rowtype;
begin
 select * into b from public.bookings where organization_id=p_organization_id and id=p_booking_id for update;
 if not found or b.status='cancelled' then return false; end if;
 if b.quickbooks_invoice_id is not null then return true; end if;
 insert into public.quickbooks_invoice_intents(organization_id,booking_id,state,error_code) values(p_organization_id,p_booking_id,'pending','billing_requested') on conflict(organization_id,booking_id) do nothing;
 update public.bookings set quickbooks_invoice_status='billing_pending' where organization_id=p_organization_id and id=p_booking_id and quickbooks_invoice_status is null;
 return true;
end $$;
revoke all on function public.request_quickbooks_invoice(uuid,uuid) from public,anon,authenticated;
grant execute on function public.request_quickbooks_invoice(uuid,uuid) to service_role;

-- Only server-side provider verification may call this service-only RPC.
-- Never authorize another POST; adopt an exact GET-verified invoice instead.
create function public.adopt_quickbooks_invoice(p_organization_id uuid,p_booking_id uuid,p_actor uuid,p_note text,p_realm_id text,p_environment text,p_body jsonb,p_invoice_id text,p_number text,p_total integer,p_balance integer)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare i public.quickbooks_invoice_intents%rowtype; token uuid;
begin
 if p_note is null or length(btrim(p_note)) not between 10 and 500 or not exists(select 1 from public.organization_members m join public.profiles p on p.id=m.profile_id where m.organization_id=p_organization_id and m.profile_id=p_actor and m.role in ('owner','admin') and p.archived_at is null) then raise exception 'invoice adoption unauthorized'; end if;
 perform 1 from public.bookings where organization_id=p_organization_id and id=p_booking_id for update;
 select * into i from public.quickbooks_invoice_intents where organization_id=p_organization_id and booking_id=p_booking_id for update;
 if not found or i.invoice_body is null or i.invoice_body is distinct from p_body or i.realm_id is distinct from p_realm_id or i.environment is distinct from p_environment then return false; end if;
 if not exists(select 1 from public.quickbooks_connection where organization_id=p_organization_id and realm_id=i.realm_id and environment=i.environment) then return false; end if;
 if i.state='confirmed' then return i.invoice_id=p_invoice_id; end if;
 if i.state='processing' and i.lease_expires_at>clock_timestamp() then return false; end if;
 if i.state not in ('unknown','rejected','processing') then return false; end if;
 token:=gen_random_uuid();
 update public.quickbooks_invoice_intents set state='processing',lease_token=token,lease_expires_at=clock_timestamp()+interval '30 seconds' where id=i.id;
 if not public.finish_quickbooks_invoice(p_organization_id,i.id,token,'confirmed',p_invoice_id,p_number,p_total,p_balance) then raise exception 'invoice adoption failed'; end if;
 update public.quickbooks_invoice_intents set adopted_by=p_actor,adoption_note=btrim(p_note),adopted_at=now() where id=i.id;
 return true;
end $$;
revoke all on function public.adopt_quickbooks_invoice(uuid,uuid,uuid,text,text,text,jsonb,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.adopt_quickbooks_invoice(uuid,uuid,uuid,text,text,text,jsonb,text,text,integer,integer) to service_role;

-- ============================================================================
-- End supabase/migrations/20260905100600_quickbooks_invoice_intents.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260905100700_booking_reminder_recovery.sql
-- ============================================================================

-- Private schedule-scoped reminders. No capability URLs or credentials stored.
create table public.booking_reminder_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  booking_id uuid not null,
  schedule_version bigint not null check(schedule_version>0),
  payload jsonb not null check(jsonb_typeof(payload)='object'),
  status text not null default 'pending' check(status in ('pending','processing','retryable','completed','skipped','cancelled','dead_letter')),
  attempts integer not null default 0 check(attempts between 0 and 8),
  first_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  request_hash text check(request_hash ~ '^[a-f0-9]{64}$'),
  provider_id text,
  completed_at timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  foreign key(organization_id,booking_id) references public.bookings(organization_id,id),
  unique(organization_id,booking_id,schedule_version),
  check((status='processing')=(lease_token is not null and lease_expires_at is not null)),
  check(status<>'completed' or (completed_at is not null and nullif(provider_id,'') is not null))
);
alter table public.booking_reminder_jobs enable row level security;
revoke all on public.booking_reminder_jobs from public,anon,authenticated,service_role;
grant select on public.booking_reminder_jobs to service_role;
create index booking_reminder_jobs_due on public.booking_reminder_jobs(next_attempt_at) where status in ('pending','retryable','processing');

create function public.list_due_booking_reminders(p_limit integer default 20)
returns table(organization_id uuid,booking_id uuid,schedule_version bigint)
language sql security definer set search_path='' as $$
  select x.organization_id,x.booking_id,x.schedule_version from (
    select j.organization_id,j.booking_id,j.schedule_version,j.next_attempt_at due
    from public.booking_reminder_jobs j
    where (j.status in ('pending','retryable') and j.next_attempt_at<=now()) or (j.status='processing' and j.lease_expires_at<=now())
    union all
    select b.organization_id,b.id,b.schedule_version,b.scheduled_at-interval '24 hours'
    from public.bookings b where b.status in ('requested','confirmed')
      and b.scheduled_at>now() and b.scheduled_at<=now()+interval '24 hours'
      and b.reminder_sent_at is null
      and not exists(select 1 from public.booking_reminder_jobs j where j.organization_id=b.organization_id and j.booking_id=b.id and j.schedule_version=b.schedule_version)
  ) x order by due,organization_id,booking_id limit greatest(1,least(coalesce(p_limit,20),50));
$$;

create function public.claim_booking_reminder(p_organization_id uuid,p_booking_id uuid,p_schedule_version bigint,p_lease_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.bookings%rowtype; j public.booking_reminder_jobs%rowtype; snapshot jsonb;
begin
  if p_lease_token is null then raise exception 'Lease token required'; end if;
  select * into b from public.bookings where organization_id=p_organization_id and id=p_booking_id for update;
  if not found then return null; end if;
  select * into j from public.booking_reminder_jobs where organization_id=p_organization_id and booking_id=p_booking_id and schedule_version=p_schedule_version for update;
  if j.status='processing' and j.lease_expires_at>now() then return null; end if;
  if j.status in ('completed','skipped','cancelled','dead_letter') then return null; end if;
  if b.schedule_version<>p_schedule_version or b.status not in ('requested','confirmed') or b.scheduled_at is null or b.scheduled_at<=now() then
    update public.booking_reminder_jobs set status=case when attempts>0 then 'dead_letter' else 'cancelled' end,
      completed_at=now(),error_code='reminder_schedule_obsolete',lease_token=null,lease_expires_at=null where id=j.id;
    return null;
  end if;
  if b.scheduled_at>now()+interval '24 hours' then return null; end if;
  if j.id is null and b.reminder_sent_at is not null then return null; end if;
  select jsonb_build_object('scheduled_at',b.scheduled_at,'street_address',p.street_address,'city',p.city,
    'email',r.email,'contact_name',coalesce(r.full_name,r.email),'company_name',o.name,
    'from_name',coalesce(o.email_from_name,o.name),'reply_to',o.reply_to_email,
    'suppress_realtor_notifications',b.suppress_realtor_notifications)
  into snapshot from public.properties p join public.profiles r on r.id=b.owner_id and r.organization_id=b.organization_id and r.archived_at is null
    join public.organizations o on o.id=b.organization_id
  where p.id=b.property_id and p.organization_id=b.organization_id;
  if snapshot is null then
    update public.booking_reminder_jobs set status='dead_letter',completed_at=now(),error_code='reminder_snapshot_unavailable',lease_token=null,lease_expires_at=null where id=j.id;
    return null;
  end if;
  if j.id is null then
    insert into public.booking_reminder_jobs(organization_id,booking_id,schedule_version,payload)
    values(p_organization_id,p_booking_id,p_schedule_version,snapshot) returning * into j;
  end if;
  if j.payload is distinct from snapshot or j.attempts>=8 or j.first_attempt_at<=now()-interval '23 hours' then
    update public.booking_reminder_jobs set status='dead_letter',completed_at=now(),error_code='reminder_reconciliation_required',lease_token=null,lease_expires_at=null where id=j.id;
    return null;
  end if;
  if j.next_attempt_at>now() then return null; end if;
  update public.booking_reminder_jobs set status='processing',attempts=attempts+1,first_attempt_at=coalesce(first_attempt_at,now()),
    lease_token=p_lease_token,lease_expires_at=now()+interval '2 minutes' where id=j.id returning * into j;
  return to_jsonb(j)||jsonb_build_object('idempotency_key','reminder:'||j.id);
end $$;

-- Bind rendered provider bytes (including transient signed link) without storing
-- the capability. Template/secret/origin drift on retry is manual, never re-keyed.
create function public.authorize_booking_reminder(p_organization_id uuid,p_job_id uuid,p_lease_token uuid,p_request_hash text)
returns boolean language plpgsql security definer set search_path='' as $$
declare j public.booking_reminder_jobs%rowtype; b public.bookings%rowtype;
begin
  if p_request_hash is null or p_request_hash !~ '^[a-f0-9]{64}$' then return false; end if;
  select b0.* into b from public.bookings b0 join public.booking_reminder_jobs j0 on j0.booking_id=b0.id and j0.organization_id=b0.organization_id
    where j0.id=p_job_id and j0.organization_id=p_organization_id for update of b0;
  select * into j from public.booking_reminder_jobs where id=p_job_id and organization_id=p_organization_id for update;
  if not found or j.status<>'processing' or j.lease_token is distinct from p_lease_token or j.lease_expires_at<=now() then return false; end if;
  if b.schedule_version<>j.schedule_version or b.status not in ('requested','confirmed') or b.scheduled_at<=now()
    or (j.request_hash is not null and j.request_hash<>p_request_hash) then
    update public.booking_reminder_jobs set status='dead_letter',completed_at=now(),error_code='reminder_request_changed',lease_token=null,lease_expires_at=null where id=j.id;
    return false;
  end if;
  update public.booking_reminder_jobs set request_hash=p_request_hash where id=j.id;
  return true;
end $$;

create function public.finish_booking_reminder(p_organization_id uuid,p_job_id uuid,p_lease_token uuid,p_outcome text,p_provider_id text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare j public.booking_reminder_jobs%rowtype;
begin
  if p_outcome is null or p_outcome not in ('completed','retryable','skipped','dead_letter') then return false; end if;
  -- Parent-first lock ordering matches claim, authorization and schedule edits.
  perform 1 from public.bookings b join public.booking_reminder_jobs r on r.booking_id=b.id and r.organization_id=b.organization_id
    where r.id=p_job_id and r.organization_id=p_organization_id for update of b;
  select * into j from public.booking_reminder_jobs where id=p_job_id and organization_id=p_organization_id for update;
  if not found or j.status<>'processing' or j.lease_token is distinct from p_lease_token or j.lease_expires_at<=now() then return false; end if;
  if p_outcome='completed' and nullif(p_provider_id,'') is null then return false; end if;
  if p_outcome='retryable' and (j.attempts>=8 or j.first_attempt_at<=now()-interval '23 hours') then p_outcome:='dead_letter'; end if;
  update public.booking_reminder_jobs set status=p_outcome,provider_id=p_provider_id,lease_token=null,lease_expires_at=null,
    next_attempt_at=now()+interval '5 minutes',completed_at=case when p_outcome='retryable' then null else now() end,
    error_code=case when p_outcome in ('retryable','dead_letter') then 'reminder_send_unconfirmed' else null end where id=j.id;
  if p_outcome='completed' then
    update public.bookings set reminder_sent_at=now() where organization_id=p_organization_id and id=j.booking_id and schedule_version=j.schedule_version;
  end if;
  return true;
end $$;
revoke all on function public.list_due_booking_reminders(integer),public.claim_booking_reminder(uuid,uuid,bigint,uuid),public.authorize_booking_reminder(uuid,uuid,uuid,text),public.finish_booking_reminder(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.list_due_booking_reminders(integer),public.claim_booking_reminder(uuid,uuid,bigint,uuid),public.authorize_booking_reminder(uuid,uuid,uuid,text),public.finish_booking_reminder(uuid,uuid,uuid,text,text) to service_role;

-- ============================================================================
-- End supabase/migrations/20260905100700_booking_reminder_recovery.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260905100800_media_rolling_receipt_guard.sql
-- ============================================================================

-- Additive rolling-deployment fence. Old writers do not supply the per-write
-- expected claim, so neither their reclaim UPDATE nor stale ON CONFLICT UPDATE
-- may erase new receipt evidence. Keep this migration installed on app rollback.
alter table public.autoenhance_iguide_uploads
  add column media_claim_token text,
  add column media_expected_claim text;

-- Adopt receipts already emitted by the new application before this migration.
update public.autoenhance_iguide_uploads
set media_claim_token = warning
where warning like 'media:claim:%' or warning ~ '^media:retryable:[123]$';

create function public.guard_media_receipt_transition()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_op = 'INSERT' then
    new.media_claim_token := case
      when new.warning like 'media:claim:%' or new.warning ~ '^media:retryable:[123]$'
      then new.warning else null end;
  elsif old.media_claim_token is not null then
    if new.media_expected_claim is distinct from old.media_claim_token
      or new.media_claim_token is distinct from old.media_claim_token
      or row(new.id, new.organization_id, new.batch_id, new.booking_id,
             new.iguide_portal_id, new.autoenhance_image_id)
         is distinct from row(old.id, old.organization_id, old.batch_id, old.booking_id,
                              old.iguide_portal_id, old.autoenhance_image_id)
      or old.status = 'uploaded'
      or (old.iguide_asset_name is not null and new.iguide_asset_name is distinct from old.iguide_asset_name)
      or (old.iguide_job_id is not null and new.iguide_job_id is distinct from old.iguide_job_id)
    then
      raise exception 'media receipt transition fenced' using errcode = '23514';
    end if;
    if old.status = 'failed' then
      if not coalesce(old.warning ~ '^media:retryable:[12]$', false)
        or new.status <> 'pending'
        or not coalesce(new.warning like 'media:claim:%', false)
        or old.updated_at > now() - interval '15 minutes'
        or old.iguide_asset_name is not null or old.iguide_job_id is not null
      then
        raise exception 'media receipt transition fenced' using errcode = '23514';
      end if;
      new.media_claim_token := new.warning;
    elsif new.status = 'pending' and new.warning is distinct from old.warning then
      raise exception 'media receipt transition fenced' using errcode = '23514';
    elsif new.status = 'failed' and new.warning ~ '^media:retryable:[123]$' then
      if old.iguide_asset_name is not null or old.iguide_job_id is not null then
        raise exception 'media receipt transition fenced' using errcode = '23514';
      end if;
      new.media_claim_token := new.warning;
    end if;
  else
    -- Legacy-only rows remain compatible. Once adopted, protection is sticky.
    new.media_claim_token := case
      when new.warning like 'media:claim:%' or new.warning ~ '^media:retryable:[123]$'
      then new.warning else null end;
  end if;
  -- A stored authorization must never let a later old writer inherit authority.
  new.media_expected_claim := null;
  return new;
end;
$$;
revoke all on function public.guard_media_receipt_transition() from public;
create trigger autoenhance_iguide_uploads_guard_transition
before insert or update on public.autoenhance_iguide_uploads
for each row execute function public.guard_media_receipt_transition();

-- ============================================================================
-- End supabase/migrations/20260905100800_media_rolling_receipt_guard.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260906110000_public_booking_inbox_proof.sql
-- ============================================================================

-- Public self-registration only. No passwords, contact notes or draft plaintext.
-- Install before the application. Missing RPCs intentionally block new bookings.
create table public.public_booking_inbox_challenges (
  email text primary key check (email = lower(btrim(email)) and length(email) between 3 and 320),
  request_id uuid not null,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  code_hash text not null check (code_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  consumed_at timestamptz
);
alter table public.public_booking_inbox_challenges enable row level security;
revoke all on public.public_booking_inbox_challenges from public, anon, authenticated;
grant select, insert, update, delete on public.public_booking_inbox_challenges to service_role;

create function public.begin_public_booking_verification(
  p_request_id uuid, p_organization_id uuid, p_email text, p_fingerprint text, p_code_hash text
) returns boolean language plpgsql security invoker set search_path = public, pg_temp as $$
declare changed integer;
begin
  if p_request_id is null or p_organization_id is null or p_email is null
    or p_fingerprint is null or p_code_hash is null then return false; end if;
  -- One active challenge per normalized email globally: changing request/tenant
  -- cannot reset guesses or generate another email during the cooldown.
  insert into public.public_booking_inbox_challenges as c
    (email, request_id, organization_id, fingerprint, code_hash, expires_at)
  values (p_email, p_request_id, p_organization_id, p_fingerprint, p_code_hash, clock_timestamp()+interval '10 minutes')
  on conflict (email) do update set request_id=excluded.request_id,
    organization_id=excluded.organization_id, fingerprint=excluded.fingerprint,
    code_hash=excluded.code_hash, expires_at=excluded.expires_at, attempts=0, consumed_at=null
  where c.expires_at <= clock_timestamp();
  get diagnostics changed = row_count;
  return changed = 1;
end $$;

create function public.verify_public_booking_inbox(
  p_request_id uuid, p_organization_id uuid, p_email text, p_fingerprint text, p_code_hash text
) returns boolean language plpgsql security invoker set search_path = public, pg_temp as $$
declare c public.public_booking_inbox_challenges%rowtype;
begin
  select * into c from public.public_booking_inbox_challenges where email=p_email for update;
  if not found or c.expires_at <= clock_timestamp() or c.consumed_at is not null or c.attempts >= 5 then return false; end if;
  -- Count every guess for the email, including scope mismatches.
  update public.public_booking_inbox_challenges set attempts=attempts+1 where email=p_email;
  if c.request_id is distinct from p_request_id or c.organization_id is distinct from p_organization_id
    or c.fingerprint is distinct from p_fingerprint or c.code_hash is distinct from p_code_hash then return false; end if;
  update public.public_booking_inbox_challenges set consumed_at=clock_timestamp() where email=p_email;
  return true;
end $$;
revoke all on function public.begin_public_booking_verification(uuid,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.verify_public_booking_inbox(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.begin_public_booking_verification(uuid,uuid,text,text,text) to service_role;
grant execute on function public.verify_public_booking_inbox(uuid,uuid,text,text,text) to service_role;

-- ============================================================================
-- End supabase/migrations/20260906110000_public_booking_inbox_proof.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260912120000_photo_finals_ingest.sql
-- ============================================================================

-- Code-dark, additive; requires canonical_media_releases. No storage configuration.
-- One canonical job is the durable file intent. Hash collisions are rejected, never shared.
alter table public.media_ingest_jobs
  add column finals_version_id uuid,
  add column finals_sha256 bytea,
  add column finals_byte_size bigint,
  add column finals_quarantine_key text,
  add column finals_actor_id uuid,
  add column finals_deadline timestamptz,
  add column finals_lease_token uuid,
  add column finals_lease_started_at timestamptz,
  add column finals_lease_expires_at timestamptz,
  add column finals_worker_id text,
  add constraint finals_version_fkey foreign key (organization_id,finals_version_id,property_id,batch_id)
    references public.media_versions(organization_id,id,property_id,batch_id) on delete restrict,
  add constraint finals_actor_fkey foreign key (organization_id,finals_actor_id)
    references public.profiles(organization_id,id) on delete restrict,
  add constraint finals_intent_shape check (finals_version_id is null or coalesce((
    job_kind='ingest' and octet_length(finals_sha256)=32 and finals_byte_size between 1 and 33554432
    and finals_quarantine_key ~ ('^quarantine/'||organization_id||'/'||id||'/[0-9a-f-]{36}$')
    and finals_actor_id is not null and finals_deadline is not null),false)),
  add constraint finals_lease_shape check (
    (finals_lease_token is null and finals_lease_started_at is null and finals_lease_expires_at is null and finals_worker_id is null)
    or (finals_lease_token is not null and finals_lease_started_at is not null and finals_lease_expires_at is not null
        and finals_lease_expires_at>finals_lease_started_at and finals_worker_id is not null));
create unique index finals_reserved_hash on public.media_ingest_jobs(organization_id,finals_sha256) where finals_version_id is not null;
create index finals_due on public.media_ingest_jobs(organization_id,next_attempt_at) where finals_version_id is not null and completed_at is null;

create function public.photo_finals_actor(p_org uuid,p_actor uuid) returns void
language plpgsql security invoker set search_path='' as $$
begin
  if not exists (select 1 from public.profiles p join public.organization_members m
    on m.organization_id=p.organization_id and m.profile_id=p.id
    where p.organization_id=p_org and p.id=p_actor and p.archived_at is null
      and p.role='admin' and m.role in ('owner','admin')) then
    raise exception 'finals_actor_denied' using errcode='42501';
  end if;
end $$;

create function public.photo_finals_intent_immutable() returns trigger
language plpgsql set search_path='' as $$
begin
 if (new.finals_version_id,new.finals_sha256,new.finals_byte_size,new.finals_quarantine_key,new.finals_actor_id,new.finals_deadline)
 is distinct from (old.finals_version_id,old.finals_sha256,old.finals_byte_size,old.finals_quarantine_key,old.finals_actor_id,old.finals_deadline) then
 raise exception 'finals_intent_immutable' using errcode='23514'; end if;
 return new;
end $$;
create trigger finals_intent_immutable before update on public.media_ingest_jobs
for each row execute function public.photo_finals_intent_immutable();

create function public.photo_finals_create_intent(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_request uuid,p_intent uuid,p_sha256 text,p_bytes bigint)
returns public.media_ingest_jobs language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; b public.media_batches; a uuid; v uuid;
begin
 perform public.photo_finals_actor(p_org,p_actor);
 if p_request is null or p_intent is null or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
 or p_bytes is null or p_bytes not between 1 and 33554432 then raise exception 'finals_input_invalid' using errcode='22023'; end if;
 -- All intent/quota writers serialize by tenant; idempotency before mutable quota checks.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals:'||p_org,0));
 if not exists(select 1 from public.bookings where organization_id=p_org and id=p_booking and property_id=p_property) then
 raise exception 'finals_booking_denied' using errcode='42501'; end if;
 select * into j from public.media_ingest_jobs where organization_id=p_org and idempotency_key='manual_finals:'||p_intent;
 if found then
   if j.finals_sha256 is distinct from decode(p_sha256,'hex') or j.finals_byte_size is distinct from p_bytes or j.property_id<>p_property
   or not exists(select 1 from public.media_batches where organization_id=p_org and id=j.batch_id and booking_id=p_booking and provider_job_id=p_request::text)
   then raise exception 'finals_intent_payload_conflict' using errcode='23514'; end if;
   return j;
 end if;
 if exists(select 1 from public.media_versions where organization_id=p_org and sha256=decode(p_sha256,'hex') and accepted_at is not null)
 or exists(select 1 from public.media_ingest_jobs where organization_id=p_org and finals_sha256=decode(p_sha256,'hex')) then
 raise exception 'finals_hash_collision_other_intent_or_booking' using errcode='23505'; end if;
 if (select count(*) from public.media_ingest_jobs where organization_id=p_org and finals_version_id is not null and completed_at is null)>=32
 or (select count(*) from public.media_ingest_jobs where organization_id=p_org and finals_version_id is not null and created_at>clock_timestamp()-interval '1 hour')>=200 then
 raise exception 'finals_tenant_quota' using errcode='54000'; end if;
 select * into b from public.media_batches where organization_id=p_org and source_provider='manual_finals'
 and provider_connection_key='manual_finals.v1' and provider_job_id=p_request::text and provider_revision=0;
 if found and (b.booking_id<>p_booking or b.property_id<>p_property) then raise exception 'finals_batch_conflict' using errcode='23514'; end if;
 if b.id is null then
 insert into public.media_batches(organization_id,property_id,booking_id,source_provider,provider_connection_key,provider_job_id,created_by)
 values(p_org,p_property,p_booking,'manual_finals','manual_finals.v1',p_request::text,p_actor) returning * into b;
 end if;
 if (select count(*) from public.media_ingest_jobs where organization_id=p_org and batch_id=b.id)>=100
 or (select coalesce(sum(finals_byte_size),0) from public.media_ingest_jobs where organization_id=p_org and batch_id=b.id)+p_bytes>1073741824 then
 raise exception 'finals_batch_quota' using errcode='54000'; end if;
 insert into public.media_assets(organization_id,property_id,batch_id,source_provider,provider_connection_key,provider_job_id,provider_output_id)
 values(p_org,p_property,b.id,'manual_finals','manual_finals.v1',p_request::text,p_intent::text) returning id into a;
 insert into public.media_versions(organization_id,property_id,batch_id,asset_id,version_number)
 values(p_org,p_property,b.id,a,1) returning id into v;
 insert into public.media_ingest_jobs(id,organization_id,property_id,batch_id,job_kind,idempotency_key,finals_version_id,finals_sha256,finals_byte_size,finals_quarantine_key,finals_actor_id,finals_deadline)
 values(p_intent,p_org,p_property,b.id,'ingest','manual_finals:'||p_intent,v,decode(p_sha256,'hex'),p_bytes,
 'quarantine/'||p_org||'/'||p_intent||'/'||pg_catalog.gen_random_uuid(),p_actor,clock_timestamp()+interval '24 hours') returning * into j;
 update public.media_versions set ingest_state='url_ready' where organization_id=p_org and id=v;
 update public.media_ingest_jobs set state='url_ready' where organization_id=p_org and id=j.id returning * into j;
 return j;
end $$;

-- Attempts are append-only: write the final outcome once, including expired takeovers.
create function public.photo_finals_attempt(p_job public.media_ingest_jobs,p_outcome text) returns void
language sql security invoker set search_path='' as $$
 insert into public.media_job_attempts(organization_id,property_id,batch_id,job_id,attempt_number,worker_id,outcome,started_at,finished_at)
 values(p_job.organization_id,p_job.property_id,p_job.batch_id,p_job.id,p_job.attempts,p_job.finals_worker_id,p_outcome,p_job.finals_lease_started_at,clock_timestamp());
$$;

create function public.photo_finals_claim(p_org uuid,p_booking uuid,p_property uuid,p_job uuid,p_worker text) returns public.media_ingest_jobs
language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs;
begin
 if p_worker is null or p_worker !~ '^[a-zA-Z0-9_-]{1,96}$' then raise exception 'finals_worker_invalid' using errcode='22023'; end if;
 -- Validate exact eligible scope before recording attempts, expiry or lease changes.
 select jobs.* into j from public.media_ingest_jobs jobs
 join public.media_batches b on b.organization_id=jobs.organization_id and b.id=jobs.batch_id and b.property_id=jobs.property_id
 where jobs.organization_id=p_org and jobs.property_id=p_property and b.booking_id=p_booking
 and jobs.id=p_job and jobs.finals_version_id is not null for update of jobs;
 if not found or j.completed_at is not null or j.next_attempt_at>clock_timestamp() or j.finals_lease_expires_at>clock_timestamp() then return null; end if;
 perform public.photo_finals_actor(p_org,j.finals_actor_id);
 if j.finals_lease_token is not null then perform public.photo_finals_attempt(j,'retryable'); end if;
 if j.attempts>=j.max_attempts or j.finals_deadline<=clock_timestamp() then
 update public.media_ingest_jobs set state='dead_letter',completed_at=clock_timestamp(),finals_lease_token=null,finals_lease_started_at=null,finals_lease_expires_at=null,finals_worker_id=null
 where organization_id=p_org and id=p_job;
 update public.media_versions set ingest_state='dead_letter' where organization_id=p_org and id=j.finals_version_id;
 return null;
 end if;
 update public.media_ingest_jobs set state=case when state in ('url_ready','retryable') then 'fetching' else state end,attempts=attempts+1,finals_lease_token=pg_catalog.gen_random_uuid(),
 finals_lease_started_at=clock_timestamp(),finals_lease_expires_at=clock_timestamp()+interval '120 seconds',finals_worker_id=p_worker
 where organization_id=p_org and id=p_job returning * into j;
 update public.media_versions set ingest_state=j.state where organization_id=p_org and id=j.finals_version_id;
 return j;
end $$;

create function public.photo_finals_fence(p_org uuid,p_job uuid,p_lease uuid) returns public.media_ingest_jobs
language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs;
begin
 select * into j from public.media_ingest_jobs where organization_id=p_org and id=p_job and finals_version_id is not null for update;
 if not found or j.completed_at is not null or j.finals_lease_token is distinct from p_lease or p_lease is null
 or j.finals_lease_expires_at<=clock_timestamp() or j.finals_lease_expires_at is null then raise exception 'finals_lease_lost' using errcode='55000'; end if;
 perform public.photo_finals_actor(p_org,j.finals_actor_id);
 return j;
end $$;

create function public.photo_finals_stage(p_org uuid,p_job uuid,p_lease uuid,p_stage text) returns void
language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; stages text[]:=array['fetching','quarantined','validating','scanning']; old_pos integer; new_pos integer;
begin
 j:=public.photo_finals_fence(p_org,p_job,p_lease);
 old_pos:=array_position(stages,j.state); new_pos:=array_position(stages,p_stage);
 if old_pos is null or new_pos is null or new_pos<2 or new_pos>old_pos+1 then raise exception 'finals_stage_invalid' using errcode='22023'; end if;
 -- Reclaimed workers may safely repeat completed validation work without moving state backwards.
 if new_pos<=old_pos then return; end if;
 update public.media_versions set ingest_state=p_stage where organization_id=p_org and id=j.finals_version_id;
 update public.media_ingest_jobs set state=p_stage where organization_id=p_org and id=j.id;
end $$;
revoke all on function public.photo_finals_stage(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.photo_finals_stage(uuid,uuid,uuid,text) to service_role;

create function public.photo_finals_accept(p_org uuid,p_job uuid,p_lease uuid,p_bucket text,p_width integer,p_height integer)
returns public.media_versions language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; v public.media_versions; s text;
begin
 j:=public.photo_finals_fence(p_org,p_job,p_lease);
 if p_bucket is null or p_bucket !~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$'
 or p_width is null or p_height is null or p_width not between 1 and 16384 or p_height not between 1 and 16384
 or p_width::bigint*p_height>100000000 then raise exception 'finals_evidence_invalid' using errcode='22023'; end if;
 select * into v from public.media_versions where organization_id=p_org and id=j.finals_version_id for update;
 if exists(select 1 from public.media_versions where organization_id=p_org and sha256=j.finals_sha256 and accepted_at is not null and id<>v.id) then
 raise exception 'finals_hash_collision_other_intent_or_booking' using errcode='23505'; end if;
 if j.state<>'scanning' then raise exception 'finals_scan_required' using errcode='55000'; end if;
 update public.media_versions set ingest_state='accepted',accepted_at=clock_timestamp(),object_tier='master',bucket_name=p_bucket,
 object_key='masters/'||p_org||'/'||v.asset_id||'/'||v.id||'/'||encode(j.finals_sha256,'hex')||'.jpg',sha256=j.finals_sha256,
 byte_size=j.finals_byte_size,mime_type='image/jpeg',width_px=p_width,height_px=p_height
 where organization_id=p_org and id=v.id returning * into v;
 perform public.photo_finals_attempt(j,'succeeded');
 update public.media_ingest_jobs set state='accepted',completed_at=clock_timestamp(),finals_lease_token=null,finals_lease_started_at=null,finals_lease_expires_at=null,finals_worker_id=null
 where organization_id=p_org and id=j.id;
 return v;
end $$;

create function public.photo_finals_fail(p_org uuid,p_job uuid,p_lease uuid,p_reject boolean) returns void
language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; s text;
begin
 j:=public.photo_finals_fence(p_org,p_job,p_lease);
 if p_reject is null then raise exception 'finals_outcome_invalid' using errcode='22023'; end if;
 s:=case when p_reject then 'rejected' when j.attempts>=j.max_attempts then 'dead_letter' else 'retryable' end;
 perform public.photo_finals_attempt(j,s);
 -- Retain checkpoint phases whose canonical transition graph has no retryable edge.
 -- A cleared lease + due time makes these phases reclaimable without weakening
 -- shared job/version transitions (including the later package migration).
 update public.media_versions set ingest_state=case when s='retryable' and j.state in ('quarantined','validating') then j.state else s end where organization_id=p_org and id=j.finals_version_id;
 update public.media_ingest_jobs set state=case when s='retryable' and j.state in ('quarantined','validating') then j.state else s end,completed_at=case when s='retryable' then null else clock_timestamp() end,
 next_attempt_at=clock_timestamp()+interval '30 seconds',finals_lease_token=null,finals_lease_started_at=null,finals_lease_expires_at=null,finals_worker_id=null
 where organization_id=p_org and id=j.id;
end $$;

-- Server-only snapshot authorizes the exact one-object promotion, never a browser DTO.
create function public.photo_finals_target(p_org uuid,p_job uuid,p_lease uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; result jsonb;
begin
 j:=public.photo_finals_fence(p_org,p_job,p_lease);
 select jsonb_build_object('job',to_jsonb(j),'version',to_jsonb(v),'booking_id',b.booking_id) into result
 from public.media_versions v join public.media_batches b on b.organization_id=v.organization_id and b.id=v.batch_id
 where v.organization_id=p_org and v.id=j.finals_version_id;
 return result;
end $$;
revoke all on function public.photo_finals_target(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.photo_finals_target(uuid,uuid,uuid) to service_role;

-- Fixed-size advisory due list; the exact job claim remains authoritative.
create function public.photo_finals_due(p_org uuid,p_booking uuid,p_property uuid) returns jsonb
language sql security invoker set search_path='' as $$
 select coalesce(jsonb_agg(t.id),'[]'::jsonb) from (
 select j.id from public.media_ingest_jobs j join public.media_batches b on b.organization_id=j.organization_id and b.id=j.batch_id
 where j.organization_id=p_org and j.property_id=p_property and b.booking_id=p_booking
 and j.finals_version_id is not null and j.completed_at is null and j.next_attempt_at<=clock_timestamp()
 and (j.finals_lease_expires_at is null or j.finals_lease_expires_at<=clock_timestamp())
 order by j.next_attempt_at,j.id limit 2) t;
$$;
revoke all on function public.photo_finals_due(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.photo_finals_due(uuid,uuid,uuid) to service_role;

-- Explicitly service-only, invoker security; actor IDs come only from authenticated server context.
revoke all on function public.photo_finals_actor(uuid,uuid),public.photo_finals_intent_immutable(),
 public.photo_finals_create_intent(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint),public.photo_finals_attempt(public.media_ingest_jobs,text),
 public.photo_finals_claim(uuid,uuid,uuid,uuid,text),public.photo_finals_fence(uuid,uuid,uuid),
 public.photo_finals_accept(uuid,uuid,uuid,text,integer,integer),public.photo_finals_fail(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.photo_finals_actor(uuid,uuid),public.photo_finals_intent_immutable(),
 public.photo_finals_create_intent(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint),public.photo_finals_attempt(public.media_ingest_jobs,text),
 public.photo_finals_claim(uuid,uuid,uuid,uuid,text),public.photo_finals_fence(uuid,uuid,uuid),
 public.photo_finals_accept(uuid,uuid,uuid,text,integer,integer),public.photo_finals_fail(uuid,uuid,uuid,boolean) to service_role;

-- ============================================================================
-- End supabase/migrations/20260912120000_photo_finals_ingest.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260912160000_photo_finals_packages.sql
-- ============================================================================

-- Local code-dark approval + package worker; requires canonical + finals ingest.
-- Reuses releases/items/derivatives/packages/jobs. No credentials or routes.
alter table public.media_ingest_jobs add column finals_release_id uuid,
 add constraint finals_release_job_fkey foreign key(organization_id,finals_release_id,property_id,batch_id)
 references public.gallery_releases(organization_id,id,property_id,batch_id) on delete restrict,
 add constraint finals_release_job_shape check(finals_release_id is null or
 (job_kind='package' and finals_version_id is null and finals_actor_id is not null));
create unique index finals_release_one_job on public.media_ingest_jobs(organization_id,finals_release_id) where finals_release_id is not null;

create function public.photo_finals_release_job_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.finals_release_id is distinct from old.finals_release_id then raise exception 'finals_release_job_immutable' using errcode='23514'; end if;
 return new;
end $$;
create trigger finals_release_job_guard before update on public.media_ingest_jobs for each row execute function public.photo_finals_release_job_guard();
-- Preserve all existing ingest rules, allow only the package-specific bounded lifecycle.
create or replace function public.enforce_media_ingest_job_transition() returns trigger language plpgsql set search_path='' as $$
begin
 if (new.id,new.organization_id,new.property_id,new.batch_id,new.provider_event_id,new.job_kind,new.idempotency_key,new.created_at)
 is distinct from (old.id,old.organization_id,old.property_id,old.batch_id,old.provider_event_id,old.job_kind,old.idempotency_key,old.created_at)
 then raise exception 'Media ingest job identity is immutable' using errcode='23514'; end if;
 if new.state is distinct from old.state then
  if old.finals_release_id is not null then
   if not ((old.state='discovered' and new.state in ('deriving','dead_letter')) or
    (old.state='deriving' and new.state in ('review_pending','retryable','dead_letter')) or
    (old.state='retryable' and new.state in ('deriving','dead_letter'))) then
     raise exception 'Invalid package job transition' using errcode='23514'; end if;
  elsif not public.is_valid_media_ingest_transition(old.state,new.state) then
   raise exception 'Invalid media ingest job transition' using errcode='23514';
  end if;
 end if;
 new.updated_at:=now();return new;
end $$;

create function public.photo_finals_release_actor(p_org uuid,p_actor uuid) returns void language plpgsql security invoker set search_path='' as $$
begin
 -- Membership/archive mutation participates through ordinary row locking.
 perform 1 from public.profiles p join public.organization_members m on m.organization_id=p.organization_id and m.profile_id=p.id
 where p.organization_id=p_org and p.id=p_actor for share of p,m;
 perform public.photo_finals_actor(p_org,p_actor);
end $$;

create function public.photo_finals_transform_specs() returns jsonb language sql immutable set search_path='' as $$
 select '{"full_res":{"id":"client.fullres.share.v1","version":1,"operation":"original_bytes","metadata":"preserve","status":"defined"},"gallery":{"id":"web.listing.2048.v1","version":1,"operation":"jpeg","encoder":"sharp-0.35.4_libvips-8.18.6_mozjpeg-0826579","progressive":false,"mozjpeg":false,"fit":"inside","maxSide":2048,"quality":82,"chroma":"4:2:0","orientation":"auto","colour":"srgb","metadata":"strip","enlarge":false,"status":"defined"},"mls":{"id":"ontario.proptx.provisional.2026-08-11.v1","version":1,"operation":"jpeg","encoder":"sharp-0.35.4_libvips-8.18.6_mozjpeg-0826579","progressive":false,"mozjpeg":false,"fit":"inside","maxSide":2048,"quality":90,"chroma":"4:2:0","orientation":"auto","colour":"srgb","metadata":"strip","enlarge":false,"status":"provisional","label":"Provisional MLS export — verify destination requirements"}}'::jsonb;
$$;

-- Version 2 hash is exclusively SHA256(UTF8(PostgreSQL jsonb::text)); clients echo
-- the opaque server digest. It deliberately does not alias selection.v1 JSON.stringify.
create function public.photo_finals_identifiers(variadic ids text[]) returns void language plpgsql immutable set search_path='' as $$
begin
 if exists(select 1 from unnest(ids) id where id is null or id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') then
  raise exception 'finals_identifier_invalid' using errcode='22023';
 end if;
end $$;

create function public.photo_finals_release_manifest(p_org uuid,p_booking uuid,p_property uuid,p_batch uuid,p_release uuid,p_revision integer,p_versions jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v public.media_versions; item jsonb; items jsonb:='[]'; n integer:=0; total bigint:=0; assets uuid[]:='{}';
begin
 perform public.photo_finals_identifiers(p_org::text,p_booking::text,p_property::text,p_batch::text,p_release::text);
 if jsonb_typeof(p_versions) is distinct from 'array' or jsonb_array_length(p_versions) not between 1 and 100 then raise exception 'finals_selection_invalid' using errcode='22023';end if;
 if not exists(select 1 from public.media_batches where organization_id=p_org and id=p_batch and property_id=p_property and booking_id=p_booking)
 or not exists(select 1 from public.bookings where organization_id=p_org and id=p_booking and property_id=p_property) then raise exception 'finals_booking_denied' using errcode='42501';end if;
 perform public.photo_finals_identifiers(variadic array(select value from jsonb_array_elements_text(p_versions)));
 -- Sorted locks avoid reversed-selection deadlocks; output uses submitted ordinality.
 perform 1 from public.media_versions where organization_id=p_org and id in(select value::uuid from jsonb_array_elements_text(p_versions)) order by id for share;
 for item in select value from jsonb_array_elements(p_versions) loop
  if jsonb_typeof(item) is distinct from 'string' then raise exception 'finals_selection_invalid' using errcode='22023';end if;
  select * into v from public.media_versions where organization_id=p_org and id=(item#>>'{}')::uuid and property_id=p_property and batch_id=p_batch;
  if not found or not coalesce(v.ingest_state in ('accepted','deriving','review_pending') and v.object_tier='master'
   and v.mime_type='image/jpeg' and v.accepted_at<=clock_timestamp() and v.byte_size between 1 and 33554432
   and v.width_px between 1 and 16384 and v.height_px between 1 and 16384 and v.width_px::bigint*v.height_px<=100000000
   and v.bucket_name is not null and octet_length(v.sha256)=32
   and v.object_key='masters/'||p_org||'/'||v.asset_id||'/'||v.id||'/'||encode(v.sha256,'hex')||'.jpg'
   and (v.rights_effective_at is null or v.rights_effective_at<=clock_timestamp())
   and (v.rights_expires_at is null or v.rights_expires_at>clock_timestamp()),false)
   or v.asset_id=any(assets) then raise exception 'finals_selection_invalid' using errcode='23514';end if;
  perform public.photo_finals_identifiers(v.id::text,v.asset_id::text);
  assets:=array_append(assets,v.asset_id);total:=total+v.byte_size;
  if total>1073741824 then raise exception 'finals_selection_bound' using errcode='54000';end if;
  items:=items||jsonb_build_array(jsonb_build_object('position',n,'media_version_id',v.id,'asset_id',v.asset_id,'version_number',v.version_number,
   'display_filename',lpad((n+1)::text,3,'0')||'.jpg','bucket_name',v.bucket_name,'object_key',v.object_key,'sha256',encode(v.sha256,'hex'),
   'byte_size',v.byte_size,'mime_type',v.mime_type,'width_px',v.width_px,'height_px',v.height_px,'edit_class',v.edit_class,'disclosure_class',v.disclosure_class,
   'rights_effective_at',v.rights_effective_at,'rights_expires_at',v.rights_expires_at));n:=n+1;
 end loop;
 return jsonb_build_object('kind','finished_jpeg_release.v2','manifest_version',2,'organization_id',p_org,'booking_id',p_booking,'property_id',p_property,
  'batch_id',p_batch,'release_id',p_release,'revision_number',p_revision,'transforms',public.photo_finals_transform_specs(),'items',items);
end $$;

create function public.photo_finals_prepare_release(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_batch uuid,p_release uuid,p_expected_revision integer,p_versions jsonb)
returns public.gallery_releases language plpgsql security invoker set search_path='' as $$
declare r public.gallery_releases; prev public.gallery_releases; m jsonb; item jsonb; d uuid; download_id uuid;
begin
 perform public.photo_finals_identifiers(p_org::text,p_actor::text,p_booking::text,p_property::text,p_batch::text,p_release::text);
 if jsonb_typeof(p_versions) is distinct from 'array' then raise exception 'finals_selection_invalid' using errcode='22023';end if;
 perform public.photo_finals_identifiers(variadic array(select value from jsonb_array_elements_text(p_versions)));
 perform public.photo_finals_release_actor(p_org,p_actor);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals-release:'||p_org||':'||p_batch,0));
 perform 1 from public.media_batches where organization_id=p_org and id=p_batch and booking_id=p_booking and property_id=p_property;
 if not found then raise exception 'finals_booking_denied' using errcode='42501';end if;
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release;
 if found then
  if r.batch_id is distinct from p_batch or r.property_id is distinct from p_property or r.revision_number is distinct from p_expected_revision+1
   or (select jsonb_agg(x->'media_version_id' order by ord) from jsonb_array_elements(r.manifest->'items') with ordinality as t(x,ord)) is distinct from p_versions
   then raise exception 'finals_release_replay_conflict' using errcode='23514';end if;return r;
 end if;
 select * into prev from public.gallery_releases where organization_id=p_org and property_id=p_property and batch_id=p_batch order by revision_number desc limit 1;
 if p_expected_revision is null or coalesce(prev.revision_number,0)<>p_expected_revision then raise exception 'finals_stale_revision' using errcode='40001';end if;
 m:=public.photo_finals_release_manifest(p_org,p_booking,p_property,p_batch,p_release,p_expected_revision+1,p_versions);
 insert into public.gallery_releases(id,organization_id,property_id,batch_id,revision_number,supersedes_release_id,manifest_version,manifest,manifest_sha256,created_by)
 values(p_release,p_org,p_property,p_batch,p_expected_revision+1,prev.id,2,m,pg_catalog.sha256(convert_to(m::text,'UTF8')),p_actor) returning * into r;
 for item in select value from jsonb_array_elements(m->'items') loop
  insert into public.media_derivatives(organization_id,property_id,batch_id,source_version_id,profile_id,profile_version,derivative_class,profile_status)
  values(p_org,p_property,p_batch,(item->>'media_version_id')::uuid,'web.listing.2048.v1',1,'web','defined') on conflict(organization_id,source_version_id,profile_id,profile_version) do nothing;
  select id into d from public.media_derivatives where organization_id=p_org and source_version_id=(item->>'media_version_id')::uuid and profile_id='web.listing.2048.v1' and profile_version=1;
  insert into public.media_derivatives(organization_id,property_id,batch_id,source_version_id,profile_id,profile_version,derivative_class,profile_status)
  values(p_org,p_property,p_batch,(item->>'media_version_id')::uuid,'ontario.proptx.provisional.2026-08-11.v1',1,'mls','provisional') on conflict(organization_id,source_version_id,profile_id,profile_version) do nothing;
  select id into download_id from public.media_derivatives where organization_id=p_org and source_version_id=(item->>'media_version_id')::uuid and profile_id='ontario.proptx.provisional.2026-08-11.v1' and profile_version=1;
  insert into public.gallery_release_items(organization_id,property_id,batch_id,release_id,media_version_id,display_derivative_id,download_derivative_id,position,display_filename)
  values(p_org,p_property,p_batch,r.id,(item->>'media_version_id')::uuid,d,download_id,(item->>'position')::integer,item->>'display_filename');
 end loop;
 update public.gallery_releases set state='review_pending' where organization_id=p_org and id=r.id returning * into r;return r;
end $$;

create function public.photo_finals_approve_release(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_release uuid,p_revision integer,p_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.gallery_releases; m jsonb; b public.media_batches; ids jsonb; j uuid;
begin
 perform public.photo_finals_identifiers(p_org::text,p_actor::text,p_booking::text,p_property::text,p_release::text);
 perform public.photo_finals_release_actor(p_org,p_actor);
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release;
 if not found or r.property_id is distinct from p_property or not exists(select 1 from public.media_batches where organization_id=p_org and id=r.batch_id and booking_id=p_booking and property_id=p_property) then raise exception 'finals_release_denied' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals-release:'||p_org||':'||r.batch_id,0));
 select * into b from public.media_batches where organization_id=p_org and id=r.batch_id;
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release for update;
 if p_revision is distinct from r.revision_number or p_hash is distinct from encode(r.manifest_sha256,'hex') then raise exception 'finals_stale_selection' using errcode='40001';end if;
 if r.approved_at is not null then
  select id into j from public.media_ingest_jobs where organization_id=p_org and finals_release_id=r.id;
  if j is null then raise exception 'finals_job_missing' using errcode='23514';end if;
  return jsonb_build_object('id',r.id,'state',r.state,'job_id',j);
 end if;
 if r.state<>'review_pending' or exists(select 1 from public.gallery_releases where organization_id=p_org and batch_id=r.batch_id and revision_number>r.revision_number) then raise exception 'finals_stale_revision' using errcode='40001';end if;
 select jsonb_agg(to_jsonb(media_version_id) order by position) into ids from public.gallery_release_items where organization_id=p_org and release_id=r.id;
 m:=public.photo_finals_release_manifest(p_org,b.booking_id,r.property_id,r.batch_id,r.id,r.revision_number,ids);
 if m is distinct from r.manifest or pg_catalog.sha256(convert_to(m::text,'UTF8')) is distinct from r.manifest_sha256 or exists(select 1 from public.gallery_release_items i where i.organization_id=p_org and i.release_id=r.id and
  (i.position not between 0 and jsonb_array_length(ids)-1 or i.display_filename<>lpad((i.position+1)::text,3,'0')||'.jpg'
   or not exists(select 1 from public.media_derivatives d where d.organization_id=p_org and d.id=i.display_derivative_id and d.source_version_id=i.media_version_id and d.profile_id='web.listing.2048.v1' and d.profile_version=1)
   or not exists(select 1 from public.media_derivatives d where d.organization_id=p_org and d.id=i.download_derivative_id and d.source_version_id=i.media_version_id and d.profile_id='ontario.proptx.provisional.2026-08-11.v1' and d.profile_version=1))) then raise exception 'finals_stale_selection' using errcode='40001';end if;
 update public.gallery_release_items set approval_state='approved',approved_by=p_actor,approved_at=clock_timestamp() where organization_id=p_org and release_id=r.id;
 update public.gallery_releases set state='approved',approved_by=p_actor,approved_at=clock_timestamp() where organization_id=p_org and id=r.id;
 insert into public.media_packages(organization_id,property_id,batch_id,release_id,package_type,manifest_sha256)
 select p_org,r.property_id,r.batch_id,r.id,x,r.manifest_sha256 from unnest(array['full_res_zip','mls_zip']) x;
 insert into public.media_ingest_jobs(organization_id,property_id,batch_id,job_kind,idempotency_key,finals_release_id,finals_actor_id)
 values(p_org,r.property_id,r.batch_id,'package','finals_package:'||r.id,r.id,p_actor) returning id into j;
 update public.gallery_releases set state='packaging' where organization_id=p_org and id=r.id;
 return jsonb_build_object('id',r.id,'state','packaging','job_id',j);
end $$;

create function public.photo_finals_package_claim(p_org uuid,p_booking uuid,p_property uuid,p_job uuid,p_worker text) returns jsonb language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; r public.gallery_releases; b public.media_batches;
begin
 if p_worker is null or p_worker !~ '^[a-zA-Z0-9_-]{1,96}$' then raise exception 'finals_worker_invalid' using errcode='22023';end if;
 select * into j from public.media_ingest_jobs where organization_id=p_org and id=p_job and property_id=p_property and finals_release_id is not null
 and batch_id in(select id from public.media_batches where organization_id=p_org and booking_id=p_booking and property_id=p_property) for update;
 if not found or j.completed_at is not null or j.next_attempt_at>clock_timestamp() or j.finals_lease_expires_at>clock_timestamp() then return null;end if;
 select * into r from public.gallery_releases where organization_id=p_org and id=j.finals_release_id for update;
 if j.finals_lease_token is not null then perform public.photo_finals_attempt(j,'retryable');end if;
 if j.attempts>=j.max_attempts or r.state<>'packaging' then
  update public.media_ingest_jobs set state='dead_letter',completed_at=clock_timestamp(),finals_lease_token=null,finals_lease_started_at=null,finals_lease_expires_at=null,finals_worker_id=null where organization_id=p_org and id=p_job;return null;
 end if;
 perform public.photo_finals_release_actor(p_org,j.finals_actor_id);
 update public.media_ingest_jobs set state='deriving',attempts=attempts+1,finals_lease_token=gen_random_uuid(),finals_lease_started_at=clock_timestamp(),finals_lease_expires_at=clock_timestamp()+interval '120 seconds',finals_worker_id=p_worker where organization_id=p_org and id=p_job returning * into j;
 select * into b from public.media_batches where organization_id=p_org and id=j.batch_id;
 return jsonb_build_object('job',to_jsonb(j),'release',to_jsonb(r),'booking_id',b.booking_id);
end $$;

create function public.photo_finals_package_fence(p_org uuid,p_job uuid,p_lease uuid) returns public.media_ingest_jobs language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs;
begin
 select * into j from public.media_ingest_jobs where organization_id=p_org and id=p_job and finals_release_id is not null for update;
 if not found or j.state<>'deriving' or j.completed_at is not null or j.finals_lease_token is distinct from p_lease or j.finals_lease_expires_at<=clock_timestamp() or p_lease is null then raise exception 'finals_lease_lost' using errcode='40001';end if;
 perform 1 from public.gallery_releases where organization_id=p_org and id=j.finals_release_id and state='packaging' for update;
 if not found then raise exception 'finals_release_unavailable' using errcode='23514';end if;
 perform public.photo_finals_release_actor(p_org,j.finals_actor_id);return j;
end $$;

create function public.photo_finals_package_heartbeat(p_org uuid,p_job uuid,p_lease uuid) returns void language plpgsql security invoker set search_path='' as $$
begin
 perform public.photo_finals_package_fence(p_org,p_job,p_lease);
 update public.media_ingest_jobs set finals_lease_expires_at=clock_timestamp()+interval '120 seconds' where organization_id=p_org and id=p_job;
end $$;

-- Private progress only: checkpoints never publish derivatives or packages ready.
-- Append-only within the existing leased job; no parallel media ownership model.
alter table public.media_ingest_jobs add column finals_package_checkpoints jsonb not null default '[]'
 check(jsonb_typeof(finals_package_checkpoints)='array' and jsonb_array_length(finals_package_checkpoints)<=200);
create function public.photo_finals_checkpoint_guard() returns trigger language plpgsql set search_path='' as $$
declare j public.media_ingest_jobs; e jsonb; n integer;
begin
 if tg_op='INSERT' then
  if new.finals_package_checkpoints<>'[]'::jsonb then raise exception 'finals_checkpoint_invalid' using errcode='23514';end if;return new;
 end if;
 if new.finals_package_checkpoints is not distinct from old.finals_package_checkpoints then return new;end if;
 j:=public.photo_finals_package_fence(old.organization_id,old.id,old.finals_lease_token);
 n:=jsonb_array_length(old.finals_package_checkpoints);
 if jsonb_array_length(new.finals_package_checkpoints)<>n+1 or
  (select coalesce(jsonb_agg(value order by ord),'[]') from jsonb_array_elements(new.finals_package_checkpoints) with ordinality t(value,ord) where ord<=n) is distinct from old.finals_package_checkpoints
  then raise exception 'finals_checkpoint_immutable' using errcode='23514';end if;
 e:=new.finals_package_checkpoints->n;
 if not coalesce(jsonb_typeof(e)='object' and octet_length(e::text)<=2048
  and e - array['kind','version_id','sha256','bytes','bucket','key','width','height']='{}'::jsonb
  and e ?& array['kind','version_id','sha256','bytes','bucket','key','width','height']
  and jsonb_typeof(e->'kind')='string' and e->>'kind' in ('gallery','mls')
  and jsonb_typeof(e->'version_id')='string' and e->>'version_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  and jsonb_typeof(e->'sha256')='string' and e->>'sha256' ~ '^[0-9a-f]{64}$'
  and jsonb_typeof(e->'bytes')='number' and (e->>'bytes')::numeric=trunc((e->>'bytes')::numeric) and (e->>'bytes')::bigint between 1 and 33554432
  and jsonb_typeof(e->'width')='number' and (e->>'width')::numeric=trunc((e->>'width')::numeric) and (e->>'width')::integer between 1 and 2048
  and jsonb_typeof(e->'height')='number' and (e->>'height')::numeric=trunc((e->>'height')::numeric) and (e->>'height')::integer between 1 and 2048
  and jsonb_typeof(e->'bucket')='string' and e->>'bucket' ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'
  and jsonb_typeof(e->'key')='string' and e->>'key'='derivatives/'||old.organization_id||'/'||(e->>'version_id')||'/1/'||(e->>'sha256')||'.jpg',false)
  then raise exception 'finals_checkpoint_invalid' using errcode='23514';end if;
 if not exists(select 1 from public.gallery_release_items where organization_id=old.organization_id and release_id=j.finals_release_id and media_version_id=(e->>'version_id')::uuid)
  or exists(select 1 from jsonb_array_elements(old.finals_package_checkpoints) x where x->>'kind'=e->>'kind' and x->>'version_id'=e->>'version_id')
  then raise exception 'finals_checkpoint_invalid' using errcode='23514';end if;
 return new;
end $$;
create trigger finals_checkpoint_guard before insert or update on public.media_ingest_jobs for each row execute function public.photo_finals_checkpoint_guard();
create function public.photo_finals_package_checkpoint(p_org uuid,p_job uuid,p_lease uuid,p_evidence jsonb) returns void language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; existing jsonb;
begin
 j:=public.photo_finals_package_fence(p_org,p_job,p_lease);
 select value into existing from jsonb_array_elements(j.finals_package_checkpoints) where value->>'kind'=p_evidence->>'kind' and value->>'version_id'=p_evidence->>'version_id';
 if found then
  if existing is distinct from p_evidence then raise exception 'finals_checkpoint_immutable' using errcode='23514';end if;return;
 end if;
 update public.media_ingest_jobs set finals_package_checkpoints=finals_package_checkpoints||jsonb_build_array(p_evidence) where organization_id=p_org and id=p_job;
 perform public.photo_finals_package_fence(p_org,p_job,p_lease);
end $$;

-- Every evidence element is required; NULL never satisfies readiness. Worker drains
-- actual stored bytes first. One transaction publishes both packages AND all derivatives.
create function public.photo_finals_package_finish(p_org uuid,p_job uuid,p_lease uuid,p_evidence jsonb) returns void language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; r public.gallery_releases; e jsonb; i public.gallery_release_items; d public.media_derivatives; p public.media_packages; n integer:=0; key text; h bytea;
begin
 j:=public.photo_finals_package_fence(p_org,p_job,p_lease);
 select * into r from public.gallery_releases where organization_id=p_org and id=j.finals_release_id;
 if jsonb_typeof(p_evidence) is distinct from 'array' or jsonb_array_length(p_evidence)<>2+2*jsonb_array_length(r.manifest->'items') then raise exception 'finals_evidence_incomplete' using errcode='23514';end if;
 for e in select value from jsonb_array_elements(p_evidence) loop
  if not coalesce(jsonb_typeof(e)='object' and e ?& array['kind','sha256','bytes','bucket','key'] and jsonb_typeof(e->'kind')='string'
   and jsonb_typeof(e->'sha256')='string' and e->>'sha256' ~ '^[0-9a-f]{64}$'
   and jsonb_typeof(e->'bytes')='number' and (e->>'bytes')::bigint between 1 and 1100000000
   and jsonb_typeof(e->'bucket')='string' and e->>'bucket' ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'
   and jsonb_typeof(e->'key')='string',false) then raise exception 'finals_evidence_invalid' using errcode='23514';end if;
  h:=decode(e->>'sha256','hex');
  if e->>'kind' in ('full_res_zip','mls_zip') then
   key:='packages/'||p_org||'/'||r.id||'/'||(e->>'kind')||'/'||(e->>'sha256')||'.zip';
   if e->>'key' is distinct from key or not coalesce(jsonb_typeof(e->'entries')='number' and (e->>'entries')::integer=jsonb_array_length(r.manifest->'items'),false) then raise exception 'finals_package_evidence_invalid' using errcode='23514';end if;
   select * into p from public.media_packages where organization_id=p_org and release_id=r.id and package_type=e->>'kind' for update;
   if not found or p.status='ready' then raise exception 'finals_duplicate_evidence' using errcode='23514';end if;
   update public.media_packages set status='building' where organization_id=p_org and id=p.id;
   update public.media_packages set status='ready',bucket_name=e->>'bucket',object_key=key,package_sha256=h,byte_size=(e->>'bytes')::bigint,entry_count=(e->>'entries')::integer,ready_at=clock_timestamp() where organization_id=p_org and id=p.id;
  elsif e->>'kind' in ('gallery','mls') then
   if not coalesce(e ?& array['version_id','width','height'] and jsonb_typeof(e->'version_id')='string' and jsonb_typeof(e->'width')='number' and jsonb_typeof(e->'height')='number'
    and (e->>'width')::integer between 1 and 2048 and (e->>'height')::integer between 1 and 2048 and (e->>'bytes')::bigint<=33554432,false) then raise exception 'finals_derivative_evidence_invalid' using errcode='23514';end if;
   select * into i from public.gallery_release_items where organization_id=p_org and release_id=r.id and media_version_id=(e->>'version_id')::uuid;
   if not found then raise exception 'finals_derivative_evidence_invalid' using errcode='23514';end if;
   key:='derivatives/'||p_org||'/'||i.media_version_id||'/1/'||(e->>'sha256')||'.jpg';
   if e->>'key' is distinct from key then raise exception 'finals_derivative_evidence_invalid' using errcode='23514';end if;
   -- Duplicate evidence is rejected even when a canonical derivative was reused.
   if (select count(*) from jsonb_array_elements(p_evidence) x where x->>'kind'=e->>'kind' and x->>'version_id'=e->>'version_id')<>1 then raise exception 'finals_duplicate_evidence' using errcode='23514';end if;
   select * into d from public.media_derivatives where organization_id=p_org and id=case when e->>'kind'='gallery' then i.display_derivative_id else i.download_derivative_id end for update;
   if d.status='ready' then
    if (d.object_key,d.bucket_name,d.sha256,d.byte_size,d.width_px,d.height_px) is distinct from (key,e->>'bucket',h,(e->>'bytes')::bigint,(e->>'width')::integer,(e->>'height')::integer) then raise exception 'finals_derivative_conflict' using errcode='23514';end if;
   else
    update public.media_derivatives set status='processing' where organization_id=p_org and id=d.id;
    update public.media_derivatives set status='ready',bucket_name=e->>'bucket',object_key=key,sha256=h,byte_size=(e->>'bytes')::bigint,mime_type='image/jpeg',width_px=(e->>'width')::integer,height_px=(e->>'height')::integer,ready_at=clock_timestamp() where organization_id=p_org and id=d.id;
   end if;
  else raise exception 'finals_evidence_invalid' using errcode='23514';end if;n:=n+1;
 end loop;
 if (select count(*) from public.media_packages where organization_id=p_org and release_id=r.id and status='ready')<>2
 or exists(select 1 from public.gallery_release_items ri join public.media_derivatives md on md.organization_id=ri.organization_id and md.id in(ri.display_derivative_id,ri.download_derivative_id) where ri.organization_id=p_org and ri.release_id=r.id and md.status<>'ready') then raise exception 'finals_evidence_incomplete' using errcode='23514';end if;
 -- Rights may expire while encoding. Verify current selected versions once more.
 perform public.photo_finals_release_manifest(p_org,(r.manifest->>'booking_id')::uuid,r.property_id,r.batch_id,r.id,r.revision_number,
  (select jsonb_agg(x->'media_version_id' order by ord) from jsonb_array_elements(r.manifest->'items') with ordinality t(x,ord)));
 perform public.photo_finals_package_fence(p_org,p_job,p_lease);
 perform public.photo_finals_attempt(j,'succeeded');
 update public.media_ingest_jobs set state='review_pending',completed_at=clock_timestamp(),finals_lease_token=null,finals_lease_started_at=null,finals_lease_expires_at=null,finals_worker_id=null where organization_id=p_org and id=p_job;
 update public.gallery_releases set state='ready' where organization_id=p_org and id=r.id;
end $$;

create function public.photo_finals_package_fail(p_org uuid,p_job uuid,p_lease uuid) returns void language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; terminal boolean;
begin
 j:=public.photo_finals_package_fence(p_org,p_job,p_lease);terminal:=j.attempts>=j.max_attempts;
 perform public.photo_finals_attempt(j,case when terminal then 'dead_letter' else 'retryable' end);
 update public.media_ingest_jobs set state=case when terminal then 'dead_letter' else 'retryable' end,completed_at=case when terminal then clock_timestamp() else null end,
 next_attempt_at=clock_timestamp()+interval '10 seconds',last_error_code='finals_package_failed',last_error_at=clock_timestamp(),
 finals_lease_token=null,finals_lease_started_at=null,finals_lease_expires_at=null,finals_worker_id=null where organization_id=p_org and id=p_job;
end $$;
create function public.photo_finals_package_due(p_org uuid,p_booking uuid,p_property uuid) returns jsonb language sql security invoker set search_path='' as $$
 select coalesce(jsonb_agg(id),'[]') from(select j.id from public.media_ingest_jobs j join public.media_batches b on b.organization_id=j.organization_id and b.id=j.batch_id
 where j.organization_id=p_org and j.property_id=p_property and b.booking_id=p_booking and j.finals_release_id is not null and j.completed_at is null
 and j.next_attempt_at<=clock_timestamp() and (j.finals_lease_expires_at is null or j.finals_lease_expires_at<=clock_timestamp()) order by j.next_attempt_at,j.id limit 1) due;
$$;

create function public.photo_finals_ready_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.manifest->>'kind'='finished_jpeg_release.v2' and new.state in ('ready','published') then
  if (select count(*) from public.media_packages where organization_id=new.organization_id and release_id=new.id and status='ready')<>2
   or not exists(select 1 from public.media_ingest_jobs where organization_id=new.organization_id and finals_release_id=new.id and state='review_pending' and completed_at is not null)
   or (select count(*) from public.gallery_release_items where organization_id=new.organization_id and release_id=new.id)<>jsonb_array_length(new.manifest->'items')
   or exists(select 1 from public.gallery_release_items ri left join public.media_derivatives md on md.organization_id=ri.organization_id and md.id=ri.display_derivative_id
    left join public.media_derivatives dl on dl.organization_id=ri.organization_id and dl.id=ri.download_derivative_id
    where ri.organization_id=new.organization_id and ri.release_id=new.id and (md.status is distinct from 'ready' or dl.status is distinct from 'ready'))
   then raise exception 'finals_release_not_complete' using errcode='23514';end if;
 end if;return new;
end $$;
create trigger finals_ready_guard before update on public.gallery_releases for each row execute function public.photo_finals_ready_guard();
revoke all on function public.photo_finals_ready_guard() from public,anon,authenticated;
grant execute on function public.photo_finals_ready_guard() to service_role;

-- All new RPCs are service-only, including helper functions. Forced RLS unchanged.
do $$ declare f record; begin
 for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in
 ('photo_finals_checkpoint_guard','photo_finals_package_checkpoint','photo_finals_identifiers','photo_finals_release_job_guard','photo_finals_release_actor','photo_finals_transform_specs','photo_finals_release_manifest','photo_finals_prepare_release','photo_finals_approve_release','photo_finals_package_claim','photo_finals_package_fence','photo_finals_package_heartbeat','photo_finals_package_finish','photo_finals_package_fail','photo_finals_package_due') loop
 execute format('revoke all on function %s from public,anon,authenticated',f.signature);execute format('grant execute on function %s to service_role',f.signature);
 -- Server-side row/advisory lock waits end before the client's 10-second RPC deadline.
 execute format('alter function %s set lock_timeout to %L',f.signature,'5s');
 end loop;
end $$;

-- ============================================================================
-- End supabase/migrations/20260912160000_photo_finals_packages.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260912200000_photo_finals_application.sql
-- ============================================================================

-- Code-dark application reads. Service-only, current authorization on every call.
-- No public listing placements or browser grants; downloads require a fresh session.
create function public.photo_finals_access(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_operator boolean)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if p_operator is null or not exists(select 1 from public.profiles where organization_id=p_org and id=p_actor and archived_at is null)
 or not exists(select 1 from public.bookings b join public.properties p on p.organization_id=b.organization_id and p.id=b.property_id
  where b.organization_id=p_org and b.id=p_booking and b.property_id=p_property and b.status<>'cancelled'
  and (p_operator or (b.owner_id=p_actor and p.owner_id=p_actor))) then
  raise exception 'finals_access_denied' using errcode='42501';end if;
 if p_operator then perform public.photo_finals_actor(p_org,p_actor);end if;
end $$;

create function public.photo_finals_upload_target(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_job uuid)
returns public.media_ingest_jobs language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs;
begin
 perform public.photo_finals_access(p_org,p_actor,p_booking,p_property,true);
 select jobs.* into j from public.media_ingest_jobs jobs join public.media_batches b on b.organization_id=jobs.organization_id and b.id=jobs.batch_id
 where jobs.organization_id=p_org and jobs.property_id=p_property and b.booking_id=p_booking and jobs.id=p_job
 and jobs.finals_actor_id=p_actor and jobs.finals_version_id is not null and jobs.completed_at is null and jobs.finals_deadline>clock_timestamp();
 if not found then raise exception 'finals_upload_denied' using errcode='42501';end if;
 return j;
end $$;

-- PRIVATE service envelope: never serialize directly to the browser. Latest release
-- wins, including withdrawal/pending: no resurrection of an older release.
create function public.photo_finals_current(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_operator boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.media_batches; r public.gallery_releases; complete boolean:=false; versions jsonb:='[]'; items jsonb:='[]'; packages jsonb:='[]';
begin
 perform public.photo_finals_access(p_org,p_actor,p_booking,p_property,p_operator);
 select * into b from public.media_batches where organization_id=p_org and property_id=p_property and booking_id=p_booking and source_provider='manual_finals' order by created_at desc,id desc limit 1;
 if b.id is null then return jsonb_build_object('batch',null,'release',null,'complete',false,'versions',versions,'items',items,'packages',packages);end if;
 select * into r from public.gallery_releases where organization_id=p_org and batch_id=b.id and property_id=p_property order by revision_number desc limit 1;
 if p_operator then
 select coalesce(jsonb_agg(to_jsonb(v) order by v.created_at,v.id),'[]') into versions from (select * from public.media_versions where organization_id=p_org and batch_id=b.id and property_id=p_property order by created_at,id limit 100) v;
 end if;
 complete:=coalesce(r.state in ('ready','published') and r.withdrawn_at is null and r.approved_at is not null and r.manifest->>'kind'='finished_jpeg_release.v2'
 and (select count(*) from public.media_packages where organization_id=p_org and release_id=r.id and status='ready' and manifest_sha256=r.manifest_sha256)=2
 and exists(select 1 from public.media_ingest_jobs where organization_id=p_org and finals_release_id=r.id and state='review_pending' and completed_at is not null)
 and (select count(*) from public.gallery_release_items where organization_id=p_org and release_id=r.id) between 1 and 100
 and (select count(*) from public.gallery_release_items where organization_id=p_org and release_id=r.id)=jsonb_array_length(r.manifest->'items')
 and not exists(select 1 from public.gallery_release_items i
 left join public.media_versions v on v.organization_id=i.organization_id and v.id=i.media_version_id
 left join public.media_derivatives d on d.organization_id=i.organization_id and d.id=i.display_derivative_id
 left join public.media_derivatives dl on dl.organization_id=i.organization_id and dl.id=i.download_derivative_id
 where i.organization_id=p_org and i.release_id=r.id and (i.approval_state<>'approved' or v.ingest_state is distinct from 'accepted' or d.status is distinct from 'ready' or dl.status is distinct from 'ready'
 or v.rights_effective_at>clock_timestamp() or v.rights_expires_at<=clock_timestamp())),false);
 if complete then
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'position',i.position,'derivative',to_jsonb(d)) order by i.position),'[]') into items
 from public.gallery_release_items i join public.media_derivatives d on d.organization_id=i.organization_id and d.id=i.display_derivative_id where i.organization_id=p_org and i.release_id=r.id;
 select jsonb_agg(to_jsonb(p) order by p.package_type) into packages from public.media_packages p where p.organization_id=p_org and p.release_id=r.id and p.status='ready';
 end if;
 return jsonb_build_object('batch',case when p_operator then to_jsonb(b) else null end,'release',case when r.id is not null and (p_operator or complete) then to_jsonb(r) else null end,'complete',complete,'versions',versions,'items',items,'packages',packages);
end $$;
revoke all on function public.photo_finals_access(uuid,uuid,uuid,uuid,boolean),public.photo_finals_upload_target(uuid,uuid,uuid,uuid,uuid),public.photo_finals_current(uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.photo_finals_access(uuid,uuid,uuid,uuid,boolean),public.photo_finals_upload_target(uuid,uuid,uuid,uuid,uuid),public.photo_finals_current(uuid,uuid,uuid,uuid,boolean) to service_role;

-- ============================================================================
-- End supabase/migrations/20260912200000_photo_finals_application.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260912210000_photo_finals_download_accounting.sql
-- ============================================================================

-- Private, login-authorized proxy accounting. No bearer resolution endpoint.
-- A grant is scoped to one authorized HTTP stream, not continuing access rights.
create function public.photo_finals_download_begin(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_operator boolean,p_package uuid,p_request uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s jsonb; p public.media_packages; g public.download_grants;
begin
 perform public.photo_finals_access(p_org,p_actor,p_booking,p_property,p_operator);
 -- Serialize against new batches and newer review revisions as well as withdrawal.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals:'||p_org,0));
 -- Same release lock as withdrawal and canonical grant insertion.
 select * into p from public.media_packages where organization_id=p_org and id=p_package and property_id=p_property;
 if p.id is null or p_request is null then raise exception 'finals_download_denied' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals-release:'||p_org||':'||p.batch_id,0));
 perform 1 from public.gallery_releases where organization_id=p_org and id=p.release_id for update;
 s:=public.photo_finals_current(p_org,p_actor,p_booking,p_property,p_operator);
 if s->>'complete' is distinct from 'true' or not exists(select 1 from jsonb_array_elements(s->'packages') x where x->>'id'=p_package::text) then
 raise exception 'finals_download_denied' using errcode='42501';end if;
 -- Duplicate begin must never authorize a second stream, even after response loss.
 if exists(select 1 from public.download_events where organization_id=p_org and request_id=p_request) then
 raise exception 'finals_download_already_started' using errcode='42501';end if;
 insert into public.download_grants(organization_id,property_id,batch_id,release_id,package_id,grantee_profile_id,token_key_id,token_hash,expires_at,max_resolutions,resolution_count,created_by)
 values(p_org,p.property_id,p.batch_id,p.release_id,p.id,p_actor,'private-session-v1',pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.gen_random_uuid()::text,'UTF8')),clock_timestamp()+interval '60 seconds',1,1,p_actor) returning * into g;
 insert into public.download_events(organization_id,property_id,batch_id,release_id,package_id,grant_id,event_type,actor_profile_id,request_id)
 values(p_org,p.property_id,p.batch_id,p.release_id,p.id,g.id,'grant_resolved',p_actor,p_request);
 return jsonb_build_object('grantId',g.id,'package',to_jsonb(p));
end $$;

-- Settlement records what the server actually observed, not client receipt.
-- Revocation/expiry/access changes deny successful settlement after bytes drain.
-- Failed settlement remains an unresolved grant_resolved event, never false success.
create function public.photo_finals_download_finish(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_operator boolean,p_grant uuid,p_request uuid,p_completed boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
declare g public.download_grants; s jsonb; completed boolean:=false;
begin
 select * into g from public.download_grants where organization_id=p_org and id=p_grant and property_id=p_property and grantee_profile_id=p_actor for update;
 if g.id is null or p_completed is null or not exists(select 1 from public.download_events where organization_id=p_org and grant_id=g.id and request_id=p_request and event_type='grant_resolved' and actor_profile_id=p_actor)
 then raise exception 'finals_download_denied' using errcode='42501';end if;
 if exists(select 1 from public.download_events where organization_id=p_org and grant_id=g.id and request_id=p_request and event_type in ('controlled_proxy_completed','denied')) then return exists(select 1 from public.download_events where organization_id=p_org and grant_id=g.id and request_id=p_request and event_type='controlled_proxy_completed');end if;
 if p_completed and g.revoked_at is null and g.expires_at>clock_timestamp() then
  begin
   s:=public.photo_finals_current(p_org,p_actor,p_booking,p_property,p_operator);
   completed:=s->>'complete'='true' and s->'release'->>'id'=g.release_id::text;
  exception when insufficient_privilege then completed:=false;end;
 end if;
 insert into public.download_events(organization_id,property_id,batch_id,release_id,package_id,grant_id,event_type,actor_profile_id,request_id)
 values(p_org,g.property_id,g.batch_id,g.release_id,g.package_id,g.id,case when completed then 'controlled_proxy_completed' else 'denied' end,p_actor,p_request);
 update public.download_grants set revoked_at=coalesce(revoked_at,clock_timestamp()) where organization_id=p_org and id=g.id;
 return completed;
end $$;

create function public.photo_finals_download_revoke(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_grant uuid)
returns void language plpgsql security invoker set search_path='' as $$
begin
 perform public.photo_finals_access(p_org,p_actor,p_booking,p_property,true);
 update public.download_grants g set revoked_at=coalesce(g.revoked_at,clock_timestamp())
 where g.organization_id=p_org and g.property_id=p_property and g.id=p_grant
 and exists(select 1 from public.media_batches b where b.organization_id=p_org and b.id=g.batch_id and b.booking_id=p_booking);
 if not found then raise exception 'finals_download_denied' using errcode='42501';end if;
end $$;
revoke all on function public.photo_finals_download_begin(uuid,uuid,uuid,uuid,boolean,uuid,uuid),public.photo_finals_download_finish(uuid,uuid,uuid,uuid,boolean,uuid,uuid,boolean),public.photo_finals_download_revoke(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.photo_finals_download_begin(uuid,uuid,uuid,uuid,boolean,uuid,uuid),public.photo_finals_download_finish(uuid,uuid,uuid,uuid,boolean,uuid,uuid,boolean),public.photo_finals_download_revoke(uuid,uuid,uuid,uuid,uuid) to service_role;

-- ============================================================================
-- End supabase/migrations/20260912210000_photo_finals_download_accounting.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260912220000_photo_finals_recovery.sql
-- ============================================================================

-- Canonical inventory, not browser storage, owns upload identity.
create function public.photo_finals_recover_intent(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_request uuid,p_intent uuid,p_sha256 text,p_bytes bigint)
returns public.media_ingest_jobs language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; latest_batch public.media_batches; request_id uuid;
begin
 perform public.photo_finals_access(p_org,p_actor,p_booking,p_property,true);
 if p_request is null or p_intent is null or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' or p_bytes is null or p_bytes not between 1 and 33554432 then raise exception 'finals_input_invalid' using errcode='22023';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals:'||p_org,0));
 select jobs.* into j from public.media_ingest_jobs jobs join public.media_batches b on b.organization_id=jobs.organization_id and b.id=jobs.batch_id
 where jobs.organization_id=p_org and jobs.property_id=p_property and b.booking_id=p_booking and jobs.finals_actor_id=p_actor and jobs.finals_sha256=decode(p_sha256,'hex') and jobs.finals_byte_size=p_bytes;
 if found then return j;end if;
 -- Only the newest batch can be extended: never resurrect an older abandoned batch.
 select b.* into latest_batch from public.media_batches b
 where b.organization_id=p_org and b.property_id=p_property and b.booking_id=p_booking and b.source_provider='manual_finals'
 order by b.created_at desc,b.id desc limit 1;
 if latest_batch.created_by=p_actor and not exists(select 1 from public.gallery_releases r where r.organization_id=p_org and r.batch_id=latest_batch.id and r.approved_at is not null) then request_id:=latest_batch.provider_job_id::uuid;end if;
 if request_id is null and exists(select 1 from public.media_batches where organization_id=p_org and source_provider='manual_finals' and provider_job_id=p_request::text) then request_id:=pg_catalog.gen_random_uuid();end if;
 return public.photo_finals_create_intent(p_org,p_actor,p_booking,p_property,coalesce(request_id,p_request),p_intent,p_sha256,p_bytes);
end $$;
create function public.photo_finals_inventory(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare inventory jsonb;
begin
 perform public.photo_finals_access(p_org,p_actor,p_booking,p_property,true);
 select coalesce(jsonb_agg(to_jsonb(x)),'[]') into inventory from (
 select j.id as "jobId",b.id as "batchId",j.state,j.finals_deadline as "expiresAt",j.completed_at as "completedAt",j.finals_version_id as "versionId"
 from public.media_ingest_jobs j join public.media_batches b on b.organization_id=j.organization_id and b.id=j.batch_id
 where j.organization_id=p_org and j.property_id=p_property and b.booking_id=p_booking and j.finals_actor_id=p_actor and j.finals_version_id is not null
 order by j.created_at desc,j.id desc limit 101) x;
 -- Explicit bound, never claim an incomplete inventory is complete.
 return jsonb_build_object('items',inventory,'hasMore',jsonb_array_length(inventory)>100);
end $$;
create function public.photo_finals_reconcile_expired(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid)
returns integer language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; settled integer:=0;
begin
 perform public.photo_finals_access(p_org,p_actor,p_booking,p_property,true);
 for j in select jobs.* from public.media_ingest_jobs jobs join public.media_batches b on b.organization_id=jobs.organization_id and b.id=jobs.batch_id
 where jobs.organization_id=p_org and jobs.property_id=p_property and b.booking_id=p_booking and jobs.finals_actor_id=p_actor and jobs.finals_version_id is not null
 and jobs.completed_at is null and jobs.finals_deadline<=clock_timestamp() and jobs.next_attempt_at<=clock_timestamp()
 and (jobs.finals_lease_expires_at is null or jobs.finals_lease_expires_at<=clock_timestamp())
 order by jobs.created_at,jobs.id limit 100 for update of jobs skip locked loop
  perform public.photo_finals_claim(p_org,p_booking,p_property,j.id,'application-reconciliation');
  if exists(select 1 from public.media_ingest_jobs where organization_id=p_org and id=j.id and completed_at is not null and state='dead_letter') then settled:=settled+1;end if;
 end loop;
 return settled;
end $$;
revoke all on function public.photo_finals_reconcile_expired(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.photo_finals_reconcile_expired(uuid,uuid,uuid,uuid) to service_role;
revoke all on function public.photo_finals_recover_intent(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint),public.photo_finals_inventory(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.photo_finals_recover_intent(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint),public.photo_finals_inventory(uuid,uuid,uuid,uuid) to service_role;

-- ============================================================================
-- End supabase/migrations/20260912220000_photo_finals_recovery.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260915120000_photo_finals_resume.sql
-- ============================================================================

-- Code-dark resumable verified downloads. Historical six migrations stay sealed.
-- Canonical binary: PFCHIDX1, three UUIDs, two SHA256s, int64 size,
-- int32 chunk size, int32 count, raw ordered SHA256 vector; all integers big endian.
create function public.photo_finals_index_hash(p_index jsonb) returns text language plpgsql immutable set search_path='' as $$
declare n bigint; c integer; b bytea;
begin
 if not coalesce(jsonb_typeof(p_index)='object' and p_index->'version'='1'::jsonb and p_index->'chunk_size'='131072'::jsonb
 and jsonb_typeof(p_index->'byte_size')='number' and (p_index->>'byte_size')::numeric=trunc((p_index->>'byte_size')::numeric)
 and (p_index->>'byte_size')::bigint between 1 and 1100000000
 and p_index->>'manifest_sha256' ~ '^[0-9a-f]{64}$' and p_index->>'package_sha256' ~ '^[0-9a-f]{64}$'
 and p_index->>'digests' ~ '^[0-9a-f]+$',false) then raise exception 'finals_index_invalid' using errcode='23514';end if;
 perform public.photo_finals_identifiers(p_index->>'organization_id',p_index->>'package_id',p_index->>'release_id');
 n:=(p_index->>'byte_size')::bigint;c:=((n+131071)/131072)::integer;
 if p_index->'chunk_count' is distinct from to_jsonb(c) or length(p_index->>'digests')<>c*64 then raise exception 'finals_index_geometry' using errcode='23514';end if;
 b:=convert_to('PFCHIDX1','UTF8')||uuid_send((p_index->>'organization_id')::uuid)||uuid_send((p_index->>'package_id')::uuid)||uuid_send((p_index->>'release_id')::uuid)
 ||decode(p_index->>'manifest_sha256','hex')||decode(p_index->>'package_sha256','hex')||int8send(n)||int4send(131072)||int4send(c)||decode(p_index->>'digests','hex');
 return encode(sha256(b),'hex');
end $$;
revoke all on function public.photo_finals_index_hash(jsonb) from public,anon,authenticated;
grant execute on function public.photo_finals_index_hash(jsonb) to service_role;

create table public.media_package_chunk_indexes(
 organization_id uuid not null,package_id uuid not null,release_id uuid not null,
 version integer not null check(version=1),manifest_sha256 bytea not null check(octet_length(manifest_sha256)=32),
 package_sha256 bytea not null check(octet_length(package_sha256)=32),byte_size bigint not null check(byte_size between 1 and 1100000000),
 chunk_size integer not null check(chunk_size=131072),chunk_count integer not null check(chunk_count=(byte_size+131071)/131072),
 digests bytea not null check(octet_length(digests)=chunk_count*32),index_sha256 bytea not null check(octet_length(index_sha256)=32),
 primary key(organization_id,package_id),foreign key(organization_id,package_id) references public.media_packages(organization_id,id),
 foreign key(organization_id,release_id) references public.gallery_releases(organization_id,id)
);
alter table public.media_package_chunk_indexes enable row level security;
alter table public.media_package_chunk_indexes force row level security;
revoke all on public.media_package_chunk_indexes from public,anon,authenticated;
grant select,insert on public.media_package_chunk_indexes to service_role;
create function public.photo_finals_index_immutable() returns trigger language plpgsql set search_path='' as $$begin raise exception 'finals_index_immutable' using errcode='23514';end $$;
create trigger finals_index_immutable before update or delete on public.media_package_chunk_indexes for each row execute function public.photo_finals_index_immutable();
create function public.photo_finals_package_index_targets(p_org uuid,p_job uuid,p_lease uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; result jsonb;
begin
 j:=public.photo_finals_package_fence(p_org,p_job,p_lease);
 select jsonb_agg(to_jsonb(p) order by package_type) into result from public.media_packages p where organization_id=p_org and release_id=j.finals_release_id;
 return result;
end $$;
create function public.photo_finals_package_finish_indexed(p_org uuid,p_job uuid,p_lease uuid,p_evidence jsonb,p_indexes jsonb) returns void language plpgsql security invoker set search_path='' as $$
declare j public.media_ingest_jobs; p public.media_packages; i jsonb;
begin
 j:=public.photo_finals_package_fence(p_org,p_job,p_lease);
 if jsonb_typeof(p_indexes) is distinct from 'array' or jsonb_array_length(p_indexes)<>2 then raise exception 'finals_index_pair_required' using errcode='23514';end if;
 -- Calling legacy finish within this transaction keeps all readiness invisible until
 -- both verified indexes are validated and inserted. Any error rolls everything back.
 perform public.photo_finals_package_finish(p_org,p_job,p_lease,p_evidence);
 for i in select value from jsonb_array_elements(p_indexes) loop
  if public.photo_finals_index_hash(i) is distinct from i->>'index_sha256' then raise exception 'finals_index_digest' using errcode='23514';end if;
  select * into p from public.media_packages where organization_id=p_org and id=(i->>'package_id')::uuid and release_id=j.finals_release_id;
  if p.id is null or i->>'organization_id' is distinct from p_org::text or i->>'release_id' is distinct from p.release_id::text
  or i->>'manifest_sha256' is distinct from encode(p.manifest_sha256,'hex') or i->>'package_sha256' is distinct from encode(p.package_sha256,'hex')
  or (i->>'byte_size')::bigint is distinct from p.byte_size then raise exception 'finals_index_binding' using errcode='23514';end if;
  insert into public.media_package_chunk_indexes values(p_org,p.id,p.release_id,1,p.manifest_sha256,p.package_sha256,p.byte_size,131072,(i->>'chunk_count')::integer,decode(i->>'digests','hex'),decode(i->>'index_sha256','hex'));
 end loop;
end $$;
revoke all on function public.photo_finals_index_immutable(),public.photo_finals_package_index_targets(uuid,uuid,uuid),public.photo_finals_package_finish_indexed(uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.photo_finals_index_immutable(),public.photo_finals_package_index_targets(uuid,uuid,uuid),public.photo_finals_package_finish_indexed(uuid,uuid,uuid,jsonb,jsonb) to service_role;

create table public.media_download_transfers(
 organization_id uuid not null,id uuid not null,actor_id uuid not null,booking_id uuid not null,property_id uuid not null,
 package_id uuid not null,session_hash text not null check(session_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null,expires_at timestamptz not null,revoked_at timestamptz,
 primary key(organization_id,id),foreign key(organization_id,package_id) references public.media_package_chunk_indexes(organization_id,package_id),
 check(expires_at=created_at+interval '7 days')
);
alter table public.media_download_transfers enable row level security;
alter table public.media_download_transfers force row level security;
revoke all on public.media_download_transfers from public,anon,authenticated;
grant select,insert,update on public.media_download_transfers to service_role;

-- Every admission and successful handoff uses the same global/batch/release order
-- as creation/withdrawal. SHARE locks fence ordinary authority/rights updates too.
create function public.photo_finals_resume_authority(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_operator boolean,p_package uuid) returns public.media_packages language plpgsql security invoker set search_path='' as $$
declare p public.media_packages;s jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('finals:'||p_org,0));
 select * into p from public.media_packages where organization_id=p_org and id=p_package and property_id=p_property;
 if p.id is null then raise exception 'finals_transfer_denied' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('finals-release:'||p_org||':'||p.batch_id,0));
 perform 1 from public.gallery_releases where organization_id=p_org and id=p.release_id for update;
 perform 1 from public.profiles where organization_id=p_org and id=p_actor for share;
 perform 1 from public.organization_members where organization_id=p_org and profile_id=p_actor for share;
 perform 1 from public.bookings where organization_id=p_org and id=p_booking for share;
 perform 1 from public.properties where organization_id=p_org and id=p_property for share;
 perform 1 from public.media_versions v join public.gallery_release_items i on i.organization_id=v.organization_id and i.media_version_id=v.id where i.organization_id=p_org and i.release_id=p.release_id order by v.id for share of v;
 s:=public.photo_finals_current(p_org,p_actor,p_booking,p_property,p_operator);
 if s->>'complete' is distinct from 'true' or not exists(select 1 from jsonb_array_elements(s->'packages') x where x->>'id'=p_package::text)
 or not exists(select 1 from public.media_package_chunk_indexes where organization_id=p_org and package_id=p_package)
 then raise exception 'finals_transfer_denied' using errcode='42501';end if;
 return p;
end $$;
create function public.photo_finals_resume_index(p_org uuid,p_package uuid) returns jsonb language sql security invoker set search_path='' as $$
 select to_jsonb(i)||jsonb_build_object('manifest_sha256',encode(i.manifest_sha256,'hex'),'package_sha256',encode(i.package_sha256,'hex'),'digests',encode(i.digests,'hex'),'index_sha256',encode(i.index_sha256,'hex')) from public.media_package_chunk_indexes i where organization_id=p_org and package_id=p_package;
$$;
create function public.photo_finals_transfer_status(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_operator boolean,p_session text,p_transfer uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare t public.media_download_transfers;p public.media_packages;
begin
 perform pg_advisory_xact_lock(hashtextextended('finals:'||p_org,0));
 select * into t from public.media_download_transfers where organization_id=p_org and id=p_transfer;
 if t.id is null or t.actor_id is distinct from p_actor or t.booking_id is distinct from p_booking or t.property_id is distinct from p_property
 or t.session_hash is distinct from p_session or t.expires_at<=clock_timestamp() or t.revoked_at is not null then raise exception 'finals_transfer_denied' using errcode='42501';end if;
 p:=public.photo_finals_resume_authority(p_org,p_actor,p_booking,p_property,p_operator,t.package_id);
 return jsonb_build_object('transfer',to_jsonb(t),'package',to_jsonb(p),'index',public.photo_finals_resume_index(p_org,t.package_id),'coverage',(select coalesce(jsonb_agg(chunk_index order by chunk_index),'[]') from (select distinct chunk_index from public.media_download_attempts where organization_id=p_org and transfer_id=p_transfer and completed) covered));
end $$;
create function public.photo_finals_transfer_begin(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_operator boolean,p_session text,p_package uuid,p_transfer uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare t public.media_download_transfers;stamp timestamptz:=clock_timestamp();
begin
 if p_session is null or p_session !~ '^[0-9a-f]{64}$' or p_transfer is null then raise exception 'finals_transfer_denied' using errcode='42501';end if;
 perform public.photo_finals_resume_authority(p_org,p_actor,p_booking,p_property,p_operator,p_package);
 select * into t from public.media_download_transfers where organization_id=p_org and id=p_transfer;
 if t.id is not null then
  if t.package_id is distinct from p_package then raise exception 'finals_transfer_denied' using errcode='42501';end if;
  return public.photo_finals_transfer_status(p_org,p_actor,p_booking,p_property,p_operator,p_session,p_transfer);
 end if;
 if (select count(*) from public.media_download_transfers where organization_id=p_org and actor_id=p_actor and package_id=p_package)>=8 then raise exception 'finals_transfer_limit' using errcode='54000';end if;
 insert into public.media_download_transfers values(p_org,p_transfer,p_actor,p_booking,p_property,p_package,p_session,stamp,stamp+interval '7 days',null);
 return public.photo_finals_transfer_status(p_org,p_actor,p_booking,p_property,p_operator,p_session,p_transfer);
end $$;
create function public.photo_finals_transfer_resume(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_operator boolean,p_session text,p_transfer uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare t public.media_download_transfers;
begin
 perform pg_advisory_xact_lock(hashtextextended('finals:'||p_org,0));
 select * into t from public.media_download_transfers where organization_id=p_org and id=p_transfer;
 if t.id is null or t.actor_id is distinct from p_actor or t.booking_id is distinct from p_booking or t.property_id is distinct from p_property
 or p_session is null or p_session !~ '^[0-9a-f]{64}$' or t.expires_at<=clock_timestamp() or t.revoked_at is not null then raise exception 'finals_transfer_denied' using errcode='42501';end if;
 perform public.photo_finals_resume_authority(p_org,p_actor,p_booking,p_property,p_operator,t.package_id);
 update public.media_download_transfers set session_hash=p_session where organization_id=p_org and id=p_transfer;
 return public.photo_finals_transfer_status(p_org,p_actor,p_booking,p_property,p_operator,p_session,p_transfer);
end $$;
create table public.media_download_attempts(
 organization_id uuid not null,id uuid not null default gen_random_uuid(),transfer_id uuid not null,actor_id uuid not null,package_id uuid not null,
 session_hash text not null,request_id uuid not null,chunk_index integer not null check(chunk_index>=0),
 reserved_bytes integer not null check(reserved_bytes between 1 and 131072),emitted_bytes integer not null default 0 check(emitted_bytes between 0 and reserved_bytes),
 created_at timestamptz not null,expires_at timestamptz not null,settled_at timestamptz,completed boolean,
 primary key(organization_id,id),unique(organization_id,request_id),foreign key(organization_id,transfer_id) references public.media_download_transfers(organization_id,id),
 foreign key(organization_id,package_id) references public.media_package_chunk_indexes(organization_id,package_id),check(expires_at=created_at+interval '90 seconds'),
 check((settled_at is null)=(completed is null))
);
create index finals_attempt_budget_lookup on public.media_download_attempts(organization_id,actor_id,package_id,chunk_index);
alter table public.media_download_attempts enable row level security;
alter table public.media_download_attempts force row level security;
revoke all on public.media_download_attempts from public,anon,authenticated;
grant select,insert,update on public.media_download_attempts to service_role;
create function public.photo_finals_chunk_begin(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_operator boolean,p_session text,p_transfer uuid,p_chunk integer,p_request uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s jsonb;t public.media_download_transfers;i public.media_package_chunk_indexes;a public.media_download_attempts;n integer;stamp timestamptz;
begin
 s:=public.photo_finals_transfer_status(p_org,p_actor,p_booking,p_property,p_operator,p_session,p_transfer);
 select * into t from public.media_download_transfers where organization_id=p_org and id=p_transfer;
 select * into i from public.media_package_chunk_indexes where organization_id=p_org and package_id=t.package_id;
 if p_chunk is null or p_chunk<0 or p_chunk>=i.chunk_count or p_request is null then raise exception 'finals_attempt_invalid' using errcode='22023';end if;
 if exists(select 1 from public.media_download_attempts where organization_id=p_org and request_id=p_request)
 or exists(select 1 from public.media_download_attempts where organization_id=p_org and transfer_id=p_transfer and settled_at is null and expires_at>clock_timestamp()) then raise exception 'finals_attempt_already_started' using errcode='42501';end if;
 n:=least(131072,i.byte_size-p_chunk::bigint*131072)::integer;
 if (select count(*) from public.media_download_attempts where organization_id=p_org and actor_id=p_actor and package_id=t.package_id and chunk_index=p_chunk)>=4
 or (select coalesce(sum(reserved_bytes),0) from public.media_download_attempts where organization_id=p_org and actor_id=p_actor and package_id=t.package_id)+n>i.byte_size*4
 then raise exception 'finals_attempt_budget' using errcode='54000';end if;
 stamp:=clock_timestamp();
 insert into public.media_download_attempts(organization_id,transfer_id,actor_id,package_id,session_hash,request_id,chunk_index,reserved_bytes,created_at,expires_at)
 values(p_org,p_transfer,p_actor,t.package_id,p_session,p_request,p_chunk,n,stamp,stamp+interval '90 seconds') returning * into a;
 return jsonb_build_object('attempt',to_jsonb(a),'package',s->'package','index',s->'index','chunkSha256',encode(substring(i.digests from p_chunk*32+1 for 32),'hex'),'offset',p_chunk::bigint*131072,'length',n);
end $$;
create function public.photo_finals_chunk_finish(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_operator boolean,p_session text,p_transfer uuid,p_attempt uuid,p_completed boolean,p_emitted_bytes integer) returns boolean language plpgsql security invoker set search_path='' as $$
declare a public.media_download_attempts;t public.media_download_transfers;ok boolean:=false;
begin
 perform pg_advisory_xact_lock(hashtextextended('finals:'||p_org,0));
 select * into t from public.media_download_transfers where organization_id=p_org and id=p_transfer;
 select * into a from public.media_download_attempts where organization_id=p_org and id=p_attempt and transfer_id=p_transfer for update;
 if a.id is null or t.id is null or t.actor_id is distinct from p_actor or t.booking_id is distinct from p_booking or t.property_id is distinct from p_property
 or t.session_hash is distinct from p_session or a.session_hash is distinct from p_session or p_completed is null
 or p_emitted_bytes is null or p_emitted_bytes<0 or p_emitted_bytes>a.reserved_bytes then raise exception 'finals_attempt_denied' using errcode='42501';end if;
 if p_completed then
  -- Replayed true is not an enduring dispatch grant. It requires fresh authority
  -- and original expiry, even though the committed ledger remains immutable.
  perform public.photo_finals_transfer_status(p_org,p_actor,p_booking,p_property,p_operator,p_session,p_transfer);
  ok:=a.expires_at>clock_timestamp();
 end if;
 if a.settled_at is not null then return a.completed and ok;end if;
 update public.media_download_attempts set settled_at=clock_timestamp(),completed=ok,emitted_bytes=p_emitted_bytes where organization_id=p_org and id=p_attempt;
 return ok;
end $$;

do $$ declare f record;begin for f in select oid::regprocedure signature from pg_proc where pronamespace='public'::regnamespace and proname in('photo_finals_chunk_begin','photo_finals_chunk_finish','photo_finals_resume_authority','photo_finals_resume_index','photo_finals_transfer_begin','photo_finals_transfer_status','photo_finals_transfer_resume') loop
 execute format('revoke all on function %s from public,anon,authenticated',f.signature);execute format('grant execute on function %s to service_role',f.signature);execute format('alter function %s set lock_timeout=%L',f.signature,'5s');end loop;end $$;

-- ============================================================================
-- End supabase/migrations/20260915120000_photo_finals_resume.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260930185645_public_booking_property_identity.sql
-- ============================================================================

-- Match the complete supplied property identity for NEW bookings.
-- No historical property/bookings are relinked or deduplicated. Keep catalog
-- wrappers, request replays, pricing/duration, and creation jobs unchanged.
-- Retain the broader street/owner advisory key shared with admin booking writes.
create or replace function public.create_public_booking_with_jobs_catalog_v1(
  p_request_id uuid,
  p_organization_id uuid,
  p_owner_id uuid,
  p_street_address text,
  p_city text,
  p_postal_code text,
  p_unit_number text,
  p_scheduled_at timestamptz,
  p_square_footage integer,
  p_is_vacant text,
  p_include_basement boolean,
  p_client_notes text,
  p_service_item_ids uuid[],
  p_add_on_item_ids uuid[],
  p_admin_notification_email text default null,
  p_app_url text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  existing_booking record;
  has_existing_booking boolean := false;
  new_property_id uuid;
  new_booking_id uuid;
  scheduled_ends_at timestamptz;
  total_duration_minutes integer;
  service_slugs text[];
  add_on_slugs text[];
  has_video boolean;
  request_fingerprint text;
  invoice_timing text;
  job_payload jsonb;
begin
  if p_request_id is null or p_organization_id is null or p_owner_id is null then
    raise exception 'Required public booking identity is missing'
      using errcode = 'PB003';
  end if;

  -- Resolve the durable request identity before mutable catalog and schedule
  -- validation. Active tenant membership is still required before returning a
  -- committed replay, and the normalized fingerprint rejects changed input.
  request_fingerprint := pg_catalog.md5(pg_catalog.concat_ws(
    E'\x1f',
    p_owner_id::text,
    pg_catalog.lower(pg_catalog.btrim(p_street_address)),
    pg_catalog.lower(pg_catalog.btrim(coalesce(p_city, ''))),
    pg_catalog.upper(pg_catalog.btrim(coalesce(p_postal_code, ''))),
    pg_catalog.btrim(coalesce(p_unit_number, '')),
    coalesce(p_scheduled_at::text, ''),
    coalesce(p_square_footage::text, ''),
    coalesce(p_is_vacant, ''),
    coalesce(p_include_basement::text, ''),
    coalesce(p_client_notes, ''),
    coalesce((
      select pg_catalog.string_agg(item_id::text, ',' order by item_id)
      from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
    ), ''),
    coalesce((
      select pg_catalog.string_agg(item_id::text, ',' order by item_id)
      from pg_catalog.unnest(coalesce(p_add_on_item_ids, '{}'::uuid[])) item_id
    ), '')
  ));

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'public-booking-request:' || p_organization_id::text || ':' || p_request_id::text,
      0
    )
  );

  select b.id, b.property_id, b.scheduled_ends_at, b.public_request_fingerprint
    into existing_booking
  from public.bookings b
  where b.organization_id = p_organization_id
    and b.public_request_id = p_request_id
  limit 1;

  has_existing_booking := found;

  -- Service-role invocation is not authority by itself. Only an active realtor
  -- with an ordinary member relationship in this exact tenant may own a public
  -- booking. Company owner/admin identities remain forbidden booking owners.
  perform 1
  from public.profiles p
  join public.organization_members om
    on om.profile_id = p.id
   and om.organization_id = p.organization_id
  where p.id = p_owner_id
    and p.organization_id = p_organization_id
    and p.role = 'realtor'
    and p.archived_at is null
    and om.organization_id = p_organization_id
    and om.role = 'member'
  for update of p;

  if not found then
    raise exception 'Active tenant realtor membership required'
      using errcode = 'PB001';
  end if;

  if has_existing_booking then
    if existing_booking.public_request_fingerprint is distinct from request_fingerprint then
      raise exception 'Public booking request was already used with different data'
        using errcode = 'PB004';
    end if;
    return pg_catalog.jsonb_build_object(
      'booking_id', existing_booking.id,
      'property_id', existing_booking.property_id,
      'scheduled_ends_at', existing_booking.scheduled_ends_at,
      'replayed', true
    );
  end if;

  if nullif(pg_catalog.btrim(p_street_address), '') is null
     or p_scheduled_at is null
     or p_scheduled_at <= pg_catalog.now()
     or p_square_footage is not null and p_square_footage < 0
     or p_is_vacant is not null
        and p_is_vacant not in ('vacant', 'occupied', 'partial') then
    raise exception 'Malformed public booking input'
      using errcode = 'PB003';
  end if;

  if pg_catalog.cardinality(coalesce(p_service_item_ids, '{}'::uuid[])) = 0
     or (
       select pg_catalog.count(distinct item_id)
       from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
     ) <> pg_catalog.cardinality(coalesce(p_service_item_ids, '{}'::uuid[]))
     or (
       select pg_catalog.count(distinct item_id)
       from pg_catalog.unnest(coalesce(p_add_on_item_ids, '{}'::uuid[])) item_id
     ) <> pg_catalog.cardinality(coalesce(p_add_on_item_ids, '{}'::uuid[]))
     or exists (
       select 1
       from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
       left join public.catalog_items catalog
         on catalog.id = item_id
        and catalog.organization_id = p_organization_id
        and catalog.active = true
        and catalog.kind in ('bundle', 'a_la_carte')
       where catalog.id is null
     )
     or exists (
       select 1
       from pg_catalog.unnest(coalesce(p_add_on_item_ids, '{}'::uuid[])) item_id
       left join public.catalog_items catalog
         on catalog.id = item_id
        and catalog.organization_id = p_organization_id
        and catalog.active = true
        and catalog.kind = 'addon'
       where catalog.id is null
     )
     or exists (
       select 1
       from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
       where item_id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
     )
     or (
       select pg_catalog.count(*)
       from public.catalog_items catalog
       where catalog.id = any(coalesce(p_service_item_ids, '{}'::uuid[]))
         and catalog.organization_id = p_organization_id
         and catalog.active = true
         and catalog.kind = 'bundle'
     ) > 1 then
    raise exception 'Invalid tenant catalog selection'
      using errcode = 'PB002';
  end if;

  select coalesce(pg_catalog.bool_or(catalog.is_video), false)
    into has_video
  from public.catalog_items catalog
  where catalog.id = any(p_service_item_ids)
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  if not has_video and exists (
    select 1
    from public.catalog_items catalog
    where catalog.id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
      and catalog.organization_id = p_organization_id
      and catalog.active = true
      and catalog.require_has_video = true
  ) then
    raise exception 'Selected add-on requires a video service'
      using errcode = 'PB002';
  end if;

  select pg_catalog.array_agg(
    catalog.slug order by pg_catalog.array_position(p_service_item_ids, catalog.id)
  )
  into service_slugs
  from public.catalog_items catalog
  where catalog.id = any(p_service_item_ids)
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  select greatest(coalesce(pg_catalog.sum(catalog.duration_minutes), 0), 60)
  into total_duration_minutes
  from public.catalog_items catalog
  where catalog.id = any(
      p_service_item_ids || coalesce(p_add_on_item_ids, '{}'::uuid[])
    )
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  select coalesce(
    pg_catalog.array_agg(
      catalog.slug order by pg_catalog.array_position(p_add_on_item_ids, catalog.id)
    ),
    '{}'::text[]
  )
  into add_on_slugs
  from public.catalog_items catalog
  where catalog.id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  scheduled_ends_at := p_scheduled_at
    + pg_catalog.make_interval(mins => total_duration_minutes);

  -- Serialize normalized property reuse without imposing a risky unique index on
  -- historical address data.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      p_organization_id::text || ':' || p_owner_id::text || ':' ||
      pg_catalog.lower(pg_catalog.btrim(p_street_address)),
      1
    )
  );

  select property.id
    into new_property_id
  from public.properties property
  where property.organization_id = p_organization_id
    and property.owner_id = p_owner_id
    and pg_catalog.lower(pg_catalog.btrim(property.street_address)) =
        pg_catalog.lower(pg_catalog.btrim(p_street_address))
    and pg_catalog.lower(pg_catalog.btrim(coalesce(property.city, ''))) =
        pg_catalog.lower(pg_catalog.btrim(coalesce(p_city, '')))
    and pg_catalog.upper(pg_catalog.regexp_replace(coalesce(property.postal_code, ''), '\s', '', 'g')) =
        pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_postal_code, ''), '\s', '', 'g'))
  order by property.created_at asc, property.id asc
  limit 1
  for update;

  if new_property_id is null then
    insert into public.properties (
      organization_id,
      owner_id,
      street_address,
      city,
      postal_code
    ) values (
      p_organization_id,
      p_owner_id,
      pg_catalog.btrim(p_street_address),
      nullif(pg_catalog.btrim(p_city), ''),
      nullif(pg_catalog.btrim(p_postal_code), '')
    )
    returning id into new_property_id;
  end if;

  insert into public.bookings (
    organization_id,
    property_id,
    owner_id,
    public_request_id,
    public_request_fingerprint,
    status,
    scheduled_at,
    scheduled_ends_at,
    allow_schedule_overlap,
    services,
    add_ons,
    client_notes,
    unit_number,
    square_footage,
    is_vacant,
    include_basement
  ) values (
    p_organization_id,
    new_property_id,
    p_owner_id,
    p_request_id,
    request_fingerprint,
    'confirmed',
    p_scheduled_at,
    scheduled_ends_at,
    false,
    service_slugs,
    add_on_slugs,
    nullif(p_client_notes, ''),
    nullif(pg_catalog.btrim(p_unit_number), ''),
    p_square_footage,
    p_is_vacant,
    p_include_basement
  )
  returning id into new_booking_id;

  insert into public.booking_line_items (
    booking_id,
    catalog_item_id,
    item_name,
    item_slug,
    item_kind,
    quantity,
    unit_price_cents,
    unit_duration_minutes
  )
  select
    new_booking_id,
    catalog.id,
    catalog.name,
    catalog.slug,
    catalog.kind::text,
    1,
    catalog.price_cents + case
      when catalog.sqft_pricing_enabled
       and catalog.included_sqft is not null
       and catalog.included_sqft > 0
       and catalog.overage_increment_sqft is not null
       and catalog.overage_increment_sqft > 0
       and catalog.overage_price_cents is not null
       and catalog.overage_price_cents > 0
       and p_square_footage is not null
       and p_square_footage > catalog.included_sqft
      then pg_catalog.ceil(
        (p_square_footage - catalog.included_sqft)::numeric
        / catalog.overage_increment_sqft
      )::integer * catalog.overage_price_cents
      else 0
    end,
    catalog.duration_minutes
  from public.catalog_items catalog
  where catalog.organization_id = p_organization_id
    and catalog.active = true
    and catalog.id = any(
      p_service_item_ids || coalesce(p_add_on_item_ids, '{}'::uuid[])
    );

  if (select pg_catalog.count(*)
      from public.booking_line_items line
      where line.booking_id = new_booking_id)
      <> pg_catalog.cardinality(
        p_service_item_ids || coalesce(p_add_on_item_ids, '{}'::uuid[])
      ) then
    raise exception 'Booking line item snapshot count mismatch'
      using errcode = 'PB002';
  end if;

  select
    organization.invoice_timing,
    pg_catalog.jsonb_build_object(
      'schema_version', 1,
      'booking_id', new_booking_id,
      'organization_id', p_organization_id,
      'public_request_id', p_request_id,
      'app_url', coalesce(nullif(pg_catalog.btrim(p_app_url), ''), ''),
      'organization', pg_catalog.jsonb_build_object(
        'name', organization.name,
        'from_name', coalesce(nullif(organization.email_from_name, ''), organization.name),
        'reply_to_email', coalesce(
          nullif(organization.reply_to_email, ''),
          nullif(organization.admin_notification_email, ''),
          nullif(pg_catalog.btrim(p_admin_notification_email), '')
        ),
        'admin_notification_email', coalesce(
          nullif(organization.admin_notification_email, ''),
          nullif(pg_catalog.btrim(p_admin_notification_email), '')
        )
      ),
      'realtor', pg_catalog.jsonb_build_object(
        'id', profile.id,
        'email', profile.email,
        'full_name', coalesce(nullif(profile.full_name, ''), profile.email),
        'phone', profile.phone,
        'brokerage', profile.brokerage,
        'delivery_cc_emails', coalesce(profile.delivery_cc_emails, '{}'::text[])
      ),
      'property', pg_catalog.jsonb_build_object(
        'street_address', p_street_address,
        'city', nullif(p_city, ''),
        'postal_code', nullif(p_postal_code, ''),
        'unit_number', nullif(pg_catalog.btrim(p_unit_number), '')
      ),
      'booking', pg_catalog.jsonb_build_object(
        'scheduled_at', p_scheduled_at,
        'scheduled_ends_at', scheduled_ends_at,
        'square_footage', p_square_footage,
        'is_vacant', p_is_vacant,
        'include_basement', p_include_basement,
        'client_notes', coalesce(p_client_notes, '')
      ),
      'line_items', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'catalog_item_id', line.catalog_item_id,
            'name', line.item_name,
            'slug', line.item_slug,
            'kind', line.item_kind,
            'quantity', line.quantity,
            'unit_price_cents', line.unit_price_cents,
            'unit_duration_minutes', line.unit_duration_minutes
          ) order by
            case
              when line.item_kind = 'addon' then
                pg_catalog.cardinality(p_service_item_ids)
                + pg_catalog.array_position(p_add_on_item_ids, line.catalog_item_id)
              else pg_catalog.array_position(p_service_item_ids, line.catalog_item_id)
            end
        )
        from public.booking_line_items line
        where line.booking_id = new_booking_id
      ), '[]'::jsonb)
    )
    into invoice_timing, job_payload
  from public.organizations organization
  join public.profiles profile
    on profile.id = p_owner_id
   and profile.organization_id = organization.id
  where organization.id = p_organization_id;

  if job_payload is null then
    raise exception 'Unable to derive immutable integration payload'
      using errcode = 'PB001';
  end if;

  insert into public.integration_jobs (
    organization_id,
    booking_id,
    job_type,
    idempotency_key,
    payload
  )
  select
    p_organization_id,
    new_booking_id,
    job.job_type,
    'booking:' || new_booking_id::text || ':' || job.job_type || ':v1',
    job_payload
  from (
    values
      ('quickbooks.invoice.create'::text),
      ('google_calendar.event.create'::text),
      ('email.booking.confirmation'::text),
      ('email.admin.new_booking'::text),
      ('push.admin.new_booking'::text)
  ) as job(job_type)
  where job.job_type <> 'quickbooks.invoice.create'
     or invoice_timing = 'at_booking';

  return pg_catalog.jsonb_build_object(
    'booking_id', new_booking_id,
    'property_id', new_property_id,
    'scheduled_ends_at', scheduled_ends_at,
    'replayed', false
  );
end;
$$;

revoke all on function public.create_public_booking_with_jobs_catalog_v1(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) from public, anon, authenticated;
grant execute on function public.create_public_booking_with_jobs_catalog_v1(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) to service_role;

-- ============================================================================
-- End supabase/migrations/20260930185645_public_booking_property_identity.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260930185759_booking_lifecycle_notices.sql
-- ============================================================================

-- Only new authorized lifecycle changes enqueue notices. No historical backfill.
create table public.booking_lifecycle_notices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  booking_id uuid not null,
  lifecycle_version bigint not null,
  event text not null check (event in ('rescheduled', 'cancelled')),
  recipient text not null check (recipient in ('realtor', 'admin')),
  scheduled_at timestamptz,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'retryable', 'completed', 'superseded', 'dead_letter')),
  attempt_count integer not null default 0,
  first_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  provider_id text,
  error_code text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  foreign key (organization_id, booking_id)
    references public.bookings(organization_id, id) on delete cascade,
  unique (organization_id, booking_id, lifecycle_version, recipient)
);
create index booking_lifecycle_notices_due_idx
  on public.booking_lifecycle_notices(next_attempt_at, created_at)
  where status in ('pending', 'retryable', 'processing');
create index booking_lifecycle_notices_booking_idx
  on public.booking_lifecycle_notices(organization_id, booking_id, created_at desc);
alter table public.booking_lifecycle_notices enable row level security;
revoke all on public.booking_lifecycle_notices from public, anon, authenticated;
grant select, insert, update, delete on public.booking_lifecycle_notices to service_role;

-- Keep each provider request immutable, including its recipient and body.
create function public.protect_booking_lifecycle_notice_payload()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if (new.id, new.organization_id, new.booking_id, new.lifecycle_version,
      new.event, new.recipient, new.scheduled_at, new.payload, new.created_at)
     is distinct from
     (old.id, old.organization_id, old.booking_id, old.lifecycle_version,
      old.event, old.recipient, old.scheduled_at, old.payload, old.created_at) then
    raise exception 'Lifecycle notice identity and payload are immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger booking_lifecycle_notice_immutable
  before update on public.booking_lifecycle_notices
  for each row execute function public.protect_booking_lifecycle_notice_payload();

-- Callers authorize the signed manage token or authenticated admin/realtor first.
-- The RPC rechecks tenant, version and transition while holding the booking lock.
-- A failed enqueue rolls back the booking update; a stale retry never duplicates it.
create function public.change_booking_with_lifecycle_notices(
  p_organization_id uuid, p_booking_id uuid, p_expected_version bigint,
  p_event text, p_initiator text, p_notices jsonb,
  p_scheduled_at timestamptz default null, p_scheduled_ends_at timestamptz default null
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  b public.bookings%rowtype;
  notice jsonb;
  notice_ids jsonb := '[]'::jsonb;
  notice_id uuid;
  seen_recipients text[] := '{}'::text[];
begin
  if p_event not in ('rescheduled', 'cancelled') or p_event is null
     or p_initiator not in ('admin', 'realtor') or p_initiator is null
     or p_expected_version is null
     or p_notices is null or jsonb_typeof(p_notices) <> 'array'
     or jsonb_array_length(p_notices) > 2 then
    raise exception 'Invalid lifecycle change' using errcode = 'PB003';
  end if;
  select * into b from public.bookings
    where id = p_booking_id and organization_id = p_organization_id for update;
  if not found or b.lifecycle_version <> p_expected_version then
    raise exception 'Booking changed; refresh before retrying' using errcode = 'PB004';
  end if;
  if b.status not in ('requested', 'confirmed') and not
     (p_event = 'cancelled' and p_initiator = 'admin' and b.status in ('shot', 'editing')) then
    raise exception 'Booking cannot be changed from this status' using errcode = 'PB003';
  end if;
  if p_event = 'rescheduled' then
    if p_initiator <> 'realtor' or b.scheduled_at is null or b.scheduled_at <= now()
       or p_scheduled_at is null or p_scheduled_at <= now()
       or p_scheduled_ends_at is distinct from p_scheduled_at + make_interval(mins => greatest(
         coalesce(round(extract(epoch from (b.scheduled_ends_at - b.scheduled_at)) / 60)::integer, 60), 60
       )) then
      raise exception 'Invalid reschedule time or duration' using errcode = 'PB003';
    end if;
    update public.bookings set scheduled_at = p_scheduled_at,
      scheduled_ends_at = p_scheduled_ends_at, allow_schedule_overlap = false
      where id = b.id and organization_id = b.organization_id returning * into b;
    -- Existing effect-generation bookkeeping can increment lifecycle_version.
    -- Finish it before snapshotting the notice version, as the admin aggregate
    -- does; the deferred trigger then observes the same payload and is a no-op.
    perform public.refresh_booking_effects(b.organization_id, b.id);
    select * into b from public.bookings
      where id = p_booking_id and organization_id = p_organization_id;
  else
    -- Calendar linkage remains until the canonical Calendar service confirms deletion.
    update public.bookings set status = 'cancelled'
      where id = b.id and organization_id = b.organization_id returning * into b;
  end if;

  for notice in select value from jsonb_array_elements(p_notices) loop
    if jsonb_typeof(notice) <> 'object'
       or coalesce(notice->>'recipient', '') not in ('realtor', 'admin')
       or notice->>'recipient' = any(seen_recipients)
       or jsonb_typeof(notice->'payload') is distinct from 'object'
       or coalesce(length(notice#>>'{payload,subject}'), 0) not between 1 and 998
       or coalesce(length(notice#>>'{payload,html}'), 0) not between 1 and 50000
       or coalesce(length(notice#>>'{payload,to}'), 0) > 320
       or (p_event = 'cancelled' and p_initiator = 'admin' and notice->>'recipient' <> 'realtor') then
      raise exception 'Invalid lifecycle notice' using errcode = 'PB003';
    end if;
    seen_recipients := array_append(seen_recipients, notice->>'recipient');
    if notice->>'recipient' = 'realtor' and b.suppress_realtor_notifications then
      continue;
    end if;
    insert into public.booking_lifecycle_notices(
      organization_id, booking_id, lifecycle_version, event, recipient,
      scheduled_at, payload, status, error_code
    ) values (
      b.organization_id, b.id, b.lifecycle_version, p_event, notice->>'recipient',
      b.scheduled_at, notice->'payload',
      case when nullif(btrim(notice#>>'{payload,to}'), '') is null then 'dead_letter' else 'pending' end,
      case when nullif(btrim(notice#>>'{payload,to}'), '') is null then 'missing_recipient' else null end
    ) returning id into notice_id;
    notice_ids := notice_ids || jsonb_build_array(notice_id);
  end loop;
  if (p_initiator = 'realtor' and not ('admin' = any(seen_recipients)))
     or (not b.suppress_realtor_notifications and
       (p_event = 'rescheduled' or p_initiator = 'admin') and not ('realtor' = any(seen_recipients))) then
    raise exception 'Required lifecycle notice is missing' using errcode = 'PB003';
  end if;
  return jsonb_build_object('booking_id', b.id, 'lifecycle_version', b.lifecycle_version,
    'notice_ids', notice_ids);
end;
$$;

-- Lease at most two sends at once. Expired attempts keep the SAME provider key.
-- After 23 hours, stop automatic retries rather than risk a duplicate outside
-- Resend's 24-hour idempotency window. No historical replay/requeue endpoint.
create function public.claim_booking_lifecycle_notices(
  p_not_before timestamptz, p_organization_id uuid default null,
  p_booking_id uuid default null, p_limit integer default 2
)
returns setof public.booking_lifecycle_notices
language plpgsql security invoker set search_path = '' as $$
declare
  job public.booking_lifecycle_notices%rowtype;
  b public.bookings%rowtype;
  claimed integer := 0;
begin
  if p_not_before is null or p_limit not between 1 and 2 or p_limit is null
     or (p_booking_id is not null and p_organization_id is null) then
    raise exception 'Invalid dispatch scope' using errcode = 'PB003';
  end if;
  for job in select n.* from public.booking_lifecycle_notices n
    where n.created_at >= p_not_before
      and (p_organization_id is null or n.organization_id = p_organization_id)
      and (p_booking_id is null or n.booking_id = p_booking_id)
      and ((n.status in ('pending', 'retryable') and n.next_attempt_at <= now())
        or (n.status = 'processing' and n.lease_expires_at < now()))
    order by n.next_attempt_at, n.created_at, n.id
    limit 50 for update skip locked
  loop
    select * into b from public.bookings
      where id = job.booking_id and organization_id = job.organization_id;
    if not found or (job.recipient = 'realtor' and b.suppress_realtor_notifications)
       or (job.event = 'rescheduled' and (b.status = 'cancelled' or
           b.scheduled_at is distinct from job.scheduled_at or exists (
             select 1 from public.booking_lifecycle_notices newer
             where newer.organization_id = job.organization_id and newer.booking_id = job.booking_id
               and newer.lifecycle_version > job.lifecycle_version
           ))) then
      update public.booking_lifecycle_notices set status = 'superseded',
        lease_token = null, lease_expires_at = null, completed_at = now()
        where id = job.id;
      continue;
    end if;
    if job.first_attempt_at <= now() - interval '23 hours' or job.attempt_count >= 8 then
      update public.booking_lifecycle_notices set status = 'dead_letter',
        error_code = 'delivery_unconfirmed', lease_token = null,
        lease_expires_at = null, completed_at = now() where id = job.id;
      continue;
    end if;
    update public.booking_lifecycle_notices set status = 'processing',
      attempt_count = attempt_count + 1, first_attempt_at = coalesce(first_attempt_at, now()),
      lease_token = gen_random_uuid(), lease_expires_at = now() + interval '90 seconds'
      where id = job.id returning * into job;
    return next job;
    claimed := claimed + 1;
    exit when claimed >= p_limit;
  end loop;
end;
$$;

create function public.finish_booking_lifecycle_notice(
  p_organization_id uuid, p_id uuid, p_lease_token uuid,
  p_provider_id text, p_error_code text
)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare changed uuid;
begin
  if nullif(p_provider_id, '') is null and (p_error_code is null or p_error_code not in
    ('provider_unavailable', 'provider_rejected', 'delivery_unconfirmed')) then
    raise exception 'Invalid delivery outcome' using errcode = 'PB003';
  end if;
  update public.booking_lifecycle_notices set
    status = case when nullif(p_provider_id, '') is not null then 'completed'
      when attempt_count >= 8 or first_attempt_at <= now() - interval '23 hours'
        then 'dead_letter' else 'retryable' end,
    provider_id = nullif(p_provider_id, ''),
    error_code = case when nullif(p_provider_id, '') is not null then null else p_error_code end,
    completed_at = case when nullif(p_provider_id, '') is not null then now() else null end,
    next_attempt_at = now() + make_interval(mins => least(120, 5 * (2 ^ least(attempt_count, 5))::integer)),
    lease_token = null, lease_expires_at = null
    where id = p_id and organization_id = p_organization_id
      and status = 'processing' and lease_token = p_lease_token
    returning id into changed;
  return changed is not null;
end;
$$;

revoke all on function public.protect_booking_lifecycle_notice_payload() from public, anon, authenticated;
revoke all on function public.change_booking_with_lifecycle_notices(uuid, uuid, bigint, text, text, jsonb, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_booking_lifecycle_notices(timestamptz, uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.finish_booking_lifecycle_notice(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.protect_booking_lifecycle_notice_payload() to service_role;
grant execute on function public.change_booking_with_lifecycle_notices(uuid, uuid, bigint, text, text, jsonb, timestamptz, timestamptz) to service_role;
grant execute on function public.claim_booking_lifecycle_notices(timestamptz, uuid, uuid, integer) to service_role;
grant execute on function public.finish_booking_lifecycle_notice(uuid, uuid, uuid, text, text) to service_role;

-- ============================================================================
-- End supabase/migrations/20260930185759_booking_lifecycle_notices.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260930202500_booking_quote_policy_guard.sql
-- ============================================================================

-- Install BEFORE price/duration activation. Old app instances and old browser
-- submissions fail closed for new bookings; committed request replays survive.
-- The versioned entry remains paused until the policy migration finishes.
-- CREATE TRIGGER waits for prior writers' transaction locks. Bound that wait:
-- a busy old writer aborts this entire migration rather than opening a gap.
set local lock_timeout = '5s';

create function public.current_booking_quote_policy()
returns text language sql stable security invoker set search_path = '' as $$ select 'paused'::text $$;
revoke all on function public.current_booking_quote_policy() from public,anon,authenticated;
grant execute on function public.current_booking_quote_policy() to service_role;

-- Replacing/renaming a function does NOT stop an invocation already executing
-- its old body. Fence actual writes as well as new entry-point invocations.
-- The public booking insert and the admin aggregate's final request receipt
-- cover old public creates and ALL old admin creates/edits. A rejected receipt
-- rolls back the complete admin transaction, including its outbox effects.
-- Prior writes hold conflicting relation locks until commit; trigger creation
-- therefore drains those writes before this pause can become visible. Calls
-- that have not yet written see these triggers even if their old body is cached.
-- This is compatibility context, not tenant authorization. Only the reviewed
-- public/admin implementations set it, and restore it on success and failure.
create function public.require_current_booking_quote_write()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if public.current_booking_quote_policy() is distinct from '2026-09-30-v1'
     or pg_catalog.current_setting('pixel_booking.quote_policy', true)
        is distinct from '2026-09-30-v1' then
    raise exception 'Booking quote changed; refresh and review before saving'
      using errcode = 'PB005';
  end if;
  return new;
end;
$$;
revoke all on function public.require_current_booking_quote_write() from public,anon,authenticated;
grant execute on function public.require_current_booking_quote_write() to service_role;

create trigger bookings_public_quote_write_guard
  before insert on public.bookings
  for each row when (new.public_request_id is not null)
  execute function public.require_current_booking_quote_write();
create trigger admin_booking_requests_quote_write_guard
  before insert on public.admin_booking_requests
  for each row execute function public.require_current_booking_quote_write();

create function public.create_public_booking_with_jobs_v2(
  p_quote_policy_version text,
  p_request_id uuid,
  p_organization_id uuid,
  p_owner_id uuid,
  p_street_address text,
  p_city text,
  p_postal_code text,
  p_unit_number text,
  p_scheduled_at timestamptz,
  p_square_footage integer,
  p_is_vacant text,
  p_include_basement boolean,
  p_client_notes text,
  p_service_item_ids uuid[],
  p_add_on_item_ids uuid[],
  p_admin_notification_email text default null,
  p_app_url text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  has_video boolean := false;
  has_media boolean := false;
  has_iguide boolean := false;
  has_aerial boolean := false;
  previous_quote_policy text;
  booking_result jsonb;
begin
  if not exists (
    select 1
    from public.bookings booking
    where booking.organization_id = p_organization_id
      and booking.public_request_id = p_request_id
  ) then
    if p_quote_policy_version is distinct from '2026-09-30-v1'
       or public.current_booking_quote_policy() is distinct from p_quote_policy_version then
      raise exception 'Booking quote changed; refresh and review before confirming' using errcode = 'PB005';
    end if;
    select
      coalesce(pg_catalog.bool_or(catalog.is_video), false),
      coalesce(
        pg_catalog.bool_or(
          catalog.is_photo or catalog.is_video or catalog.is_iguide
        ),
        false
      ),
      coalesce(pg_catalog.bool_or(catalog.is_iguide), false),
      coalesce(pg_catalog.bool_or(catalog.is_aerial), false)
    into has_video, has_media, has_iguide, has_aerial
    from public.catalog_items catalog
    where catalog.id = any(coalesce(p_service_item_ids, '{}'::uuid[]))
      and catalog.organization_id = p_organization_id
      and catalog.active = true
      and catalog.kind in ('bundle', 'a_la_carte');

    if exists (
      select 1
      from public.catalog_items addon
      where addon.id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
        and addon.organization_id = p_organization_id
        and addon.active = true
        and addon.kind = 'addon'
        and (
          (addon.require_has_video and not has_video)
          or (addon.require_has_media and not has_media)
          or (addon.require_has_iguide and not has_iguide)
          or (addon.exclude_has_aerial and has_aerial)
        )
    ) then
      raise exception 'Selected add-on is not eligible for these services'
        using errcode = 'PB002';
    end if;
  end if;

  -- The final core also checks this transaction-local call context. That closes
  -- the narrow race where an already-running old wrapper reaches the new core
  -- after activation. This is compatibility context, not authorization; tenant
  -- membership and the immutable request fingerprint are still checked inside.
  previous_quote_policy := pg_catalog.current_setting('pixel_booking.quote_policy', true);
  perform pg_catalog.set_config('pixel_booking.quote_policy', coalesce(p_quote_policy_version, ''), true);
  begin
  booking_result := public.create_public_booking_with_jobs_catalog_v1(
    p_request_id,
    p_organization_id,
    p_owner_id,
    p_street_address,
    p_city,
    p_postal_code,
    p_unit_number,
    p_scheduled_at,
    p_square_footage,
    p_is_vacant,
    p_include_basement,
    p_client_notes,
    p_service_item_ids,
    p_add_on_item_ids,
    p_admin_notification_email,
    p_app_url
  );
  exception when others then
    perform pg_catalog.set_config('pixel_booking.quote_policy', coalesce(previous_quote_policy, ''), true);
    raise;
  end;
  perform pg_catalog.set_config('pixel_booking.quote_policy', coalesce(previous_quote_policy, ''), true);
  return booking_result;
end;
$$;

create or replace function public.create_public_booking_with_jobs(
  p_request_id uuid,
  p_organization_id uuid,
  p_owner_id uuid,
  p_street_address text,
  p_city text,
  p_postal_code text,
  p_unit_number text,
  p_scheduled_at timestamptz,
  p_square_footage integer,
  p_is_vacant text,
  p_include_basement boolean,
  p_client_notes text,
  p_service_item_ids uuid[],
  p_add_on_item_ids uuid[],
  p_admin_notification_email text default null,
  p_app_url text default null
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.bookings where organization_id = p_organization_id and public_request_id = p_request_id) then
    raise exception 'Booking quote changed; refresh and review before confirming' using errcode = 'PB005';
  end if;
  return public.create_public_booking_with_jobs_v2(null, p_request_id, p_organization_id, p_owner_id, p_street_address, p_city, p_postal_code, p_unit_number, p_scheduled_at, p_square_footage, p_is_vacant, p_include_basement, p_client_notes, p_service_item_ids, p_add_on_item_ids, p_admin_notification_email, p_app_url);
end;
$$;

revoke all on function public.create_public_booking_with_jobs_v2(text,uuid,uuid,uuid,text,text,text,text,timestamptz,integer,text,boolean,text,uuid[],uuid[],text,text) from public,anon,authenticated;
grant execute on function public.create_public_booking_with_jobs_v2(text,uuid,uuid,uuid,text,text,text,text,timestamptz,integer,text,boolean,text,uuid[],uuid[],text,text) to service_role;
revoke all on function public.create_public_booking_with_jobs(uuid,uuid,uuid,text,text,text,text,timestamptz,integer,text,boolean,text,uuid[],uuid[],text,text) from public,anon,authenticated;
grant execute on function public.create_public_booking_with_jobs(uuid,uuid,uuid,text,text,text,text,timestamptz,integer,text,boolean,text,uuid[],uuid[],text,text) to service_role;

-- Pause admin aggregate writes in the schema-expansion window as well. The
-- subsequent policy migration replaces this wrapper with guarded final logic.
-- Existing committed request replays still execute their original checks.
alter function public.save_admin_booking_aggregate(uuid,uuid,uuid,uuid,bigint,jsonb)
  rename to save_admin_booking_aggregate_pre_policy;
create function public.save_admin_booking_aggregate(p_organization_id uuid,p_actor_id uuid,p_request_id uuid,p_booking_id uuid,p_expected_version bigint,p_input jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare stored_input jsonb;
begin
  select input->'input' into stored_input from public.admin_booking_requests
    where organization_id=p_organization_id and request_id=p_request_id;
  if not found then
    raise exception 'Booking quotes are updating; refresh and review before saving' using errcode='PB005';
  end if;
  -- Quote consent metadata is not business identity. Match the historical
  -- representation for the old core without changing its stored fingerprint.
  p_input := p_input - 'quote_policy_version';
  if stored_input ? 'quote_policy_version' then
    p_input := p_input || jsonb_build_object('quote_policy_version',stored_input->'quote_policy_version');
  end if;
  return public.save_admin_booking_aggregate_pre_policy(p_organization_id,p_actor_id,p_request_id,p_booking_id,p_expected_version,p_input);
end;
$$;
revoke all on function public.save_admin_booking_aggregate(uuid,uuid,uuid,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.save_admin_booking_aggregate(uuid,uuid,uuid,uuid,bigint,jsonb) to service_role;

-- ============================================================================
-- End supabase/migrations/20260930202500_booking_quote_policy_guard.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20260930203055_booking_size_and_basement_policy.sql
-- ============================================================================

-- Approved policy for new Pixel Blaster quotes: one flat $50 fee per advertised
-- video package above 2,500 sq ft, plus 15 minutes ONCE for a finished basement.
-- No historical line prices, booking end times, or integration payloads are rewritten.
-- Other organizations keep disabled video fees; future template clones copy rules.
-- If a reader/writer prevents schema activation, stop boundedly with the already
-- installed pause intact. Never skip a lock, migration or version check.
set local lock_timeout = '5s';

alter table public.catalog_items
  add column video_overage_threshold_sqft integer,
  add column video_overage_price_cents integer not null default 0,
  add constraint catalog_video_overage_threshold_positive check (video_overage_threshold_sqft is null or video_overage_threshold_sqft > 0),
  add constraint catalog_video_overage_price_valid check (video_overage_price_cents >= 0 and (video_overage_price_cents = 0 or video_overage_threshold_sqft is not null));

-- A snapshot distinguishes new booked basement time from historical inclusion
-- flags. Zero is intentional for all existing bookings; never backfill from flags.
alter table public.bookings
  add column basement_duration_minutes integer not null default 0
    check (basement_duration_minutes in (0, 15));
comment on column public.bookings.basement_duration_minutes is
  'Booked extra basement time. Snapshotted once for new bookings; historical rows remain zero.';

update public.catalog_items
set video_overage_threshold_sqft = 2500,
    video_overage_price_cents = 5000,
    description = replace(description, 'Houses over 3,000 sq ft: +$50 video overage.', 'Houses over 2,500 sq ft: +$50 video overage.'),
    updated_at = now()
where organization_id = '00000000-0000-0000-0000-000000000001'
  and is_video = true
  and slug in ('social_media_special', 'social_media_plus', 'ultimate', 'video_tour');

-- One price per catalog item. Bundled video components never create extra fees.
-- Keep in parity with lib/booking/quote.ts; only NEW line snapshots call this.
create function public.catalog_booking_price_cents(p_item public.catalog_items, p_square_footage integer)
returns integer language sql immutable security invoker set search_path = '' as $$
  select (p_item).price_cents + case
    when (p_item).sqft_pricing_enabled and (p_item).included_sqft > 0
      and (p_item).overage_increment_sqft > 0 and (p_item).overage_price_cents > 0
      and p_square_footage > (p_item).included_sqft
    then pg_catalog.ceil((p_square_footage-(p_item).included_sqft)::numeric / (p_item).overage_increment_sqft)::integer * (p_item).overage_price_cents
    else 0 end + case
    when (p_item).video_overage_threshold_sqft > 0 and (p_item).video_overage_price_cents > 0
      and p_square_footage > (p_item).video_overage_threshold_sqft
    then (p_item).video_overage_price_cents else 0 end;
$$;
revoke all on function public.catalog_booking_price_cents(public.catalog_items,integer) from public,anon,authenticated;
grant execute on function public.catalog_booking_price_cents(public.catalog_items,integer) to service_role;

-- Keep public wrapper/add-on eligibility, tenant isolation, property identity,
-- request replay and the atomic outbox unchanged around the new snapshots.
create or replace function public.create_public_booking_with_jobs_catalog_v1(
  p_request_id uuid,
  p_organization_id uuid,
  p_owner_id uuid,
  p_street_address text,
  p_city text,
  p_postal_code text,
  p_unit_number text,
  p_scheduled_at timestamptz,
  p_square_footage integer,
  p_is_vacant text,
  p_include_basement boolean,
  p_client_notes text,
  p_service_item_ids uuid[],
  p_add_on_item_ids uuid[],
  p_admin_notification_email text default null,
  p_app_url text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  existing_booking record;
  has_existing_booking boolean := false;
  new_property_id uuid;
  new_booking_id uuid;
  scheduled_ends_at timestamptz;
  total_duration_minutes integer;
  service_slugs text[];
  add_on_slugs text[];
  has_video boolean;
  request_fingerprint text;
  invoice_timing text;
  job_payload jsonb;
begin
  if p_request_id is null or p_organization_id is null or p_owner_id is null then
    raise exception 'Required public booking identity is missing'
      using errcode = 'PB003';
  end if;

  -- Resolve the durable request identity before mutable catalog and schedule
  -- validation. Active tenant membership is still required before returning a
  -- committed replay, and the normalized fingerprint rejects changed input.
  request_fingerprint := pg_catalog.md5(pg_catalog.concat_ws(
    E'\x1f',
    p_owner_id::text,
    pg_catalog.lower(pg_catalog.btrim(p_street_address)),
    pg_catalog.lower(pg_catalog.btrim(coalesce(p_city, ''))),
    pg_catalog.upper(pg_catalog.btrim(coalesce(p_postal_code, ''))),
    pg_catalog.btrim(coalesce(p_unit_number, '')),
    coalesce(p_scheduled_at::text, ''),
    coalesce(p_square_footage::text, ''),
    coalesce(p_is_vacant, ''),
    coalesce(p_include_basement::text, ''),
    coalesce(p_client_notes, ''),
    coalesce((
      select pg_catalog.string_agg(item_id::text, ',' order by item_id)
      from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
    ), ''),
    coalesce((
      select pg_catalog.string_agg(item_id::text, ',' order by item_id)
      from pg_catalog.unnest(coalesce(p_add_on_item_ids, '{}'::uuid[])) item_id
    ), '')
  ));

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'public-booking-request:' || p_organization_id::text || ':' || p_request_id::text,
      0
    )
  );

  select b.id, b.property_id, b.scheduled_ends_at, b.public_request_fingerprint
    into existing_booking
  from public.bookings b
  where b.organization_id = p_organization_id
    and b.public_request_id = p_request_id
  limit 1;

  has_existing_booking := found;

  -- Service-role invocation is not authority by itself. Only an active realtor
  -- with an ordinary member relationship in this exact tenant may own a public
  -- booking. Company owner/admin identities remain forbidden booking owners.
  perform 1
  from public.profiles p
  join public.organization_members om
    on om.profile_id = p.id
   and om.organization_id = p.organization_id
  where p.id = p_owner_id
    and p.organization_id = p_organization_id
    and p.role = 'realtor'
    and p.archived_at is null
    and om.organization_id = p_organization_id
    and om.role = 'member'
  for update of p;

  if not found then
    raise exception 'Active tenant realtor membership required'
      using errcode = 'PB001';
  end if;

  if has_existing_booking then
    if existing_booking.public_request_fingerprint is distinct from request_fingerprint then
      raise exception 'Public booking request was already used with different data'
        using errcode = 'PB004';
    end if;
    return pg_catalog.jsonb_build_object(
      'booking_id', existing_booking.id,
      'property_id', existing_booking.property_id,
      'scheduled_ends_at', existing_booking.scheduled_ends_at,
      'replayed', true
    );
  end if;

  -- An old wrapper already in flight must not enter this new-price core.
  -- Completed request replays returned above and retain their original terms.
  if pg_catalog.current_setting('pixel_booking.quote_policy', true) is distinct from '2026-09-30-v1'
     or public.current_booking_quote_policy() is distinct from '2026-09-30-v1' then
    raise exception 'Booking quote changed; refresh and review before confirming' using errcode = 'PB005';
  end if;

  if nullif(pg_catalog.btrim(p_street_address), '') is null
     or p_scheduled_at is null
     or p_scheduled_at <= pg_catalog.now()
     or p_square_footage is not null and p_square_footage < 0
     or p_is_vacant is not null
        and p_is_vacant not in ('vacant', 'occupied', 'partial') then
    raise exception 'Malformed public booking input'
      using errcode = 'PB003';
  end if;

  if pg_catalog.cardinality(coalesce(p_service_item_ids, '{}'::uuid[])) = 0
     or (
       select pg_catalog.count(distinct item_id)
       from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
     ) <> pg_catalog.cardinality(coalesce(p_service_item_ids, '{}'::uuid[]))
     or (
       select pg_catalog.count(distinct item_id)
       from pg_catalog.unnest(coalesce(p_add_on_item_ids, '{}'::uuid[])) item_id
     ) <> pg_catalog.cardinality(coalesce(p_add_on_item_ids, '{}'::uuid[]))
     or exists (
       select 1
       from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
       left join public.catalog_items catalog
         on catalog.id = item_id
        and catalog.organization_id = p_organization_id
        and catalog.active = true
        and catalog.kind in ('bundle', 'a_la_carte')
       where catalog.id is null
     )
     or exists (
       select 1
       from pg_catalog.unnest(coalesce(p_add_on_item_ids, '{}'::uuid[])) item_id
       left join public.catalog_items catalog
         on catalog.id = item_id
        and catalog.organization_id = p_organization_id
        and catalog.active = true
        and catalog.kind = 'addon'
       where catalog.id is null
     )
     or exists (
       select 1
       from pg_catalog.unnest(coalesce(p_service_item_ids, '{}'::uuid[])) item_id
       where item_id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
     )
     or (
       select pg_catalog.count(*)
       from public.catalog_items catalog
       where catalog.id = any(coalesce(p_service_item_ids, '{}'::uuid[]))
         and catalog.organization_id = p_organization_id
         and catalog.active = true
         and catalog.kind = 'bundle'
     ) > 1 then
    raise exception 'Invalid tenant catalog selection'
      using errcode = 'PB002';
  end if;

  select coalesce(pg_catalog.bool_or(catalog.is_video), false)
    into has_video
  from public.catalog_items catalog
  where catalog.id = any(p_service_item_ids)
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  if not has_video and exists (
    select 1
    from public.catalog_items catalog
    where catalog.id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
      and catalog.organization_id = p_organization_id
      and catalog.active = true
      and catalog.require_has_video = true
  ) then
    raise exception 'Selected add-on requires a video service'
      using errcode = 'PB002';
  end if;

  select pg_catalog.array_agg(
    catalog.slug order by pg_catalog.array_position(p_service_item_ids, catalog.id)
  )
  into service_slugs
  from public.catalog_items catalog
  where catalog.id = any(p_service_item_ids)
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  select greatest(coalesce(pg_catalog.sum(catalog.duration_minutes), 0), 60)
    + case when p_include_basement is true then 15 else 0 end
  into total_duration_minutes
  from public.catalog_items catalog
  where catalog.id = any(
      p_service_item_ids || coalesce(p_add_on_item_ids, '{}'::uuid[])
    )
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  select coalesce(
    pg_catalog.array_agg(
      catalog.slug order by pg_catalog.array_position(p_add_on_item_ids, catalog.id)
    ),
    '{}'::text[]
  )
  into add_on_slugs
  from public.catalog_items catalog
  where catalog.id = any(coalesce(p_add_on_item_ids, '{}'::uuid[]))
    and catalog.organization_id = p_organization_id
    and catalog.active = true;

  scheduled_ends_at := p_scheduled_at
    + pg_catalog.make_interval(mins => total_duration_minutes);

  -- Serialize normalized property reuse without imposing a risky unique index on
  -- historical address data.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      p_organization_id::text || ':' || p_owner_id::text || ':' ||
      pg_catalog.lower(pg_catalog.btrim(p_street_address)),
      1
    )
  );

  select property.id
    into new_property_id
  from public.properties property
  where property.organization_id = p_organization_id
    and property.owner_id = p_owner_id
    and pg_catalog.lower(pg_catalog.btrim(property.street_address)) =
        pg_catalog.lower(pg_catalog.btrim(p_street_address))
    and pg_catalog.lower(pg_catalog.btrim(coalesce(property.city, ''))) =
        pg_catalog.lower(pg_catalog.btrim(coalesce(p_city, '')))
    and pg_catalog.upper(pg_catalog.regexp_replace(coalesce(property.postal_code, ''), '\s', '', 'g')) =
        pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_postal_code, ''), '\s', '', 'g'))
  order by property.created_at asc, property.id asc
  limit 1
  for update;

  if new_property_id is null then
    insert into public.properties (
      organization_id,
      owner_id,
      street_address,
      city,
      postal_code
    ) values (
      p_organization_id,
      p_owner_id,
      pg_catalog.btrim(p_street_address),
      nullif(pg_catalog.btrim(p_city), ''),
      nullif(pg_catalog.btrim(p_postal_code), '')
    )
    returning id into new_property_id;
  end if;

  insert into public.bookings (
    organization_id,
    property_id,
    owner_id,
    public_request_id,
    public_request_fingerprint,
    status,
    scheduled_at,
    scheduled_ends_at,
    allow_schedule_overlap,
    services,
    add_ons,
    client_notes,
    unit_number,
    square_footage,
    is_vacant,
    include_basement,
    basement_duration_minutes
  ) values (
    p_organization_id,
    new_property_id,
    p_owner_id,
    p_request_id,
    request_fingerprint,
    'confirmed',
    p_scheduled_at,
    scheduled_ends_at,
    false,
    service_slugs,
    add_on_slugs,
    nullif(p_client_notes, ''),
    nullif(pg_catalog.btrim(p_unit_number), ''),
    p_square_footage,
    p_is_vacant,
    p_include_basement,
    case when p_include_basement is true then 15 else 0 end
  )
  returning id into new_booking_id;

  insert into public.booking_line_items (
    booking_id,
    catalog_item_id,
    item_name,
    item_slug,
    item_kind,
    quantity,
    unit_price_cents,
    unit_duration_minutes
  )
  select
    new_booking_id,
    catalog.id,
    catalog.name,
    catalog.slug,
    catalog.kind::text,
    1,
    public.catalog_booking_price_cents(catalog, p_square_footage),
    catalog.duration_minutes
  from public.catalog_items catalog
  where catalog.organization_id = p_organization_id
    and catalog.active = true
    and catalog.id = any(
      p_service_item_ids || coalesce(p_add_on_item_ids, '{}'::uuid[])
    );

  if (select pg_catalog.count(*)
      from public.booking_line_items line
      where line.booking_id = new_booking_id)
      <> pg_catalog.cardinality(
        p_service_item_ids || coalesce(p_add_on_item_ids, '{}'::uuid[])
      ) then
    raise exception 'Booking line item snapshot count mismatch'
      using errcode = 'PB002';
  end if;

  select
    organization.invoice_timing,
    pg_catalog.jsonb_build_object(
      'schema_version', 1,
      'booking_id', new_booking_id,
      'organization_id', p_organization_id,
      'public_request_id', p_request_id,
      'app_url', coalesce(nullif(pg_catalog.btrim(p_app_url), ''), ''),
      'organization', pg_catalog.jsonb_build_object(
        'name', organization.name,
        'from_name', coalesce(nullif(organization.email_from_name, ''), organization.name),
        'reply_to_email', coalesce(
          nullif(organization.reply_to_email, ''),
          nullif(organization.admin_notification_email, ''),
          nullif(pg_catalog.btrim(p_admin_notification_email), '')
        ),
        'admin_notification_email', coalesce(
          nullif(organization.admin_notification_email, ''),
          nullif(pg_catalog.btrim(p_admin_notification_email), '')
        )
      ),
      'realtor', pg_catalog.jsonb_build_object(
        'id', profile.id,
        'email', profile.email,
        'full_name', coalesce(nullif(profile.full_name, ''), profile.email),
        'phone', profile.phone,
        'brokerage', profile.brokerage,
        'delivery_cc_emails', coalesce(profile.delivery_cc_emails, '{}'::text[])
      ),
      'property', pg_catalog.jsonb_build_object(
        'street_address', p_street_address,
        'city', nullif(p_city, ''),
        'postal_code', nullif(p_postal_code, ''),
        'unit_number', nullif(pg_catalog.btrim(p_unit_number), '')
      ),
      'booking', pg_catalog.jsonb_build_object(
        'scheduled_at', p_scheduled_at,
        'scheduled_ends_at', scheduled_ends_at,
        'square_footage', p_square_footage,
        'is_vacant', p_is_vacant,
        'include_basement', p_include_basement,
        'client_notes', coalesce(p_client_notes, '')
      ),
      'line_items', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'catalog_item_id', line.catalog_item_id,
            'name', line.item_name,
            'slug', line.item_slug,
            'kind', line.item_kind,
            'quantity', line.quantity,
            'unit_price_cents', line.unit_price_cents,
            'unit_duration_minutes', line.unit_duration_minutes
          ) order by
            case
              when line.item_kind = 'addon' then
                pg_catalog.cardinality(p_service_item_ids)
                + pg_catalog.array_position(p_add_on_item_ids, line.catalog_item_id)
              else pg_catalog.array_position(p_service_item_ids, line.catalog_item_id)
            end
        )
        from public.booking_line_items line
        where line.booking_id = new_booking_id
      ), '[]'::jsonb)
    )
    into invoice_timing, job_payload
  from public.organizations organization
  join public.profiles profile
    on profile.id = p_owner_id
   and profile.organization_id = organization.id
  where organization.id = p_organization_id;

  if job_payload is null then
    raise exception 'Unable to derive immutable integration payload'
      using errcode = 'PB001';
  end if;

  insert into public.integration_jobs (
    organization_id,
    booking_id,
    job_type,
    idempotency_key,
    payload
  )
  select
    p_organization_id,
    new_booking_id,
    job.job_type,
    'booking:' || new_booking_id::text || ':' || job.job_type || ':v1',
    job_payload
  from (
    values
      ('quickbooks.invoice.create'::text),
      ('google_calendar.event.create'::text),
      ('email.booking.confirmation'::text),
      ('email.admin.new_booking'::text),
      ('push.admin.new_booking'::text)
  ) as job(job_type)
  where job.job_type <> 'quickbooks.invoice.create'
     or invoice_timing = 'at_booking';

  return pg_catalog.jsonb_build_object(
    'booking_id', new_booking_id,
    'property_id', new_property_id,
    'scheduled_ends_at', scheduled_ends_at,
    'replayed', false
  );
end;
$$;

revoke all on function public.create_public_booking_with_jobs_catalog_v1(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) from public, anon, authenticated;
grant execute on function public.create_public_booking_with_jobs_catalog_v1(
  uuid, uuid, uuid, text, text, text, text, timestamptz, integer,
  text, boolean, text, uuid[], uuid[], text, text
) to service_role;

-- Admin new lines use the same price. Retained lines keep their original prices,
-- and retained selections keep their exact booked duration when moved/edited.
create or replace function public.save_admin_booking_aggregate(p_organization_id uuid,p_actor_id uuid,p_request_id uuid,p_booking_id uuid,p_expected_version bigint,p_input jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_owner uuid := (p_input->>'owner_id')::uuid;
  v_ids uuid[]; v_property uuid; v_booking uuid; v_start timestamptz := (p_input->>'scheduled_at')::timestamptz;
  v_sqft integer := (p_input->>'square_footage')::integer;
  v_basement_minutes integer := case when (p_input->>'include_basement')::boolean is true then 15 else 0 end;
  v_duration integer; v_services text[]; v_addons text[];
  v_old public.bookings%rowtype; v_request public.admin_booking_requests%rowtype;
  v_fingerprint jsonb; v_result jsonb; v_retained boolean := false; v_version bigint;
  previous_quote_policy text;
begin
  if not exists(select 1 from public.profiles p join public.organization_members m on m.profile_id=p.id and m.organization_id=p_organization_id where p.id=p_actor_id and p.organization_id=p_organization_id and p.archived_at is null and m.role in ('owner','admin'))
    or not exists(select 1 from public.profiles p where p.id=v_owner and p.organization_id=p_organization_id and p.role='realtor' and p.archived_at is null) then
    raise exception 'Not authorized' using errcode='PB001';
  end if;
  if p_request_id is null then raise exception 'Request key required' using errcode='PB002'; end if;
  select array_agg(value::uuid order by value::uuid) into v_ids from jsonb_array_elements_text(p_input->'catalog_item_ids');
  -- Consent version gates new quotes below; it must not invalidate an already
  -- committed business request. Normalize both sides without rewriting history.
  v_fingerprint := jsonb_build_object('booking',p_booking_id,'version',p_expected_version,'input',(p_input - 'quote_policy_version') || jsonb_build_object('catalog_item_ids',to_jsonb(v_ids)));
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||p_request_id::text,2));
  select * into v_request from public.admin_booking_requests where organization_id=p_organization_id and request_id=p_request_id;
  if found then
    if v_request.actor_id<>p_actor_id or (v_request.input #- '{input,quote_policy_version}') is distinct from v_fingerprint then raise exception 'Changed request' using errcode='PB003'; end if;
    return v_request.result || '{"replayed":true}'::jsonb;
  end if;
  if p_booking_id is not null then
    select * into v_old from public.bookings where id=p_booking_id and organization_id=p_organization_id and owner_id=v_owner for update;
    if not found or p_expected_version is null or v_old.lifecycle_version<>p_expected_version or v_old.status='cancelled' then raise exception 'Booking changed; reload' using errcode='PB004'; end if;
    v_basement_minutes := v_old.basement_duration_minutes;
    v_retained := v_ids is not distinct from (select array_agg(catalog_item_id order by catalog_item_id) from public.booking_line_items where booking_id=p_booking_id);
  end if;
  if nullif(btrim(p_input->>'street_address'),'') is null or (p_booking_id is null and v_start is null) or v_sqft<0 then raise exception 'Invalid input' using errcode='PB002'; end if;
  if not v_retained then
  if p_input->>'quote_policy_version' is distinct from '2026-09-30-v1'
    or public.current_booking_quote_policy() is distinct from '2026-09-30-v1' then
    raise exception 'Booking quote changed; refresh and review before saving' using errcode='PB005';
  end if;
  if coalesce(cardinality(v_ids),0)=0 or cardinality(v_ids)<>(select count(distinct x) from unnest(v_ids) x)
    or exists(select 1 from unnest(v_ids) x left join public.catalog_items c on c.id=x and c.organization_id=p_organization_id and (c.active or exists(select 1 from public.booking_line_items l where l.booking_id=p_booking_id and l.catalog_item_id=x)) where c.id is null)
    or not exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind in ('bundle','a_la_carte'))
    or (select count(*) from public.catalog_items c where c.id=any(v_ids) and c.kind='bundle')>1 then
    raise exception 'Invalid catalog selection' using errcode='PB002';
  end if;
  if exists(select 1 from public.catalog_items a where a.id=any(v_ids) and a.kind='addon' and (
    (a.require_has_video and not exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind<>'addon' and c.is_video)) or
    (a.require_has_media and not exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind<>'addon' and (c.is_video or c.is_photo or c.is_iguide))) or
    (a.exclude_has_aerial and exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind<>'addon' and c.is_aerial)))) then
    raise exception 'Ineligible add-on' using errcode='PB002';
  end if;
  select greatest(sum(coalesce(l.unit_duration_minutes*l.quantity,c.duration_minutes)),60), coalesce(array_agg(coalesce(l.item_slug,c.slug) order by array_position(v_ids,c.id)) filter(where coalesce(l.item_kind,c.kind::text)<>'addon'),'{}'), coalesce(array_agg(coalesce(l.item_slug,c.slug) order by array_position(v_ids,c.id)) filter(where coalesce(l.item_kind,c.kind::text)='addon'),'{}') into v_duration,v_services,v_addons from public.catalog_items c left join public.booking_line_items l on l.booking_id=p_booking_id and l.catalog_item_id=c.id where c.id=any(v_ids);
  else
    select greatest(sum(unit_duration_minutes*quantity),60),coalesce(array_agg(item_slug) filter(where item_kind<>'addon'),'{}'),coalesce(array_agg(item_slug) filter(where item_kind='addon'),'{}') into v_duration,v_services,v_addons from public.booking_line_items where booking_id=p_booking_id;
  end if;
  v_duration := v_duration + v_basement_minutes;
  -- The write-boundary trigger rejects old bodies already in flight at cutover.
  -- Retained-item edits use reviewed historical snapshots; new/replacement
  -- selections already required the posted current quote version above.
  previous_quote_policy := pg_catalog.current_setting('pixel_booking.quote_policy', true);
  perform pg_catalog.set_config('pixel_booking.quote_policy', '2026-09-30-v1', true);
  begin
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||v_owner::text||':'||lower(btrim(p_input->>'street_address')),1));
  select id into v_property from public.properties where organization_id=p_organization_id and owner_id=v_owner and lower(btrim(street_address))=lower(btrim(p_input->>'street_address')) and city is not distinct from nullif(p_input->>'city','') and province is not distinct from coalesce(nullif(p_input->>'province',''),'ON') and postal_code is not distinct from nullif(p_input->>'postal_code','') order by created_at,id limit 1;
  if v_property is null then
    insert into public.properties(organization_id,owner_id,street_address,city,province,postal_code) values(p_organization_id,v_owner,btrim(p_input->>'street_address'),nullif(p_input->>'city',''),coalesce(nullif(p_input->>'province',''),'ON'),nullif(p_input->>'postal_code','')) returning id into v_property;
  end if;
  if p_booking_id is null then
  insert into public.bookings(organization_id,owner_id,property_id,status,scheduled_at,scheduled_ends_at,allow_schedule_overlap,services,add_ons,square_footage,unit_number,client_notes,suppress_realtor_notifications,include_basement,basement_duration_minutes)
  values(p_organization_id,v_owner,v_property,'confirmed',v_start,v_start+make_interval(mins=>v_duration),true,v_services,v_addons,v_sqft,nullif(p_input->>'unit_number',''),nullif(p_input->>'client_notes',''),coalesce((p_input->>'suppress_realtor_notifications')::boolean,false),(p_input->>'include_basement')::boolean,v_basement_minutes) returning id,lifecycle_version into v_booking,v_version;
  else
    update public.bookings set property_id=v_property,scheduled_at=v_start,scheduled_ends_at=case when v_retained and v_old.scheduled_at is not null and v_old.scheduled_ends_at is not null then v_start+(v_old.scheduled_ends_at-v_old.scheduled_at) else v_start+make_interval(mins=>v_duration) end,allow_schedule_overlap=true,services=v_services,add_ons=v_addons,square_footage=v_sqft,unit_number=nullif(p_input->>'unit_number',''),client_notes=nullif(p_input->>'client_notes','') where id=p_booking_id returning id,lifecycle_version into v_booking,v_version;
  end if;
  if not v_retained then
    delete from public.booking_line_items where booking_id=v_booking and not (catalog_item_id=any(v_ids));
  insert into public.booking_line_items(booking_id,catalog_item_id,item_name,item_slug,item_kind,quantity,unit_price_cents,unit_duration_minutes)
  select v_booking,id,name,slug,kind::text,1,public.catalog_booking_price_cents(c,v_sqft),duration_minutes from public.catalog_items c where id=any(v_ids) and not exists(select 1 from public.booking_line_items l where l.booking_id=v_booking and l.catalog_item_id=c.id);
  end if;
  if p_input ? 'contact_name' then
    if nullif(btrim(p_input->>'contact_name'),'') is null then raise exception 'Contact name required' using errcode='PB002'; end if;
    update public.profiles set full_name=btrim(p_input->>'contact_name'),phone=nullif(p_input->>'contact_phone',''),brokerage=nullif(p_input->>'brokerage','') where id=v_owner and organization_id=p_organization_id;
  end if;
  if p_booking_id is null then
    insert into public.integration_jobs(organization_id,booking_id,job_type,idempotency_key,payload)
    select p_organization_id,v_booking,j.kind,'booking:'||v_booking||':'||j.kind||':admin-v1',
      jsonb_build_object(
        'schema_version',1,'booking_id',v_booking,'organization_id',p_organization_id,'public_request_id',p_request_id,
        'app_url',coalesce(p_input->>'app_url',''),
        'organization',jsonb_build_object('name',o.name,'from_name',coalesce(nullif(o.email_from_name,''),o.name),
          'reply_to_email',coalesce(nullif(o.reply_to_email,''),nullif(o.admin_notification_email,''),nullif(p_input->>'admin_notification_email','')),
          'admin_notification_email',coalesce(nullif(o.admin_notification_email,''),nullif(p_input->>'admin_notification_email',''))),
        'realtor',jsonb_build_object('id',p.id,'email',p.email,'full_name',coalesce(nullif(p.full_name,''),p.email),'phone',p.phone,'brokerage',p.brokerage,'delivery_cc_emails',coalesce(p.delivery_cc_emails,'{}'::text[])),
        'property',jsonb_build_object('street_address',a.street_address,'city',a.city,'postal_code',a.postal_code,'unit_number',b.unit_number),
        'booking',jsonb_build_object('scheduled_at',b.scheduled_at,'scheduled_ends_at',b.scheduled_ends_at,'square_footage',b.square_footage,'is_vacant',b.is_vacant,'include_basement',b.include_basement,'client_notes',coalesce(b.client_notes,'')),
        'line_items',(select jsonb_agg(jsonb_build_object('catalog_item_id',l.catalog_item_id,'name',l.item_name,'slug',l.item_slug,'kind',l.item_kind,'quantity',l.quantity,'unit_price_cents',l.unit_price_cents,'unit_duration_minutes',l.unit_duration_minutes) order by array_position(v_ids,l.catalog_item_id)) from public.booking_line_items l where l.booking_id=v_booking))
    from public.bookings b join public.properties a on a.id=b.property_id and a.organization_id=b.organization_id
    join public.organizations o on o.id=b.organization_id join public.profiles p on p.id=b.owner_id and p.organization_id=b.organization_id
    cross join (values ('google_calendar.event.create'),('email.booking.confirmation'),('email.admin.new_booking'),('push.admin.new_booking'),('quickbooks.invoice.create')) j(kind)
    where b.id=v_booking and (j.kind<>'quickbooks.invoice.create' or o.invoice_timing='at_booking');
  end if;
  -- Migration-safe hook: finish effect bookkeeping on final snapshots before
  -- capturing CAS. Deferred triggers subsequently see the same payload (no-op).
  if to_regprocedure('public.refresh_booking_effects(uuid,uuid)') is not null then
    execute 'select public.refresh_booking_effects($1,$2)' using p_organization_id,v_booking;
  end if;
  select lifecycle_version into v_version from public.bookings where id=v_booking and organization_id=p_organization_id;
  v_result := jsonb_build_object('booking_id',v_booking,'property_id',v_property,'lifecycle_version',v_version,'replayed',false);
  insert into public.admin_booking_requests values(p_organization_id,p_request_id,p_actor_id,v_fingerprint,v_booking,v_result);
  exception when others then
    perform pg_catalog.set_config('pixel_booking.quote_policy', coalesce(previous_quote_policy, ''), true);
    raise;
  end;
  perform pg_catalog.set_config('pixel_booking.quote_policy', coalesce(previous_quote_policy, ''), true);
  return v_result;
end $$;
revoke all on function public.save_admin_booking_aggregate(uuid,uuid,uuid,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.save_admin_booking_aggregate(uuid,uuid,uuid,uuid,bigint,jsonb) to service_role;

-- Activate only after all quote/snapshot functions and columns are installed.
-- Legacy public writers remain replay-only; versioned forms must reconfirm.
create or replace function public.current_booking_quote_policy()
returns text language sql stable security invoker set search_path = '' as $$ select '2026-09-30-v1'::text $$;
revoke all on function public.current_booking_quote_policy() from public,anon,authenticated;
grant execute on function public.current_booking_quote_policy() to service_role;

-- ============================================================================
-- End supabase/migrations/20260930203055_booking_size_and_basement_policy.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261007140933_photo_finals_encoder_security_revision.sql
-- ============================================================================

-- Security-patched encoder revision. Apply only with PHOTO_FINALS_ENABLED,
-- PHOTO_FINALS_DISPATCH_ENABLED and operator smoke disabled in production.
-- No historical release, derivative, checkpoint or package is rewritten.
-- A new revision/profile and key namespace keep old approved bytes immutable.
-- Existing ready packages remain readable by both app versions while gates stay off.
-- Refuse rollout if any previous encoder work still needs operator resolution.
-- One statement keeps locks, the guard and every replacement atomic even when
-- the migration transport executes statements with autocommit enabled.
do $photo_finals_encoder_revision$
begin
set local lock_timeout='5s';
lock table public.gallery_releases, public.media_ingest_jobs, public.media_derivatives, public.media_packages in share row exclusive mode;
do $$ begin
 if exists(select 1 from public.gallery_releases where manifest->>'kind'='finished_jpeg_release.v2')
 or exists(select 1 from public.media_ingest_jobs where finals_release_id is not null)
 or exists(select 1 from public.media_packages where release_id in (select id from public.gallery_releases where manifest->>'kind'='finished_jpeg_release.v2'))
 or exists(select 1 from public.media_derivatives where profile_id in ('web.listing.2048.v1','ontario.proptx.provisional.2026-08-11.v1'))
 then raise exception 'finals_encoder_upgrade_existing_state' using errcode='55000';end if;
end $$;

create or replace function public.photo_finals_transform_specs() returns jsonb language sql immutable set search_path='' set lock_timeout='5s' as $$
 select '{"full_res":{"id":"client.fullres.share.v1","version":1,"operation":"original_bytes","metadata":"preserve","status":"defined"},"gallery":{"id":"web.listing.2048.v1","version":2,"operation":"jpeg","encoder":"sharp-0.35.5_libvips-8.18.7_mozjpeg-0826579","progressive":false,"mozjpeg":false,"fit":"inside","maxSide":2048,"quality":82,"chroma":"4:2:0","orientation":"auto","colour":"srgb","metadata":"strip","enlarge":false,"status":"defined"},"mls":{"id":"ontario.proptx.provisional.2026-08-11.v1","version":2,"operation":"jpeg","encoder":"sharp-0.35.5_libvips-8.18.7_mozjpeg-0826579","progressive":false,"mozjpeg":false,"fit":"inside","maxSide":2048,"quality":90,"chroma":"4:2:0","orientation":"auto","colour":"srgb","metadata":"strip","enlarge":false,"status":"provisional","label":"Provisional MLS export — verify destination requirements"}}'::jsonb;
$$;

create or replace function public.photo_finals_prepare_release(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_batch uuid,p_release uuid,p_expected_revision integer,p_versions jsonb)
returns public.gallery_releases language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare r public.gallery_releases; prev public.gallery_releases; m jsonb; item jsonb; d uuid; download_id uuid;
begin
 perform public.photo_finals_identifiers(p_org::text,p_actor::text,p_booking::text,p_property::text,p_batch::text,p_release::text);
 if jsonb_typeof(p_versions) is distinct from 'array' then raise exception 'finals_selection_invalid' using errcode='22023';end if;
 perform public.photo_finals_identifiers(variadic array(select value from jsonb_array_elements_text(p_versions)));
 perform public.photo_finals_release_actor(p_org,p_actor);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals-release:'||p_org||':'||p_batch,0));
 perform 1 from public.media_batches where organization_id=p_org and id=p_batch and booking_id=p_booking and property_id=p_property;
 if not found then raise exception 'finals_booking_denied' using errcode='42501';end if;
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release;
 if found then
  if r.batch_id is distinct from p_batch or r.property_id is distinct from p_property or r.revision_number is distinct from p_expected_revision+1
   or (select jsonb_agg(x->'media_version_id' order by ord) from jsonb_array_elements(r.manifest->'items') with ordinality as t(x,ord)) is distinct from p_versions
   then raise exception 'finals_release_replay_conflict' using errcode='23514';end if;return r;
 end if;
 select * into prev from public.gallery_releases where organization_id=p_org and property_id=p_property and batch_id=p_batch order by revision_number desc limit 1;
 if p_expected_revision is null or coalesce(prev.revision_number,0)<>p_expected_revision then raise exception 'finals_stale_revision' using errcode='40001';end if;
 m:=public.photo_finals_release_manifest(p_org,p_booking,p_property,p_batch,p_release,p_expected_revision+1,p_versions);
 insert into public.gallery_releases(id,organization_id,property_id,batch_id,revision_number,supersedes_release_id,manifest_version,manifest,manifest_sha256,created_by)
 values(p_release,p_org,p_property,p_batch,p_expected_revision+1,prev.id,2,m,pg_catalog.sha256(convert_to(m::text,'UTF8')),p_actor) returning * into r;
 for item in select value from jsonb_array_elements(m->'items') loop
  insert into public.media_derivatives(organization_id,property_id,batch_id,source_version_id,profile_id,profile_version,derivative_class,profile_status)
  values(p_org,p_property,p_batch,(item->>'media_version_id')::uuid,'web.listing.2048.v1',2,'web','defined') on conflict(organization_id,source_version_id,profile_id,profile_version) do nothing;
  select id into d from public.media_derivatives where organization_id=p_org and source_version_id=(item->>'media_version_id')::uuid and profile_id='web.listing.2048.v1' and profile_version=2;
  insert into public.media_derivatives(organization_id,property_id,batch_id,source_version_id,profile_id,profile_version,derivative_class,profile_status)
  values(p_org,p_property,p_batch,(item->>'media_version_id')::uuid,'ontario.proptx.provisional.2026-08-11.v1',2,'mls','provisional') on conflict(organization_id,source_version_id,profile_id,profile_version) do nothing;
  select id into download_id from public.media_derivatives where organization_id=p_org and source_version_id=(item->>'media_version_id')::uuid and profile_id='ontario.proptx.provisional.2026-08-11.v1' and profile_version=2;
  insert into public.gallery_release_items(organization_id,property_id,batch_id,release_id,media_version_id,display_derivative_id,download_derivative_id,position,display_filename)
  values(p_org,p_property,p_batch,r.id,(item->>'media_version_id')::uuid,d,download_id,(item->>'position')::integer,item->>'display_filename');
 end loop;
 update public.gallery_releases set state='review_pending' where organization_id=p_org and id=r.id returning * into r;return r;
end $$;

create or replace function public.photo_finals_approve_release(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_release uuid,p_revision integer,p_hash text)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare r public.gallery_releases; m jsonb; b public.media_batches; ids jsonb; j uuid;
begin
 perform public.photo_finals_identifiers(p_org::text,p_actor::text,p_booking::text,p_property::text,p_release::text);
 perform public.photo_finals_release_actor(p_org,p_actor);
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release;
 if not found or r.property_id is distinct from p_property or not exists(select 1 from public.media_batches where organization_id=p_org and id=r.batch_id and booking_id=p_booking and property_id=p_property) then raise exception 'finals_release_denied' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals-release:'||p_org||':'||r.batch_id,0));
 select * into b from public.media_batches where organization_id=p_org and id=r.batch_id;
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release for update;
 if p_revision is distinct from r.revision_number or p_hash is distinct from encode(r.manifest_sha256,'hex') then raise exception 'finals_stale_selection' using errcode='40001';end if;
 if r.approved_at is not null then
  select id into j from public.media_ingest_jobs where organization_id=p_org and finals_release_id=r.id;
  if j is null then raise exception 'finals_job_missing' using errcode='23514';end if;
  return jsonb_build_object('id',r.id,'state',r.state,'job_id',j);
 end if;
 if r.state<>'review_pending' or exists(select 1 from public.gallery_releases where organization_id=p_org and batch_id=r.batch_id and revision_number>r.revision_number) then raise exception 'finals_stale_revision' using errcode='40001';end if;
 select jsonb_agg(to_jsonb(media_version_id) order by position) into ids from public.gallery_release_items where organization_id=p_org and release_id=r.id;
 m:=public.photo_finals_release_manifest(p_org,b.booking_id,r.property_id,r.batch_id,r.id,r.revision_number,ids);
 if m is distinct from r.manifest or pg_catalog.sha256(convert_to(m::text,'UTF8')) is distinct from r.manifest_sha256 or exists(select 1 from public.gallery_release_items i where i.organization_id=p_org and i.release_id=r.id and
  (i.position not between 0 and jsonb_array_length(ids)-1 or i.display_filename<>lpad((i.position+1)::text,3,'0')||'.jpg'
   or not exists(select 1 from public.media_derivatives d where d.organization_id=p_org and d.id=i.display_derivative_id and d.source_version_id=i.media_version_id and d.profile_id='web.listing.2048.v1' and d.profile_version=2)
   or not exists(select 1 from public.media_derivatives d where d.organization_id=p_org and d.id=i.download_derivative_id and d.source_version_id=i.media_version_id and d.profile_id='ontario.proptx.provisional.2026-08-11.v1' and d.profile_version=2))) then raise exception 'finals_stale_selection' using errcode='40001';end if;
 update public.gallery_release_items set approval_state='approved',approved_by=p_actor,approved_at=clock_timestamp() where organization_id=p_org and release_id=r.id;
 update public.gallery_releases set state='approved',approved_by=p_actor,approved_at=clock_timestamp() where organization_id=p_org and id=r.id;
 insert into public.media_packages(organization_id,property_id,batch_id,release_id,package_type,manifest_sha256)
 select p_org,r.property_id,r.batch_id,r.id,x,r.manifest_sha256 from unnest(array['full_res_zip','mls_zip']) x;
 insert into public.media_ingest_jobs(organization_id,property_id,batch_id,job_kind,idempotency_key,finals_release_id,finals_actor_id)
 values(p_org,r.property_id,r.batch_id,'package','finals_package:'||r.id,r.id,p_actor) returning id into j;
 update public.gallery_releases set state='packaging' where organization_id=p_org and id=r.id;
 return jsonb_build_object('id',r.id,'state','packaging','job_id',j);
end $$;

create or replace function public.photo_finals_checkpoint_guard() returns trigger language plpgsql set search_path='' set lock_timeout='5s' as $$
declare j public.media_ingest_jobs; e jsonb; n integer;
begin
 if tg_op='INSERT' then
  if new.finals_package_checkpoints<>'[]'::jsonb then raise exception 'finals_checkpoint_invalid' using errcode='23514';end if;return new;
 end if;
 if new.finals_package_checkpoints is not distinct from old.finals_package_checkpoints then return new;end if;
 j:=public.photo_finals_package_fence(old.organization_id,old.id,old.finals_lease_token);
 n:=jsonb_array_length(old.finals_package_checkpoints);
 if jsonb_array_length(new.finals_package_checkpoints)<>n+1 or
  (select coalesce(jsonb_agg(value order by ord),'[]') from jsonb_array_elements(new.finals_package_checkpoints) with ordinality t(value,ord) where ord<=n) is distinct from old.finals_package_checkpoints
  then raise exception 'finals_checkpoint_immutable' using errcode='23514';end if;
 e:=new.finals_package_checkpoints->n;
 if not coalesce(jsonb_typeof(e)='object' and octet_length(e::text)<=2048
  and e - array['kind','version_id','sha256','bytes','bucket','key','width','height']='{}'::jsonb
  and e ?& array['kind','version_id','sha256','bytes','bucket','key','width','height']
  and jsonb_typeof(e->'kind')='string' and e->>'kind' in ('gallery','mls')
  and jsonb_typeof(e->'version_id')='string' and e->>'version_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  and jsonb_typeof(e->'sha256')='string' and e->>'sha256' ~ '^[0-9a-f]{64}$'
  and jsonb_typeof(e->'bytes')='number' and (e->>'bytes')::numeric=trunc((e->>'bytes')::numeric) and (e->>'bytes')::bigint between 1 and 33554432
  and jsonb_typeof(e->'width')='number' and (e->>'width')::numeric=trunc((e->>'width')::numeric) and (e->>'width')::integer between 1 and 2048
  and jsonb_typeof(e->'height')='number' and (e->>'height')::numeric=trunc((e->>'height')::numeric) and (e->>'height')::integer between 1 and 2048
  and jsonb_typeof(e->'bucket')='string' and e->>'bucket' ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'
  and jsonb_typeof(e->'key')='string' and e->>'key'='derivatives/'||old.organization_id||'/'||(e->>'version_id')||'/'||(select gr.manifest #>> array['transforms',e->>'kind','version'] from public.gallery_releases gr where gr.organization_id=old.organization_id and gr.id=j.finals_release_id)||'/'||(e->>'sha256')||'.jpg',false)
  then raise exception 'finals_checkpoint_invalid' using errcode='23514';end if;
 if not exists(select 1 from public.gallery_release_items where organization_id=old.organization_id and release_id=j.finals_release_id and media_version_id=(e->>'version_id')::uuid)
  or exists(select 1 from jsonb_array_elements(old.finals_package_checkpoints) x where x->>'kind'=e->>'kind' and x->>'version_id'=e->>'version_id')
  then raise exception 'finals_checkpoint_invalid' using errcode='23514';end if;
 return new;
end $$;

create or replace function public.photo_finals_package_finish(p_org uuid,p_job uuid,p_lease uuid,p_evidence jsonb) returns void language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare j public.media_ingest_jobs; r public.gallery_releases; e jsonb; i public.gallery_release_items; d public.media_derivatives; p public.media_packages; n integer:=0; key text; h bytea;
begin
 j:=public.photo_finals_package_fence(p_org,p_job,p_lease);
 select * into r from public.gallery_releases where organization_id=p_org and id=j.finals_release_id;
 if jsonb_typeof(p_evidence) is distinct from 'array' or jsonb_array_length(p_evidence)<>2+2*jsonb_array_length(r.manifest->'items') then raise exception 'finals_evidence_incomplete' using errcode='23514';end if;
 for e in select value from jsonb_array_elements(p_evidence) loop
  if not coalesce(jsonb_typeof(e)='object' and e ?& array['kind','sha256','bytes','bucket','key'] and jsonb_typeof(e->'kind')='string'
   and jsonb_typeof(e->'sha256')='string' and e->>'sha256' ~ '^[0-9a-f]{64}$'
   and jsonb_typeof(e->'bytes')='number' and (e->>'bytes')::bigint between 1 and 1100000000
   and jsonb_typeof(e->'bucket')='string' and e->>'bucket' ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'
   and jsonb_typeof(e->'key')='string',false) then raise exception 'finals_evidence_invalid' using errcode='23514';end if;
  h:=decode(e->>'sha256','hex');
  if e->>'kind' in ('full_res_zip','mls_zip') then
   key:='packages/'||p_org||'/'||r.id||'/'||(e->>'kind')||'/'||(e->>'sha256')||'.zip';
   if e->>'key' is distinct from key or not coalesce(jsonb_typeof(e->'entries')='number' and (e->>'entries')::integer=jsonb_array_length(r.manifest->'items'),false) then raise exception 'finals_package_evidence_invalid' using errcode='23514';end if;
   select * into p from public.media_packages where organization_id=p_org and release_id=r.id and package_type=e->>'kind' for update;
   if not found or p.status='ready' then raise exception 'finals_duplicate_evidence' using errcode='23514';end if;
   update public.media_packages set status='building' where organization_id=p_org and id=p.id;
   update public.media_packages set status='ready',bucket_name=e->>'bucket',object_key=key,package_sha256=h,byte_size=(e->>'bytes')::bigint,entry_count=(e->>'entries')::integer,ready_at=clock_timestamp() where organization_id=p_org and id=p.id;
  elsif e->>'kind' in ('gallery','mls') then
   if not coalesce(e ?& array['version_id','width','height'] and jsonb_typeof(e->'version_id')='string' and jsonb_typeof(e->'width')='number' and jsonb_typeof(e->'height')='number'
    and (e->>'width')::integer between 1 and 2048 and (e->>'height')::integer between 1 and 2048 and (e->>'bytes')::bigint<=33554432,false) then raise exception 'finals_derivative_evidence_invalid' using errcode='23514';end if;
   select * into i from public.gallery_release_items where organization_id=p_org and release_id=r.id and media_version_id=(e->>'version_id')::uuid;
   if not found then raise exception 'finals_derivative_evidence_invalid' using errcode='23514';end if;
   key:='derivatives/'||p_org||'/'||i.media_version_id||'/'||(r.manifest #>> array['transforms',e->>'kind','version'])||'/'||(e->>'sha256')||'.jpg';
   if e->>'key' is distinct from key then raise exception 'finals_derivative_evidence_invalid' using errcode='23514';end if;
   -- Duplicate evidence is rejected even when a canonical derivative was reused.
   if (select count(*) from jsonb_array_elements(p_evidence) x where x->>'kind'=e->>'kind' and x->>'version_id'=e->>'version_id')<>1 then raise exception 'finals_duplicate_evidence' using errcode='23514';end if;
   select * into d from public.media_derivatives where organization_id=p_org and id=case when e->>'kind'='gallery' then i.display_derivative_id else i.download_derivative_id end for update;
   if d.status='ready' then
    if (d.object_key,d.bucket_name,d.sha256,d.byte_size,d.width_px,d.height_px) is distinct from (key,e->>'bucket',h,(e->>'bytes')::bigint,(e->>'width')::integer,(e->>'height')::integer) then raise exception 'finals_derivative_conflict' using errcode='23514';end if;
   else
    update public.media_derivatives set status='processing' where organization_id=p_org and id=d.id;
    update public.media_derivatives set status='ready',bucket_name=e->>'bucket',object_key=key,sha256=h,byte_size=(e->>'bytes')::bigint,mime_type='image/jpeg',width_px=(e->>'width')::integer,height_px=(e->>'height')::integer,ready_at=clock_timestamp() where organization_id=p_org and id=d.id;
   end if;
  else raise exception 'finals_evidence_invalid' using errcode='23514';end if;n:=n+1;
 end loop;
 if (select count(*) from public.media_packages where organization_id=p_org and release_id=r.id and status='ready')<>2
 or exists(select 1 from public.gallery_release_items ri join public.media_derivatives md on md.organization_id=ri.organization_id and md.id in(ri.display_derivative_id,ri.download_derivative_id) where ri.organization_id=p_org and ri.release_id=r.id and md.status<>'ready') then raise exception 'finals_evidence_incomplete' using errcode='23514';end if;
 -- Rights may expire while encoding. Verify current selected versions once more.
 perform public.photo_finals_release_manifest(p_org,(r.manifest->>'booking_id')::uuid,r.property_id,r.batch_id,r.id,r.revision_number,
  (select jsonb_agg(x->'media_version_id' order by ord) from jsonb_array_elements(r.manifest->'items') with ordinality t(x,ord)));
 perform public.photo_finals_package_fence(p_org,p_job,p_lease);
 perform public.photo_finals_attempt(j,'succeeded');
 update public.media_ingest_jobs set state='review_pending',completed_at=clock_timestamp(),finals_lease_token=null,finals_lease_started_at=null,finals_lease_expires_at=null,finals_worker_id=null where organization_id=p_org and id=p_job;
 update public.gallery_releases set state='ready' where organization_id=p_org and id=r.id;
end $$;
end;
$photo_finals_encoder_revision$;

-- ============================================================================
-- End supabase/migrations/20261007140933_photo_finals_encoder_security_revision.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261007173355_catalog_resumable_stream_uploads.sql
-- ============================================================================

-- One statement: additive metadata and service-only reservation install atomically.
do $catalog_resumable_uploads$
begin
  set local lock_timeout = '5s';
  alter table public.catalog_stream_upload_claims
    add column upload_protocol text not null default 'basic',
    add column upload_size bigint,
    add column upload_fingerprint text,
    add column upload_expires_at timestamptz,
    add column upload_url text,
    add constraint catalog_stream_resumable_metadata_check check (
      (upload_protocol = 'basic' and upload_size is null and upload_fingerprint is null
        and upload_expires_at is null and upload_url is null)
      or (upload_protocol = 'tus' and upload_size between 1 and 1000000000
        and upload_size is not null and upload_fingerprint ~ '^[a-f0-9]{64}$'
        and upload_fingerprint is not null and upload_expires_at is not null
        and (upload_url is null or char_length(upload_url) between 1 and 4096))
    );

  create or replace function public.claim_catalog_resumable_upload(
    p_claim_id uuid,
    p_organization_id uuid,
    p_catalog_item_id uuid,
    p_upload_size bigint,
    p_upload_fingerprint text
  ) returns jsonb
  language plpgsql
  security invoker
  set search_path = ''
  set lock_timeout = '5s'
  as $$
  declare
    v_existing public.catalog_stream_upload_claims%rowtype;
    v_status text;
    v_expiry timestamptz;
  begin
    if p_upload_size is null or p_upload_size not between 1 and 1000000000
      or p_upload_fingerprint is null or p_upload_fingerprint !~ '^[a-f0-9]{64}$' then
      return jsonb_build_object('status', 'invalid');
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_organization_id::text, 0));
    select * into v_existing from public.catalog_stream_upload_claims
    where organization_id = p_organization_id and catalog_item_id = p_catalog_item_id
      and upload_protocol = 'tus' and upload_size = p_upload_size
      and upload_fingerprint = p_upload_fingerprint and upload_expires_at > now()
      and state in ('claimed', 'provider_unknown', 'provisioned', 'attached')
    order by created_at desc limit 1 for update;
    if found then
      return jsonb_build_object('status', 'resume', 'claim_id', v_existing.id,
        'expires_at', v_existing.upload_expires_at);
    end if;
    v_status := public.claim_catalog_stream_upload(p_claim_id, p_organization_id, p_catalog_item_id);
    if v_status <> 'claimed' then return jsonb_build_object('status', v_status); end if;
    v_expiry := date_trunc('second', now() + interval '6 hours');
    update public.catalog_stream_upload_claims
      set upload_protocol = 'tus', upload_size = p_upload_size,
        upload_fingerprint = p_upload_fingerprint, upload_expires_at = v_expiry
      where id = p_claim_id and organization_id = p_organization_id and state = 'claimed';
    if not found then raise exception 'upload reservation changed'; end if;
    return jsonb_build_object('status', 'claimed', 'claim_id', p_claim_id, 'expires_at', v_expiry);
  end;
  $$;
  revoke all on function public.claim_catalog_resumable_upload(uuid, uuid, uuid, bigint, text)
    from public, anon, authenticated;
  grant execute on function public.claim_catalog_resumable_upload(uuid, uuid, uuid, bigint, text)
    to service_role;
  comment on column public.catalog_stream_upload_claims.upload_url is
    'Private, short-lived upload capability. Service-only table; never log or project into public examples.';
end;
$catalog_resumable_uploads$;

-- ============================================================================
-- End supabase/migrations/20261007173355_catalog_resumable_stream_uploads.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261019130903_customer_booking_notice.sql
-- ============================================================================

-- Additive, opt-in rollout. No existing booking or live preference is changed.
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.organizations
  add column require_24_hour_notice boolean not null default false;
comment on column public.organizations.require_24_hour_notice is
  'Require rolling 24-hour notice for customer booking creation and online rescheduling. Existing appointments and authenticated admin scheduling are unchanged.';

create function public.customer_booking_notice_satisfied(p_start timestamptz, p_now timestamptz)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select coalesce(pg_catalog.isfinite(p_start) and pg_catalog.isfinite(p_now)
    and p_start >= p_now + interval '24 hours', false)
$$;

create function public.assert_customer_booking_notice(p_organization_id uuid, p_start timestamptz)
returns void language plpgsql security invoker set search_path = '' as $$
declare notice_required boolean;
begin
  -- Reuse the calendar writer's tenant lock. A queued writer must not pass
  -- notice validation before waiting for a conflicting schedule write.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_organization_id::text, 0));
  -- Serialize setting changes with admission. Use the current clock AFTER any
  -- lock wait, not the transaction start or the browser's old availability time.
  select require_24_hour_notice into notice_required from public.organizations
    where id = p_organization_id for share;
  if not found then
    raise exception 'Booking company not found' using errcode = 'PB003';
  end if;
  if notice_required and not public.customer_booking_notice_satisfied(p_start, clock_timestamp()) then
    raise exception 'Please choose a shoot time at least 24 hours from now'
      using errcode = 'PB006';
  end if;
end;
$$;

-- Retain the existing authenticated owner-insert policy. This narrow definer
-- trigger needs to read settings that realtors cannot SELECT under RLS. It is
-- not a callable RPC and never grants writes or trusts posted override flags.
create function public.guard_customer_booking_notice()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.public_request_id is not null
     or (pg_catalog.current_setting('role', true) = 'authenticated'
         and not public.is_organization_admin(new.organization_id)) then
    perform public.assert_customer_booking_notice(new.organization_id, new.scheduled_at);
  end if;
  return new;
end;
$$;
create trigger bookings_customer_notice_guard
  before insert on public.bookings for each row
  execute function public.guard_customer_booking_notice();

revoke all on function public.customer_booking_notice_satisfied(timestamptz,timestamptz) from public,anon,authenticated;
revoke all on function public.assert_customer_booking_notice(uuid,timestamptz) from public,anon,authenticated;
revoke all on function public.guard_customer_booking_notice() from public,anon,authenticated;
grant execute on function public.customer_booking_notice_satisfied(timestamptz,timestamptz) to service_role;
grant execute on function public.assert_customer_booking_notice(uuid,timestamptz) to service_role;
grant execute on function public.guard_customer_booking_notice() to service_role;

-- Preserve all existing lifecycle validation, locking and notice behavior.
-- Only a customer-requested schedule change gets the admission check.
create or replace function public.change_booking_with_lifecycle_notices(
  p_organization_id uuid, p_booking_id uuid, p_expected_version bigint,
  p_event text, p_initiator text, p_notices jsonb,
  p_scheduled_at timestamptz default null, p_scheduled_ends_at timestamptz default null
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  b public.bookings%rowtype;
  notice jsonb;
  notice_ids jsonb := '[]'::jsonb;
  notice_id uuid;
  seen_recipients text[] := '{}'::text[];
begin
  if p_event not in ('rescheduled', 'cancelled') or p_event is null
     or p_initiator not in ('admin', 'realtor') or p_initiator is null
     or p_expected_version is null
     or p_notices is null or jsonb_typeof(p_notices) <> 'array'
     or jsonb_array_length(p_notices) > 2 then
    raise exception 'Invalid lifecycle change' using errcode = 'PB003';
  end if;
  select * into b from public.bookings
    where id = p_booking_id and organization_id = p_organization_id for update;
  if not found or b.lifecycle_version <> p_expected_version then
    raise exception 'Booking changed; refresh before retrying' using errcode = 'PB004';
  end if;
  if b.status not in ('requested', 'confirmed') and not
     (p_event = 'cancelled' and p_initiator = 'admin' and b.status in ('shot', 'editing')) then
    raise exception 'Booking cannot be changed from this status' using errcode = 'PB003';
  end if;
  if p_event = 'rescheduled' then
    if p_initiator <> 'realtor' or b.scheduled_at is null or b.scheduled_at <= now()
       or p_scheduled_at is null or p_scheduled_at <= now()
       or p_scheduled_ends_at is distinct from p_scheduled_at + make_interval(mins => greatest(
         coalesce(round(extract(epoch from (b.scheduled_ends_at - b.scheduled_at)) / 60)::integer, 60), 60
       )) then
      raise exception 'Invalid reschedule time or duration' using errcode = 'PB003';
    end if;
    perform public.assert_customer_booking_notice(p_organization_id, p_scheduled_at);
    update public.bookings set scheduled_at = p_scheduled_at,
      scheduled_ends_at = p_scheduled_ends_at, allow_schedule_overlap = false
      where id = b.id and organization_id = b.organization_id returning * into b;
    -- Existing effect-generation bookkeeping can increment lifecycle_version.
    -- Finish it before snapshotting the notice version, as the admin aggregate
    -- does; the deferred trigger then observes the same payload and is a no-op.
    perform public.refresh_booking_effects(b.organization_id, b.id);
    select * into b from public.bookings
      where id = p_booking_id and organization_id = p_organization_id;
  else
    -- Calendar linkage remains until the canonical Calendar service confirms deletion.
    update public.bookings set status = 'cancelled'
      where id = b.id and organization_id = b.organization_id returning * into b;
  end if;

  for notice in select value from jsonb_array_elements(p_notices) loop
    if jsonb_typeof(notice) <> 'object'
       or coalesce(notice->>'recipient', '') not in ('realtor', 'admin')
       or notice->>'recipient' = any(seen_recipients)
       or jsonb_typeof(notice->'payload') is distinct from 'object'
       or coalesce(length(notice#>>'{payload,subject}'), 0) not between 1 and 998
       or coalesce(length(notice#>>'{payload,html}'), 0) not between 1 and 50000
       or coalesce(length(notice#>>'{payload,to}'), 0) > 320
       or (p_event = 'cancelled' and p_initiator = 'admin' and notice->>'recipient' <> 'realtor') then
      raise exception 'Invalid lifecycle notice' using errcode = 'PB003';
    end if;
    seen_recipients := array_append(seen_recipients, notice->>'recipient');
    if notice->>'recipient' = 'realtor' and b.suppress_realtor_notifications then
      continue;
    end if;
    insert into public.booking_lifecycle_notices(
      organization_id, booking_id, lifecycle_version, event, recipient,
      scheduled_at, payload, status, error_code
    ) values (
      b.organization_id, b.id, b.lifecycle_version, p_event, notice->>'recipient',
      b.scheduled_at, notice->'payload',
      case when nullif(btrim(notice#>>'{payload,to}'), '') is null then 'dead_letter' else 'pending' end,
      case when nullif(btrim(notice#>>'{payload,to}'), '') is null then 'missing_recipient' else null end
    ) returning id into notice_id;
    notice_ids := notice_ids || jsonb_build_array(notice_id);
  end loop;
  if (p_initiator = 'realtor' and not ('admin' = any(seen_recipients)))
     or (not b.suppress_realtor_notifications and
       (p_event = 'rescheduled' or p_initiator = 'admin') and not ('realtor' = any(seen_recipients))) then
    raise exception 'Required lifecycle notice is missing' using errcode = 'PB003';
  end if;
  return jsonb_build_object('booking_id', b.id, 'lifecycle_version', b.lifecycle_version,
    'notice_ids', notice_ids);
end;
$$;

-- ============================================================================
-- End supabase/migrations/20261019130903_customer_booking_notice.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261124205000_booking_vendor_invites.sql
-- ============================================================================

create table public.vendor_contacts (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null check (length(email) between 3 and 254 and email = lower(email)),
  name text not null check (length(name) <= 100),
  logo_url text check (length(logo_url) <= 1000 and logo_url like 'https://%'),
  primary key (organization_id, email)
);

create table public.booking_vendor_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  booking_id uuid not null,
  email text not null check (length(email) between 3 and 254 and email = lower(email)),
  name text not null check (length(name) <= 100),
  logo_url text check (length(logo_url) <= 1000 and logo_url like 'https://%'),
  instructions text not null default '' check (length(instructions) <= 1500),
  removed boolean not null default false,
  calendar_connection_id bigint,
  calendar_id text,
  google_event_id text,
  sent_fingerprint text,
  lease_until timestamptz,
  foreign key (organization_id, booking_id) references public.bookings(organization_id, id),
  unique (organization_id, booking_id, email)
);

alter table public.vendor_contacts enable row level security;
alter table public.booking_vendor_invites enable row level security;
revoke all on public.vendor_contacts, public.booking_vendor_invites from anon, authenticated, public;
grant select, insert, update, delete on public.vendor_contacts, public.booking_vendor_invites to service_role;

-- ============================================================================
-- End supabase/migrations/20261124205000_booking_vendor_invites.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261125004100_vendor_only_booking.sql
-- ============================================================================

-- Vendor-covered shoots remain on the schedule without reserving the owner's time.
alter table public.bookings add column vendor_only boolean not null default false;

-- Keep public booking availability and the atomic overlap check consistent.
create or replace function public.guard_booking_schedule_overlap()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('requested', 'confirmed', 'shot', 'editing', 'delivered')
     and new.scheduled_at is not null
     and new.scheduled_ends_at is not null then
    -- Serialize schedule writes per tenant so the check and write are atomic,
    -- including across separate Vercel/serverless invocations.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(new.organization_id::text, 0)
    );

    if not new.vendor_only and not new.allow_schedule_overlap and exists (
      select 1
      from public.bookings existing
      where existing.organization_id = new.organization_id
        and existing.id <> new.id
        and not existing.vendor_only
        and existing.status in (
          'requested', 'confirmed', 'shot', 'editing', 'delivered'
        )
        and existing.scheduled_at is not null
        and existing.scheduled_ends_at is not null
        and pg_catalog.tstzrange(
          existing.scheduled_at,
          existing.scheduled_ends_at,
          '[)'
        ) && pg_catalog.tstzrange(
          new.scheduled_at,
          new.scheduled_ends_at,
          '[)'
        )
    ) then
      raise exception 'Booking overlaps an active booking'
        using errcode = '23P01';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists bookings_schedule_overlap_guard on public.bookings;
create trigger bookings_schedule_overlap_guard
before insert or update of
  organization_id,
  status,
  scheduled_at,
  scheduled_ends_at,
  allow_schedule_overlap,
  vendor_only
on public.bookings
for each row execute function public.guard_booking_schedule_overlap();

revoke all on function public.guard_booking_schedule_overlap()
  from public, anon, authenticated;

drop policy if exists "bookings: owner or org admin insert" on public.bookings;
create policy "bookings: owner or org admin insert"
  on public.bookings for insert to authenticated with check (
    (owner_id = (select auth.uid())
      and organization_id = public.current_organization_id()
      and allow_schedule_overlap = false
      and internal_notes is null
      and vendor_only = false)
    or public.is_organization_admin(organization_id)
  );

-- Capture the attendance flag in the same transaction as booking creation and
-- its outbox. Omission preserves the existing idempotency format and edit behavior.
create or replace function public.save_admin_booking_aggregate(p_organization_id uuid,p_actor_id uuid,p_request_id uuid,p_booking_id uuid,p_expected_version bigint,p_input jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_owner uuid := (p_input->>'owner_id')::uuid;
  v_ids uuid[]; v_property uuid; v_booking uuid; v_start timestamptz := (p_input->>'scheduled_at')::timestamptz;
  v_sqft integer := (p_input->>'square_footage')::integer;
  v_basement_minutes integer := case when (p_input->>'include_basement')::boolean is true then 15 else 0 end;
  v_duration integer; v_services text[]; v_addons text[];
  v_old public.bookings%rowtype; v_request public.admin_booking_requests%rowtype;
  v_fingerprint jsonb; v_result jsonb; v_retained boolean := false; v_version bigint;
  v_vendor_only boolean := p_booking_id is null and coalesce((p_input->>'vendor_only')::boolean,false);
  v_vendor jsonb := p_input->'vendor_assignment';
  v_vendor_email text;
  previous_quote_policy text;
begin
  if not exists(select 1 from public.profiles p join public.organization_members m on m.profile_id=p.id and m.organization_id=p_organization_id where p.id=p_actor_id and p.organization_id=p_organization_id and p.archived_at is null and m.role in ('owner','admin'))
    or not exists(select 1 from public.profiles p where p.id=v_owner and p.organization_id=p_organization_id and p.role='realtor' and p.archived_at is null) then
    raise exception 'Not authorized' using errcode='PB001';
  end if;
  if p_request_id is null then raise exception 'Request key required' using errcode='PB002'; end if;
  if v_vendor_only then
    v_vendor_email := lower(btrim(v_vendor->>'email'));
    if coalesce(length(v_vendor_email),0) not between 3 and 254
      or v_vendor_email !~ '^[^[:space:]@<>,;]+@[^[:space:]@<>,;.]+([.][^[:space:]@<>,;.]+)+$' then
      raise exception 'A vendor email is required for a vendor-only shoot' using errcode='PB002';
    end if;
  end if;
  select array_agg(value::uuid order by value::uuid) into v_ids from jsonb_array_elements_text(p_input->'catalog_item_ids');
  -- Consent version gates new quotes below; it must not invalidate an already
  -- committed business request. Normalize both sides without rewriting history.
  v_fingerprint := jsonb_build_object('booking',p_booking_id,'version',p_expected_version,'input',(p_input - 'quote_policy_version') || jsonb_build_object('catalog_item_ids',to_jsonb(v_ids)));
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||p_request_id::text,2));
  select * into v_request from public.admin_booking_requests where organization_id=p_organization_id and request_id=p_request_id;
  if found then
    if v_request.actor_id<>p_actor_id or (v_request.input #- '{input,quote_policy_version}') is distinct from v_fingerprint then raise exception 'Changed request' using errcode='PB003'; end if;
    return v_request.result || '{"replayed":true}'::jsonb;
  end if;
  if p_booking_id is not null then
    select * into v_old from public.bookings where id=p_booking_id and organization_id=p_organization_id and owner_id=v_owner for update;
    if not found or p_expected_version is null or v_old.lifecycle_version<>p_expected_version or v_old.status='cancelled' then raise exception 'Booking changed; reload' using errcode='PB004'; end if;
    v_basement_minutes := v_old.basement_duration_minutes;
    v_retained := v_ids is not distinct from (select array_agg(catalog_item_id order by catalog_item_id) from public.booking_line_items where booking_id=p_booking_id);
  end if;
  if nullif(btrim(p_input->>'street_address'),'') is null or (p_booking_id is null and v_start is null) or v_sqft<0 then raise exception 'Invalid input' using errcode='PB002'; end if;
  if not v_retained then
  if p_input->>'quote_policy_version' is distinct from '2026-09-30-v1'
    or public.current_booking_quote_policy() is distinct from '2026-09-30-v1' then
    raise exception 'Booking quote changed; refresh and review before saving' using errcode='PB005';
  end if;
  if coalesce(cardinality(v_ids),0)=0 or cardinality(v_ids)<>(select count(distinct x) from unnest(v_ids) x)
    or exists(select 1 from unnest(v_ids) x left join public.catalog_items c on c.id=x and c.organization_id=p_organization_id and (c.active or exists(select 1 from public.booking_line_items l where l.booking_id=p_booking_id and l.catalog_item_id=x)) where c.id is null)
    or not exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind in ('bundle','a_la_carte'))
    or (select count(*) from public.catalog_items c where c.id=any(v_ids) and c.kind='bundle')>1 then
    raise exception 'Invalid catalog selection' using errcode='PB002';
  end if;
  if exists(select 1 from public.catalog_items a where a.id=any(v_ids) and a.kind='addon' and (
    (a.require_has_video and not exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind<>'addon' and c.is_video)) or
    (a.require_has_media and not exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind<>'addon' and (c.is_video or c.is_photo or c.is_iguide))) or
    (a.exclude_has_aerial and exists(select 1 from public.catalog_items c where c.id=any(v_ids) and c.kind<>'addon' and c.is_aerial)))) then
    raise exception 'Ineligible add-on' using errcode='PB002';
  end if;
  select greatest(sum(coalesce(l.unit_duration_minutes*l.quantity,c.duration_minutes)),60), coalesce(array_agg(coalesce(l.item_slug,c.slug) order by array_position(v_ids,c.id)) filter(where coalesce(l.item_kind,c.kind::text)<>'addon'),'{}'), coalesce(array_agg(coalesce(l.item_slug,c.slug) order by array_position(v_ids,c.id)) filter(where coalesce(l.item_kind,c.kind::text)='addon'),'{}') into v_duration,v_services,v_addons from public.catalog_items c left join public.booking_line_items l on l.booking_id=p_booking_id and l.catalog_item_id=c.id where c.id=any(v_ids);
  else
    select greatest(sum(unit_duration_minutes*quantity),60),coalesce(array_agg(item_slug) filter(where item_kind<>'addon'),'{}'),coalesce(array_agg(item_slug) filter(where item_kind='addon'),'{}') into v_duration,v_services,v_addons from public.booking_line_items where booking_id=p_booking_id;
  end if;
  v_duration := v_duration + v_basement_minutes;
  -- The write-boundary trigger rejects old bodies already in flight at cutover.
  -- Retained-item edits use reviewed historical snapshots; new/replacement
  -- selections already required the posted current quote version above.
  previous_quote_policy := pg_catalog.current_setting('pixel_booking.quote_policy', true);
  perform pg_catalog.set_config('pixel_booking.quote_policy', '2026-09-30-v1', true);
  begin
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||v_owner::text||':'||lower(btrim(p_input->>'street_address')),1));
  select id into v_property from public.properties where organization_id=p_organization_id and owner_id=v_owner and lower(btrim(street_address))=lower(btrim(p_input->>'street_address')) and city is not distinct from nullif(p_input->>'city','') and province is not distinct from coalesce(nullif(p_input->>'province',''),'ON') and postal_code is not distinct from nullif(p_input->>'postal_code','') order by created_at,id limit 1;
  if v_property is null then
    insert into public.properties(organization_id,owner_id,street_address,city,province,postal_code) values(p_organization_id,v_owner,btrim(p_input->>'street_address'),nullif(p_input->>'city',''),coalesce(nullif(p_input->>'province',''),'ON'),nullif(p_input->>'postal_code','')) returning id into v_property;
  end if;
  if p_booking_id is null then
  insert into public.bookings(organization_id,owner_id,property_id,status,scheduled_at,scheduled_ends_at,allow_schedule_overlap,services,add_ons,square_footage,unit_number,client_notes,suppress_realtor_notifications,include_basement,basement_duration_minutes,vendor_only)
  values(p_organization_id,v_owner,v_property,'confirmed',v_start,v_start+make_interval(mins=>v_duration),true,v_services,v_addons,v_sqft,nullif(p_input->>'unit_number',''),nullif(p_input->>'client_notes',''),coalesce((p_input->>'suppress_realtor_notifications')::boolean,false),(p_input->>'include_basement')::boolean,v_basement_minutes,v_vendor_only) returning id,lifecycle_version into v_booking,v_version;
  if v_vendor_only then
    insert into public.booking_vendor_invites(organization_id,booking_id,email,name,logo_url,instructions)
    values(p_organization_id,v_booking,v_vendor_email,coalesce(v_vendor->>'name',''),v_vendor->>'logo_url',coalesce(v_vendor->>'instructions',''));
    if (v_vendor->>'save')::boolean is true then
      insert into public.vendor_contacts(organization_id,email,name,logo_url)
      values(p_organization_id,v_vendor_email,coalesce(v_vendor->>'name',''),v_vendor->>'logo_url')
      on conflict (organization_id,email) do update set name=excluded.name,logo_url=excluded.logo_url;
    end if;
  end if;
  else
    update public.bookings set property_id=v_property,scheduled_at=v_start,scheduled_ends_at=case when v_retained and v_old.scheduled_at is not null and v_old.scheduled_ends_at is not null then v_start+(v_old.scheduled_ends_at-v_old.scheduled_at) else v_start+make_interval(mins=>v_duration) end,allow_schedule_overlap=true,services=v_services,add_ons=v_addons,square_footage=v_sqft,unit_number=nullif(p_input->>'unit_number',''),client_notes=nullif(p_input->>'client_notes','') where id=p_booking_id returning id,lifecycle_version into v_booking,v_version;
  end if;
  if not v_retained then
    delete from public.booking_line_items where booking_id=v_booking and not (catalog_item_id=any(v_ids));
  insert into public.booking_line_items(booking_id,catalog_item_id,item_name,item_slug,item_kind,quantity,unit_price_cents,unit_duration_minutes)
  select v_booking,id,name,slug,kind::text,1,public.catalog_booking_price_cents(c,v_sqft),duration_minutes from public.catalog_items c where id=any(v_ids) and not exists(select 1 from public.booking_line_items l where l.booking_id=v_booking and l.catalog_item_id=c.id);
  end if;
  if p_input ? 'contact_name' then
    if nullif(btrim(p_input->>'contact_name'),'') is null then raise exception 'Contact name required' using errcode='PB002'; end if;
    update public.profiles set full_name=btrim(p_input->>'contact_name'),phone=nullif(p_input->>'contact_phone',''),brokerage=nullif(p_input->>'brokerage','') where id=v_owner and organization_id=p_organization_id;
  end if;
  if p_booking_id is null then
    insert into public.integration_jobs(organization_id,booking_id,job_type,idempotency_key,payload)
    select p_organization_id,v_booking,j.kind,'booking:'||v_booking||':'||j.kind||':admin-v1',
      jsonb_build_object(
        'schema_version',1,'booking_id',v_booking,'organization_id',p_organization_id,'public_request_id',p_request_id,
        'app_url',coalesce(p_input->>'app_url',''),
        'organization',jsonb_build_object('name',o.name,'from_name',coalesce(nullif(o.email_from_name,''),o.name),
          'reply_to_email',coalesce(nullif(o.reply_to_email,''),nullif(o.admin_notification_email,''),nullif(p_input->>'admin_notification_email','')),
          'admin_notification_email',coalesce(nullif(o.admin_notification_email,''),nullif(p_input->>'admin_notification_email',''))),
        'realtor',jsonb_build_object('id',p.id,'email',p.email,'full_name',coalesce(nullif(p.full_name,''),p.email),'phone',p.phone,'brokerage',p.brokerage,'delivery_cc_emails',coalesce(p.delivery_cc_emails,'{}'::text[])),
        'property',jsonb_build_object('street_address',a.street_address,'city',a.city,'postal_code',a.postal_code,'unit_number',b.unit_number),
        'booking',jsonb_build_object('scheduled_at',b.scheduled_at,'scheduled_ends_at',b.scheduled_ends_at,'square_footage',b.square_footage,'is_vacant',b.is_vacant,'include_basement',b.include_basement,'client_notes',coalesce(b.client_notes,'')),
        'line_items',(select jsonb_agg(jsonb_build_object('catalog_item_id',l.catalog_item_id,'name',l.item_name,'slug',l.item_slug,'kind',l.item_kind,'quantity',l.quantity,'unit_price_cents',l.unit_price_cents,'unit_duration_minutes',l.unit_duration_minutes) order by array_position(v_ids,l.catalog_item_id)) from public.booking_line_items l where l.booking_id=v_booking))
    from public.bookings b join public.properties a on a.id=b.property_id and a.organization_id=b.organization_id
    join public.organizations o on o.id=b.organization_id join public.profiles p on p.id=b.owner_id and p.organization_id=b.organization_id
    cross join (values ('google_calendar.event.create'),('email.booking.confirmation'),('email.admin.new_booking'),('push.admin.new_booking'),('quickbooks.invoice.create')) j(kind)
    where b.id=v_booking and (j.kind<>'quickbooks.invoice.create' or o.invoice_timing='at_booking');
  end if;
  -- Migration-safe hook: finish effect bookkeeping on final snapshots before
  -- capturing CAS. Deferred triggers subsequently see the same payload (no-op).
  if to_regprocedure('public.refresh_booking_effects(uuid,uuid)') is not null then
    execute 'select public.refresh_booking_effects($1,$2)' using p_organization_id,v_booking;
  end if;
  select lifecycle_version into v_version from public.bookings where id=v_booking and organization_id=p_organization_id;
  v_result := jsonb_build_object('booking_id',v_booking,'property_id',v_property,'lifecycle_version',v_version,'replayed',false);
  insert into public.admin_booking_requests values(p_organization_id,p_request_id,p_actor_id,v_fingerprint,v_booking,v_result);
  exception when others then
    perform pg_catalog.set_config('pixel_booking.quote_policy', coalesce(previous_quote_policy, ''), true);
    raise;
  end;
  perform pg_catalog.set_config('pixel_booking.quote_policy', coalesce(previous_quote_policy, ''), true);
  return v_result;
end $$;
revoke all on function public.save_admin_booking_aggregate(uuid,uuid,uuid,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.save_admin_booking_aggregate(uuid,uuid,uuid,uuid,bigint,jsonb) to service_role;

-- Activate only after all quote/snapshot functions and columns are installed.
-- Legacy public writers remain replay-only; versioned forms must reconfirm.
create or replace function public.current_booking_quote_policy()
returns text language sql stable security invoker set search_path = '' as $$ select '2026-09-30-v1'::text $$;
revoke all on function public.current_booking_quote_policy() from public,anon,authenticated;
grant execute on function public.current_booking_quote_policy() to service_role;

-- Require replacement coverage before the last active vendor is removed.
-- A row lock serializes removals for the same shoot, including separate admins.
create function public.guard_vendor_only_coverage()
returns trigger language plpgsql set search_path='' as $$
declare must_keep_vendor boolean;
begin
  if old.removed then
    if TG_OP = 'DELETE' then return old; end if;
    return new;
  end if;
  if TG_OP = 'UPDATE' then
    if not new.removed then return new; end if;
  end if;
  select b.vendor_only and b.status <> 'cancelled' into must_keep_vendor
    from public.bookings b
    where b.organization_id=old.organization_id and b.id=old.booking_id for update;
  if must_keep_vendor and not exists(
    select 1 from public.booking_vendor_invites i
    where i.organization_id=old.organization_id and i.booking_id=old.booking_id
      and i.id<>old.id and not i.removed
  ) then
    raise exception 'Add a replacement vendor before removing the last vendor' using errcode='PB006';
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger booking_vendor_only_coverage_guard
  before delete or update of removed on public.booking_vendor_invites
  for each row execute function public.guard_vendor_only_coverage();
revoke all on function public.guard_vendor_only_coverage() from public, anon, authenticated;

-- ============================================================================
-- End supabase/migrations/20261125004100_vendor_only_booking.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261129163000_calendar_booking_address.sql
-- ============================================================================

-- Narrow, service-only edit. Do not reprice an existing shoot or rename a
-- property that may be shared by another booking.
create function public.save_admin_booking_address(
  p_organization_id uuid, p_actor_id uuid, p_booking_id uuid,
  p_request_id uuid, p_expected_version bigint, p_street text, p_unit text,
  p_city text, p_province text, p_postal text
) returns jsonb language plpgsql security invoker set search_path=''
as $$
declare
  b public.bookings%rowtype;
  prior public.admin_booking_requests%rowtype;
  street text := nullif(btrim(p_street),'');
  unit_no text := nullif(btrim(p_unit),'');
  town text := nullif(btrim(p_city),'');
  region text := coalesce(nullif(btrim(p_province),''),'ON');
  postal text := nullif(btrim(p_postal),'');
  target uuid; fingerprint jsonb; result jsonb; changed boolean;
  previous_quote_policy text;
begin
  if not exists (select 1 from public.profiles p join public.organization_members m
     on m.profile_id=p.id and m.organization_id=p.organization_id
     where p.id=p_actor_id and p.organization_id=p_organization_id
       and p.archived_at is null and m.role in ('owner','admin')) then
    raise exception 'Not authorized' using errcode='PB001';
  end if;
  if p_request_id is null or p_expected_version is null or p_expected_version<1
     or street is null or length(street)>300 or length(unit_no)>60
     or length(town)>150 or length(region)>100 or length(postal)>30 then
    raise exception 'Invalid address edit' using errcode='PB002';
  end if;
  fingerprint := jsonb_build_object('operation','address','booking',p_booking_id,
    'version',p_expected_version,'street',street,'unit',unit_no,'city',town,'province',region,'postal',postal);
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||p_request_id::text,2));
  select * into prior from public.admin_booking_requests where organization_id=p_organization_id and request_id=p_request_id;
  if found then
    if prior.actor_id<>p_actor_id or prior.input is distinct from fingerprint then
      raise exception 'Changed request' using errcode='PB003';
    end if;
    return prior.result || '{"replayed":true}'::jsonb;
  end if;
  select * into b from public.bookings where id=p_booking_id and organization_id=p_organization_id for update;
  if not found or b.status='cancelled' or b.lifecycle_version<>p_expected_version then
    raise exception 'Booking changed; reload' using errcode='PB004';
  end if;
  -- Same lock and property identity as the admin full editor. Prefer the
  -- current row when duplicate historical records exist, e.g. a unit-only edit.
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':'||b.owner_id::text||':'||lower(street),1));
  select p.id into target from public.properties p
    where p.organization_id=p_organization_id and p.owner_id=b.owner_id
      and lower(btrim(p.street_address))=lower(street) and p.city is not distinct from town
      and p.province is not distinct from region and p.postal_code is not distinct from postal
    order by (p.id=b.property_id) desc,p.created_at,p.id limit 1;
  if target is null then
    insert into public.properties(organization_id,owner_id,street_address,city,province,postal_code)
      values(p_organization_id,b.owner_id,street,town,region,postal) returning id into target;
  end if;
  changed := (b.property_id,b.unit_number) is distinct from (target,unit_no);
  if changed then
    -- Some older provider identifiers are plain text or have only independent
    -- booking/property FKs. Never carry a tour or media package to a different
    -- street *or unit*; leave reconciliation to the full job workflow.
    if nullif(btrim(b.iguide_id),'') is not null or nullif(btrim(b.iguide_portal_id),'') is not null
       or nullif(btrim(b.fotello_listing_id),'') is not null
       or exists(select 1 from public.iguide_jobs j where j.organization_id=p_organization_id and j.booking_id=b.id)
       or exists(select 1 from public.deliverables d where d.organization_id=p_organization_id and d.booking_id=b.id)
       or exists(select 1 from public.media_batches m where m.organization_id=p_organization_id and m.booking_id=b.id)
       or exists(select 1 from public.autoenhance_batches a where a.organization_id=p_organization_id and a.booking_id=b.id)
       or exists(select 1 from public.listing_websites w where w.organization_id=p_organization_id and
            (w.booking_id=b.id or (w.booking_id is null and w.property_id=b.property_id))) then
      raise exception 'Linked media needs review before changing the shoot address' using errcode='PB007';
    end if;
    update public.bookings set property_id=target,unit_number=unit_no
      where id=b.id and organization_id=p_organization_id;
    perform public.refresh_booking_effects(p_organization_id,b.id);
  end if;
  result := jsonb_build_object('changed',changed,'replayed',false,'property_id',target,
    'lifecycle_version',(select lifecycle_version from public.bookings where id=b.id and organization_id=p_organization_id));
  -- Match the existing admin writer's transaction-local quote marker. Set it
  -- only at the guarded receipt, then restore it even if the trigger refuses
  -- the write. A paused or upgraded policy still rolls the whole edit back.
  previous_quote_policy := pg_catalog.current_setting('pixel_booking.quote_policy', true);
  perform pg_catalog.set_config('pixel_booking.quote_policy', '2026-09-30-v1', true);
  begin
    insert into public.admin_booking_requests(organization_id,request_id,actor_id,input,booking_id,result)
      values(p_organization_id,p_request_id,p_actor_id,fingerprint,b.id,result);
  exception when others then
    perform pg_catalog.set_config('pixel_booking.quote_policy', coalesce(previous_quote_policy, ''), true);
    raise;
  end;
  perform pg_catalog.set_config('pixel_booking.quote_policy', coalesce(previous_quote_policy, ''), true);
  return result;
end $$;
revoke all on function public.save_admin_booking_address(uuid,uuid,uuid,uuid,bigint,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.save_admin_booking_address(uuid,uuid,uuid,uuid,bigint,text,text,text,text,text) to service_role;
notify pgrst,'reload schema';

-- ============================================================================
-- End supabase/migrations/20261129163000_calendar_booking_address.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261214200013_photo_finals_legacy_organization.sql
-- ============================================================================

-- Compatibility with the existing Pixel Blaster organization identifier.
-- Protected by the same runtime allowlists, current membership/ownership,
-- rights, and booking checks. All non-organization identifiers remain v4.
create function public.photo_finals_scoped_identifiers(p_org text, variadic ids text[])
returns void language plpgsql immutable set search_path='' as $$
begin
 if p_org is distinct from '00000000-0000-0000-0000-000000000001' then
  perform public.photo_finals_identifiers(p_org);
 end if;
 perform public.photo_finals_identifiers(variadic ids);
end $$;
revoke all on function public.photo_finals_scoped_identifiers(text,text[]) from public, anon, authenticated;
grant execute on function public.photo_finals_scoped_identifiers(text,text[]) to service_role;


create or replace function public.photo_finals_release_manifest(p_org uuid,p_booking uuid,p_property uuid,p_batch uuid,p_release uuid,p_revision integer,p_versions jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v public.media_versions; item jsonb; items jsonb:='[]'; n integer:=0; total bigint:=0; assets uuid[]:='{}';
begin
 perform public.photo_finals_scoped_identifiers(p_org::text,p_booking::text,p_property::text,p_batch::text,p_release::text);
 if jsonb_typeof(p_versions) is distinct from 'array' or jsonb_array_length(p_versions) not between 1 and 100 then raise exception 'finals_selection_invalid' using errcode='22023';end if;
 if not exists(select 1 from public.media_batches where organization_id=p_org and id=p_batch and property_id=p_property and booking_id=p_booking)
 or not exists(select 1 from public.bookings where organization_id=p_org and id=p_booking and property_id=p_property) then raise exception 'finals_booking_denied' using errcode='42501';end if;
 perform public.photo_finals_identifiers(variadic array(select value from jsonb_array_elements_text(p_versions)));
 -- Sorted locks avoid reversed-selection deadlocks; output uses submitted ordinality.
 perform 1 from public.media_versions where organization_id=p_org and id in(select value::uuid from jsonb_array_elements_text(p_versions)) order by id for share;
 for item in select value from jsonb_array_elements(p_versions) loop
  if jsonb_typeof(item) is distinct from 'string' then raise exception 'finals_selection_invalid' using errcode='22023';end if;
  select * into v from public.media_versions where organization_id=p_org and id=(item#>>'{}')::uuid and property_id=p_property and batch_id=p_batch;
  if not found or not coalesce(v.ingest_state in ('accepted','deriving','review_pending') and v.object_tier='master'
   and v.mime_type='image/jpeg' and v.accepted_at<=clock_timestamp() and v.byte_size between 1 and 33554432
   and v.width_px between 1 and 16384 and v.height_px between 1 and 16384 and v.width_px::bigint*v.height_px<=100000000
   and v.bucket_name is not null and octet_length(v.sha256)=32
   and v.object_key='masters/'||p_org||'/'||v.asset_id||'/'||v.id||'/'||encode(v.sha256,'hex')||'.jpg'
   and (v.rights_effective_at is null or v.rights_effective_at<=clock_timestamp())
   and (v.rights_expires_at is null or v.rights_expires_at>clock_timestamp()),false)
   or v.asset_id=any(assets) then raise exception 'finals_selection_invalid' using errcode='23514';end if;
  perform public.photo_finals_identifiers(v.id::text,v.asset_id::text);
  assets:=array_append(assets,v.asset_id);total:=total+v.byte_size;
  if total>1073741824 then raise exception 'finals_selection_bound' using errcode='54000';end if;
  items:=items||jsonb_build_array(jsonb_build_object('position',n,'media_version_id',v.id,'asset_id',v.asset_id,'version_number',v.version_number,
   'display_filename',lpad((n+1)::text,3,'0')||'.jpg','bucket_name',v.bucket_name,'object_key',v.object_key,'sha256',encode(v.sha256,'hex'),
   'byte_size',v.byte_size,'mime_type',v.mime_type,'width_px',v.width_px,'height_px',v.height_px,'edit_class',v.edit_class,'disclosure_class',v.disclosure_class,
   'rights_effective_at',v.rights_effective_at,'rights_expires_at',v.rights_expires_at));n:=n+1;
 end loop;
 return jsonb_build_object('kind','finished_jpeg_release.v2','manifest_version',2,'organization_id',p_org,'booking_id',p_booking,'property_id',p_property,
  'batch_id',p_batch,'release_id',p_release,'revision_number',p_revision,'transforms',public.photo_finals_transform_specs(),'items',items);
end $$;

create or replace function public.photo_finals_prepare_release(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_batch uuid,p_release uuid,p_expected_revision integer,p_versions jsonb)
returns public.gallery_releases language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare r public.gallery_releases; prev public.gallery_releases; m jsonb; item jsonb; d uuid; download_id uuid;
begin
 perform public.photo_finals_scoped_identifiers(p_org::text,p_actor::text,p_booking::text,p_property::text,p_batch::text,p_release::text);
 if jsonb_typeof(p_versions) is distinct from 'array' then raise exception 'finals_selection_invalid' using errcode='22023';end if;
 perform public.photo_finals_identifiers(variadic array(select value from jsonb_array_elements_text(p_versions)));
 perform public.photo_finals_release_actor(p_org,p_actor);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals-release:'||p_org||':'||p_batch,0));
 perform 1 from public.media_batches where organization_id=p_org and id=p_batch and booking_id=p_booking and property_id=p_property;
 if not found then raise exception 'finals_booking_denied' using errcode='42501';end if;
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release;
 if found then
  if r.batch_id is distinct from p_batch or r.property_id is distinct from p_property or r.revision_number is distinct from p_expected_revision+1
   or (select jsonb_agg(x->'media_version_id' order by ord) from jsonb_array_elements(r.manifest->'items') with ordinality as t(x,ord)) is distinct from p_versions
   then raise exception 'finals_release_replay_conflict' using errcode='23514';end if;return r;
 end if;
 select * into prev from public.gallery_releases where organization_id=p_org and property_id=p_property and batch_id=p_batch order by revision_number desc limit 1;
 if p_expected_revision is null or coalesce(prev.revision_number,0)<>p_expected_revision then raise exception 'finals_stale_revision' using errcode='40001';end if;
 m:=public.photo_finals_release_manifest(p_org,p_booking,p_property,p_batch,p_release,p_expected_revision+1,p_versions);
 insert into public.gallery_releases(id,organization_id,property_id,batch_id,revision_number,supersedes_release_id,manifest_version,manifest,manifest_sha256,created_by)
 values(p_release,p_org,p_property,p_batch,p_expected_revision+1,prev.id,2,m,pg_catalog.sha256(convert_to(m::text,'UTF8')),p_actor) returning * into r;
 for item in select value from jsonb_array_elements(m->'items') loop
  insert into public.media_derivatives(organization_id,property_id,batch_id,source_version_id,profile_id,profile_version,derivative_class,profile_status)
  values(p_org,p_property,p_batch,(item->>'media_version_id')::uuid,'web.listing.2048.v1',2,'web','defined') on conflict(organization_id,source_version_id,profile_id,profile_version) do nothing;
  select id into d from public.media_derivatives where organization_id=p_org and source_version_id=(item->>'media_version_id')::uuid and profile_id='web.listing.2048.v1' and profile_version=2;
  insert into public.media_derivatives(organization_id,property_id,batch_id,source_version_id,profile_id,profile_version,derivative_class,profile_status)
  values(p_org,p_property,p_batch,(item->>'media_version_id')::uuid,'ontario.proptx.provisional.2026-08-11.v1',2,'mls','provisional') on conflict(organization_id,source_version_id,profile_id,profile_version) do nothing;
  select id into download_id from public.media_derivatives where organization_id=p_org and source_version_id=(item->>'media_version_id')::uuid and profile_id='ontario.proptx.provisional.2026-08-11.v1' and profile_version=2;
  insert into public.gallery_release_items(organization_id,property_id,batch_id,release_id,media_version_id,display_derivative_id,download_derivative_id,position,display_filename)
  values(p_org,p_property,p_batch,r.id,(item->>'media_version_id')::uuid,d,download_id,(item->>'position')::integer,item->>'display_filename');
 end loop;
 update public.gallery_releases set state='review_pending' where organization_id=p_org and id=r.id returning * into r;return r;
end $$;

create or replace function public.photo_finals_approve_release(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_release uuid,p_revision integer,p_hash text)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare r public.gallery_releases; m jsonb; b public.media_batches; ids jsonb; j uuid;
begin
 perform public.photo_finals_scoped_identifiers(p_org::text,p_actor::text,p_booking::text,p_property::text,p_release::text);
 perform public.photo_finals_release_actor(p_org,p_actor);
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release;
 if not found or r.property_id is distinct from p_property or not exists(select 1 from public.media_batches where organization_id=p_org and id=r.batch_id and booking_id=p_booking and property_id=p_property) then raise exception 'finals_release_denied' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals-release:'||p_org||':'||r.batch_id,0));
 select * into b from public.media_batches where organization_id=p_org and id=r.batch_id;
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release for update;
 if p_revision is distinct from r.revision_number or p_hash is distinct from encode(r.manifest_sha256,'hex') then raise exception 'finals_stale_selection' using errcode='40001';end if;
 if r.approved_at is not null then
  select id into j from public.media_ingest_jobs where organization_id=p_org and finals_release_id=r.id;
  if j is null then raise exception 'finals_job_missing' using errcode='23514';end if;
  return jsonb_build_object('id',r.id,'state',r.state,'job_id',j);
 end if;
 if r.state<>'review_pending' or exists(select 1 from public.gallery_releases where organization_id=p_org and batch_id=r.batch_id and revision_number>r.revision_number) then raise exception 'finals_stale_revision' using errcode='40001';end if;
 select jsonb_agg(to_jsonb(media_version_id) order by position) into ids from public.gallery_release_items where organization_id=p_org and release_id=r.id;
 m:=public.photo_finals_release_manifest(p_org,b.booking_id,r.property_id,r.batch_id,r.id,r.revision_number,ids);
 if m is distinct from r.manifest or pg_catalog.sha256(convert_to(m::text,'UTF8')) is distinct from r.manifest_sha256 or exists(select 1 from public.gallery_release_items i where i.organization_id=p_org and i.release_id=r.id and
  (i.position not between 0 and jsonb_array_length(ids)-1 or i.display_filename<>lpad((i.position+1)::text,3,'0')||'.jpg'
   or not exists(select 1 from public.media_derivatives d where d.organization_id=p_org and d.id=i.display_derivative_id and d.source_version_id=i.media_version_id and d.profile_id='web.listing.2048.v1' and d.profile_version=2)
   or not exists(select 1 from public.media_derivatives d where d.organization_id=p_org and d.id=i.download_derivative_id and d.source_version_id=i.media_version_id and d.profile_id='ontario.proptx.provisional.2026-08-11.v1' and d.profile_version=2))) then raise exception 'finals_stale_selection' using errcode='40001';end if;
 update public.gallery_release_items set approval_state='approved',approved_by=p_actor,approved_at=clock_timestamp() where organization_id=p_org and release_id=r.id;
 update public.gallery_releases set state='approved',approved_by=p_actor,approved_at=clock_timestamp() where organization_id=p_org and id=r.id;
 insert into public.media_packages(organization_id,property_id,batch_id,release_id,package_type,manifest_sha256)
 select p_org,r.property_id,r.batch_id,r.id,x,r.manifest_sha256 from unnest(array['full_res_zip','mls_zip']) x;
 insert into public.media_ingest_jobs(organization_id,property_id,batch_id,job_kind,idempotency_key,finals_release_id,finals_actor_id)
 values(p_org,r.property_id,r.batch_id,'package','finals_package:'||r.id,r.id,p_actor) returning id into j;
 update public.gallery_releases set state='packaging' where organization_id=p_org and id=r.id;
 return jsonb_build_object('id',r.id,'state','packaging','job_id',j);
end $$;

create or replace function public.photo_finals_index_hash(p_index jsonb) returns text language plpgsql immutable set search_path='' as $$
declare n bigint; c integer; b bytea;
begin
 if not coalesce(jsonb_typeof(p_index)='object' and p_index->'version'='1'::jsonb and p_index->'chunk_size'='131072'::jsonb
 and jsonb_typeof(p_index->'byte_size')='number' and (p_index->>'byte_size')::numeric=trunc((p_index->>'byte_size')::numeric)
 and (p_index->>'byte_size')::bigint between 1 and 1100000000
 and p_index->>'manifest_sha256' ~ '^[0-9a-f]{64}$' and p_index->>'package_sha256' ~ '^[0-9a-f]{64}$'
 and p_index->>'digests' ~ '^[0-9a-f]+$',false) then raise exception 'finals_index_invalid' using errcode='23514';end if;
 perform public.photo_finals_scoped_identifiers(p_index->>'organization_id',p_index->>'package_id',p_index->>'release_id');
 n:=(p_index->>'byte_size')::bigint;c:=((n+131071)/131072)::integer;
 if p_index->'chunk_count' is distinct from to_jsonb(c) or length(p_index->>'digests')<>c*64 then raise exception 'finals_index_geometry' using errcode='23514';end if;
 b:=convert_to('PFCHIDX1','UTF8')||uuid_send((p_index->>'organization_id')::uuid)||uuid_send((p_index->>'package_id')::uuid)||uuid_send((p_index->>'release_id')::uuid)
 ||decode(p_index->>'manifest_sha256','hex')||decode(p_index->>'package_sha256','hex')||int8send(n)||int4send(131072)||int4send(c)||decode(p_index->>'digests','hex');
 return encode(sha256(b),'hex');
end $$;

-- ============================================================================
-- End supabase/migrations/20261214200013_photo_finals_legacy_organization.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261216185032_realtor_verified_methods.sql
-- ============================================================================

-- Only verified, explicitly enrolled identifiers belong here. Legacy contact
-- numbers and delivery CCs never become login credentials by migration.
create table public.realtor_login_methods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  profile_id uuid not null,
  kind text not null check (kind in ('email','phone')),
  can_login boolean not null check (kind='email' or can_login),
  identifier text not null check (length(identifier) between 3 and 254 and identifier=lower(trim(identifier))),
  verified_at timestamptz not null default now(),
  unique (profile_id,kind,identifier),
  unique (organization_id,profile_id,id),
  foreign key (organization_id,profile_id) references public.profiles(organization_id,id) on delete cascade
);

create unique index realtor_unique_login on public.realtor_login_methods(kind,identifier) where can_login;

-- Only the latest challenge for an owner can succeed. Retain a short send
-- history without keeping expired codes or contact details indefinitely.
create table public.realtor_method_challenges (
  id uuid primary key,
  organization_id uuid not null,
  profile_id uuid not null,
  kind text not null check (kind in ('email','phone')),
  can_login boolean not null check (kind='email' or can_login),
  identifier text not null,
  proof text not null check (proof ~ '^[0-9a-f]{64}$'),
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  consumed boolean not null default false,
  foreign key (organization_id,profile_id) references public.profiles(organization_id,id) on delete cascade
);
create index realtor_challenges_owner on public.realtor_method_challenges(organization_id,profile_id,created_at);
create index realtor_challenges_destination on public.realtor_method_challenges(identifier,created_at);
create index realtor_challenges_expiry on public.realtor_method_challenges(created_at);

alter table public.realtor_login_methods enable row level security;
alter table public.realtor_method_challenges enable row level security;
revoke all on public.realtor_login_methods, public.realtor_method_challenges from public, anon, authenticated;
grant select, insert, delete on public.realtor_login_methods to service_role;
grant select, insert, update, delete on public.realtor_method_challenges to service_role;

-- Return no account for a shared number, including a later primary-number
-- change that collides with an existing alias. Never change Auth passwords.
create function public.resolve_realtor_login(p_org uuid, p_kind text, p_identifier text)
returns table(id uuid, email text)
language sql stable security invoker set search_path = '' as $$
  with matches as (
    select p.id, p.email
    from public.profiles p
    where p.organization_id=p_org and p.role='realtor' and p.archived_at is null
      and ((p_kind='email' and lower(trim(p.email))=p_identifier)
        or (p_kind='phone' and p_identifier ~ '^[0-9]{10}$' and
          regexp_replace(p.phone,'[^0-9]','','g') in (p_identifier,'1'||p_identifier)))
    union
    select p.id,p.email
    from public.realtor_login_methods m join public.profiles p
      on p.id=m.profile_id and p.organization_id=m.organization_id
    where m.organization_id=p_org and p.role='realtor' and p.archived_at is null
      and m.can_login and m.kind=p_kind and m.identifier=p_identifier
      and (p_kind <> 'email' or not exists (
        select 1 from public.profiles owner where lower(trim(owner.email))=p_identifier and owner.id<>m.profile_id
      ))
  )
  select * from matches where (select count(*) from matches)=1
$$;

create function public.begin_realtor_method(p_org uuid,p_owner uuid,p_id uuid,p_kind text,p_identifier text,p_login boolean,p_proof text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if (p_kind='phone' and not p_login) or p_kind not in ('email','phone') or p_identifier is null or length(p_identifier)>254
    or p_identifier<>lower(trim(p_identifier))
    or (p_kind='phone' and p_identifier !~ '^[0-9]{10}$')
    or (p_kind='email' and p_identifier !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') then
    return false;
  end if;
  perform 1 from public.profiles where id=p_owner and organization_id=p_org
    and role='realtor' and archived_at is null for update;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_identifier, 812));
  delete from public.realtor_method_challenges where created_at < now()-interval '1 day';
  if exists (select 1 from public.realtor_method_challenges where
    (profile_id=p_owner or identifier=p_identifier) and created_at>now()-interval '60 seconds')
    or (select count(*) from public.realtor_method_challenges where
      (profile_id=p_owner or identifier=p_identifier) and created_at>now()-interval '1 hour')>=5
    or (select count(*) from public.realtor_login_methods where organization_id=p_org and profile_id=p_owner)>=8
  then return false; end if;
  update public.realtor_method_challenges set consumed=true where profile_id=p_owner and not consumed;
  insert into public.realtor_method_challenges(id,organization_id,profile_id,kind,identifier,can_login,proof)
    values(p_id,p_org,p_owner,p_kind,p_identifier,p_login,p_proof);
  return true;
end $$;

create function public.finish_realtor_method(p_org uuid,p_owner uuid,p_id uuid,p_proof text)
returns text language plpgsql security invoker set search_path='' as $$
declare c public.realtor_method_challenges%rowtype;
begin
  perform 1 from public.profiles where id=p_owner and organization_id=p_org and role='realtor'
    and archived_at is null for update;
  if not found then return 'invalid'; end if;
  select * into c from public.realtor_method_challenges
    where id=p_id and organization_id=p_org and profile_id=p_owner and not consumed
    and attempts<5 and created_at>now()-interval '10 minutes' for update;
  if not found then return 'invalid'; end if;
  if c.proof is distinct from p_proof then
    update public.realtor_method_challenges set attempts=attempts+1 where id=p_id;
    return 'invalid';
  end if;
  update public.realtor_method_challenges set consumed=true where id=p_id;
  if c.can_login and exists(select 1 from public.profiles p where
    (c.kind='email' and lower(trim(p.email))=c.identifier)
    or (c.kind='phone' and p.organization_id=p_org and
        regexp_replace(p.phone,'[^0-9]','','g') in (c.identifier,'1'||c.identifier)))
  then return 'unavailable'; end if;
  insert into public.realtor_login_methods(organization_id,profile_id,kind,identifier,can_login)
    values (p_org,p_owner,c.kind,c.identifier,c.can_login) on conflict do nothing;
  if not found then return 'unavailable'; end if;
  return 'verified';
end $$;

revoke all on function public.resolve_realtor_login(uuid,text,text),
  public.begin_realtor_method(uuid,uuid,uuid,text,text,boolean,text),
  public.finish_realtor_method(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.resolve_realtor_login(uuid,text,text),
  public.begin_realtor_method(uuid,uuid,uuid,text,text,boolean,text),
  public.finish_realtor_method(uuid,uuid,uuid,text) to service_role;

-- ============================================================================
-- End supabase/migrations/20261216185032_realtor_verified_methods.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261216185949_realtor_email_preferences.sql
-- ============================================================================

-- A choice refers to an owned verified contact, never a submitted address.
-- Removing a contact resets just its channels to the primary inbox.
create table public.realtor_email_preferences (
  organization_id uuid not null,
  profile_id uuid not null,
  channel text not null check (channel in ('booking','delivery','billing','delivery_cc')),
  method_id uuid not null,
  primary key(organization_id,profile_id,channel,method_id),
  foreign key(organization_id,profile_id,method_id)
    references public.realtor_login_methods(organization_id,profile_id,id) on delete cascade
);
create unique index realtor_email_primary_route on public.realtor_email_preferences(organization_id,profile_id,channel)
 where channel<>'delivery_cc';
create index realtor_email_contact on public.realtor_email_preferences(organization_id,profile_id,method_id);
alter table public.realtor_email_preferences enable row level security;
revoke all on public.realtor_email_preferences from public,anon,authenticated;
grant select,insert,delete on public.realtor_email_preferences to service_role;

create function public.save_realtor_preferences(p_org uuid,p_owner uuid,p_choices jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.profiles where organization_id=p_org and id=p_owner
    and role='realtor' and archived_at is null for update;
  if not found or jsonb_typeof(p_choices) is distinct from 'array' or jsonb_array_length(p_choices)>11 then
    return false;
  end if;
  if exists(
    select 1 from jsonb_to_recordset(p_choices) c(channel text,method_id uuid)
    left join public.realtor_login_methods m on m.organization_id=p_org and m.profile_id=p_owner
      and m.id=c.method_id and m.kind='email'
    where m.id is null or c.channel is null or c.channel not in ('booking','billing','delivery','delivery_cc')
  ) then return false; end if;
  delete from public.realtor_email_preferences where organization_id=p_org and profile_id=p_owner;
  insert into public.realtor_email_preferences(organization_id,profile_id,channel,method_id)
    select p_org,p_owner,c.channel,c.method_id from jsonb_to_recordset(p_choices) c(channel text,method_id uuid);
  return true;
end $$;

create function public.booking_email_routes(p_org uuid,p_booking uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select case when count(*)>0 then jsonb_build_object(
    'booking',coalesce(max(m.identifier) filter(where c.channel='booking'),max(p.email)),
    'delivery',coalesce(max(m.identifier) filter(where c.channel='delivery'),max(p.email)),
    'billing',coalesce(max(m.identifier) filter(where c.channel='billing'),max(p.email)),
    'copies',coalesce(jsonb_agg(m.identifier order by m.identifier) filter(where c.channel='delivery_cc'),'[]'::jsonb)
  ) end
  from public.bookings b
  join public.profiles p on p.organization_id=b.organization_id and p.id=b.owner_id
    and p.role='realtor' and p.archived_at is null
  join public.realtor_email_preferences c on c.organization_id=p.organization_id and c.profile_id=p.id
  join public.realtor_login_methods m on m.organization_id=c.organization_id and m.profile_id=c.profile_id
    and m.id=c.method_id and m.kind='email'
  where b.organization_id=p_org and b.id=p_booking
$$;

-- Capture the selected address at enqueue, not during provider retries. Keep
-- the original primary address for calendar, account and customer matching.
alter table public.booking_reminder_jobs add column preferred_recipient text;
create function public.snapshot_realtor_recipients()
returns trigger language plpgsql security invoker set search_path='' as $$
declare routes jsonb;
begin
  routes:=public.booking_email_routes(new.organization_id,new.booking_id);
  if routes is null then return new; end if;
  if tg_table_name='integration_jobs' then
    new.payload:=jsonb_set(new.payload,'{realtor,booking_email}',routes->'booking');
    new.payload:=jsonb_set(new.payload,'{realtor,delivery_cc_emails}','[]'::jsonb);
  elsif tg_table_name='booking_lifecycle_notices' then
    new.payload:=jsonb_set(new.payload,'{to}',routes->'booking');
  elsif tg_table_name='booking_reminder_jobs' then
    new.preferred_recipient:=routes->>'booking';
  end if;
  return new;
end $$;
create trigger capture_customer_inbox before insert on public.integration_jobs
  for each row when (new.job_type='email.booking.confirmation') execute function public.snapshot_realtor_recipients();
create trigger capture_change_inbox before insert on public.booking_lifecycle_notices
  for each row when (new.recipient='realtor') execute function public.snapshot_realtor_recipients();
create trigger capture_reminder_inbox before insert on public.booking_reminder_jobs
  for each row execute function public.snapshot_realtor_recipients();

revoke all on function public.save_realtor_preferences(uuid,uuid,jsonb),
  public.booking_email_routes(uuid,uuid), public.snapshot_realtor_recipients() from public,anon,authenticated;
grant execute on function public.save_realtor_preferences(uuid,uuid,jsonb),
  public.booking_email_routes(uuid,uuid), public.snapshot_realtor_recipients() to service_role;

-- ============================================================================
-- End supabase/migrations/20261216185949_realtor_email_preferences.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261216211609_realtor_phone_requests.sql
-- ============================================================================

-- A request is never a credential. Only the review transaction can copy its
-- phone into the verified methods used by checkout and the realtor portal.
create table public.realtor_phone_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  profile_id uuid not null,
  phone text check (phone ~ '^[2-9][0-9]{2}[2-9][0-9]{6}$'),
  status text not null default 'pending' check (status in ('pending','declined','approved','cancelled')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  constraint phone_request_owner foreign key (organization_id,profile_id)
    references public.profiles(organization_id,id) on delete cascade,
  check ((status in ('pending','declined')) = (phone is not null)),
  check (status not in ('approved','declined') or reviewed_at is not null)
);
create unique index realtor_phone_request_open on public.realtor_phone_requests(organization_id,profile_id,phone)
  where status='pending';
create index realtor_phone_request_owner on public.realtor_phone_requests(organization_id,profile_id,created_at);
create index realtor_phone_request_inbox on public.realtor_phone_requests(organization_id,created_at) where status='pending';
create index realtor_phone_request_reviewer on public.realtor_phone_requests(reviewed_by);
alter table public.realtor_phone_requests enable row level security;
revoke all on public.realtor_phone_requests from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.realtor_phone_requests to service_role;

create function public.request_realtor_phone(p_org uuid,p_owner uuid,p_phone text)
returns text language plpgsql security invoker set search_path='' as $$
begin
  if p_phone is null or p_phone !~ '^[2-9][0-9]{2}[2-9][0-9]{6}$' then return 'invalid'; end if;
  perform 1 from public.profiles where organization_id=p_org and id=p_owner
    and role='realtor' and archived_at is null for update;
  if not found then return 'invalid'; end if;
  -- A pending request cannot reserve a phone or reveal another account's contacts.
  if exists(select 1 from public.realtor_phone_requests where organization_id=p_org
    and profile_id=p_owner and phone=p_phone and status='pending') then return 'pending'; end if;
  if exists(select 1 from public.profiles where id=p_owner
      and regexp_replace(phone,'[^0-9]','','g') in (p_phone,'1'||p_phone))
    or exists(select 1 from public.realtor_login_methods where profile_id=p_owner and kind='phone' and identifier=p_phone)
  then return 'existing'; end if;
  if (select count(*) from public.realtor_phone_requests where organization_id=p_org
    and profile_id=p_owner and created_at>now()-interval '1 hour')>=5 then return 'limited'; end if;
  if (select count(*) from public.realtor_login_methods where organization_id=p_org and profile_id=p_owner)
    + (select count(*) from public.realtor_phone_requests where organization_id=p_org
       and profile_id=p_owner and status='pending')>=8 then return 'full'; end if;

  -- Retrying a declined request creates a new ID, so an old review cannot act on it.
  update public.realtor_phone_requests set status='cancelled',phone=null
    where organization_id=p_org and profile_id=p_owner and phone=p_phone and status='declined';
  insert into public.realtor_phone_requests(organization_id,profile_id,phone)
    values(p_org,p_owner,p_phone);
  return 'requested';
end $$;

create function public.review_realtor_phone(p_org uuid,p_reviewer uuid,p_request uuid,p_approve boolean)
returns text language plpgsql security invoker set search_path='' as $$
declare
  req public.realtor_phone_requests%rowtype;
begin
  if p_approve is null then return 'invalid'; end if;
  perform 1 from public.organization_members m join public.profiles a
    on a.id=m.profile_id and a.organization_id=m.organization_id
    where m.organization_id=p_org and m.profile_id=p_reviewer and m.role in ('owner','admin')
      and a.archived_at is null for share of m,a;
  if not found then return 'invalid'; end if;

  -- Lock the active owner and the exact, immutable request. A cancellation or
  -- a second reviewer must never activate a stale number.
  perform 1 from public.profiles p join public.realtor_phone_requests r
    on p.organization_id=r.organization_id and p.id=r.profile_id
    where r.id=p_request and r.organization_id=p_org and r.status='pending'
      and p.id<>p_reviewer and p.role='realtor' and p.archived_at is null for update of p;
  if not found then return 'invalid'; end if;
  select * into req from public.realtor_phone_requests
    where id=p_request and organization_id=p_org and status='pending' for update;
  if not found then return 'invalid'; end if;
  if p_approve then
    perform pg_advisory_xact_lock(hashtextextended(req.phone,812));
    if exists(select 1 from public.profiles p where p.organization_id=p_org
          and regexp_replace(p.phone,'[^0-9]','','g') in (req.phone,'1'||req.phone))
      or (select count(*) from public.realtor_login_methods
          where organization_id=p_org and profile_id=req.profile_id)>=8
    then return 'unavailable'; end if;
    insert into public.realtor_login_methods(id,organization_id,profile_id,kind,identifier,can_login)
      values(req.id,p_org,req.profile_id,'phone',req.phone,true) on conflict do nothing;
    if not found then return 'unavailable'; end if;
  end if;
  update public.realtor_phone_requests
    set status=case when p_approve then 'approved' else 'declined' end,
        phone=case when p_approve then null else req.phone end, reviewed_by=p_reviewer, reviewed_at=now()
    where id=req.id;
  return case when p_approve then 'approved' else 'declined' end;
end $$;

revoke all on function public.request_realtor_phone(uuid,uuid,text),
  public.review_realtor_phone(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.request_realtor_phone(uuid,uuid,text),
  public.review_realtor_phone(uuid,uuid,uuid,boolean) to service_role;

-- ============================================================================
-- End supabase/migrations/20261216211609_realtor_phone_requests.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261217174500_listing_delivery.sql
-- ============================================================================

-- Keep access to already delivered files. Start new bookings in proof mode.
alter table public.bookings
  add column realtor_media_access text not null default 'download' check (realtor_media_access in ('view','download')),
  add column allow_staging_requests boolean not null default false;
alter table public.bookings alter column realtor_media_access set default 'view';

-- Owners can create bookings but only a studio admin can open downloads.
create policy "bookings: new listing access" on public.bookings as restrictive for insert to authenticated
  with check (public.is_organization_admin(organization_id) or (realtor_media_access='view' and not allow_staging_requests));

-- Raw delivery records can contain signed provider URLs. The proof reader
-- projects safe fields on the server after checking both owner and booking.
create policy "deliverables: ready files only" on public.deliverables as restrictive for select to authenticated
 using (public.is_organization_admin(organization_id) or
  (ready_at is not null and source <> 'fotello' and exists (
    select 1 from public.bookings b where b.id=deliverables.booking_id
    and b.organization_id=deliverables.organization_id and b.property_id=deliverables.property_id
    and b.owner_id=auth.uid() and b.status <> 'cancelled' and b.realtor_media_access='download'
  )));

-- Public websites stay public. Only the studio can change the listing page.
create policy "listing websites: studio creates" on public.listing_websites as restrictive for insert to authenticated
  with check (public.is_organization_admin(organization_id));
create policy "listing websites: studio updates" on public.listing_websites as restrictive for update to authenticated
  using (public.is_organization_admin(organization_id)) with check (public.is_organization_admin(organization_id));
create policy "listing websites: private drafts" on public.listing_websites as restrictive for select to authenticated
  using (is_published or public.is_organization_admin(organization_id));

-- A request is a note for the photographer. It cannot start a render or a charge.
create table public.listing_staging_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  property_id uuid not null,
  owner_id uuid not null,
  booking_id uuid not null,
  release_id uuid not null,
  source_ids uuid[] not null check (cardinality(source_ids) in (1,3,4,5)),
  room text not null check (length(room) between 1 and 60),
  style text not null check (length(style) between 1 and 60),
  status text not null default 'pending' check (status in ('pending','completed','declined')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint listing_staging_booking_fk foreign key (booking_id,property_id,owner_id,organization_id)
    references public.bookings(id,property_id,owner_id,organization_id) on delete cascade,
  constraint listing_staging_resolved check ((status='pending')=(resolved_at is null))
);
create unique index listing_staging_pending on public.listing_staging_requests(booking_id, release_id) where status='pending';
create index listing_staging_recent on public.listing_staging_requests(organization_id,booking_id,release_id,created_at desc);
alter table public.listing_staging_requests enable row level security;
revoke all on public.listing_staging_requests from public,anon,authenticated;
grant select,insert on public.listing_staging_requests to service_role;
grant update(status,resolved_at) on public.listing_staging_requests to service_role;

-- Recheck the live release and consent at the write boundary. A concurrent
-- submit cannot create two open requests for the same delivery.
create function public.check_staging_request() returns trigger
language plpgsql security invoker set search_path='' as $$
declare current_gallery jsonb;
begin
  perform 1 from public.bookings where id=new.booking_id and owner_id=new.owner_id
    and property_id=new.property_id and organization_id=new.organization_id
    and status <> 'cancelled' and allow_staging_requests for share;
  if not found then raise exception 'staging requests unavailable' using errcode='42501'; end if;
  current_gallery := public.photo_finals_current(new.organization_id,new.owner_id,new.booking_id,new.property_id,false);
  if current_gallery->>'complete' is distinct from 'true'
     or (current_gallery->'release'->>'id')::uuid is distinct from new.release_id
     or (select count(distinct i->>'id') from jsonb_array_elements(current_gallery->'items') i
         where (i->>'id')::uuid=any(new.source_ids)) <> cardinality(new.source_ids) then
    raise exception 'gallery changed' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function public.check_staging_request() from public,anon,authenticated;
create trigger verify_staging_request before insert on public.listing_staging_requests
  for each row execute function public.check_staging_request();

-- ============================================================================
-- End supabase/migrations/20261217174500_listing_delivery.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261217182500_shared_gallery_layouts.sql
-- ============================================================================

-- Presentation metadata only. Website media and approved delivery artifacts
-- have independent lifecycles. An iGUIDE gallery and each approved release
-- have separate photo IDs and shared layouts within the booking.
create table public.listing_gallery_layouts (
  organization_id uuid not null,
  booking_id uuid not null,
  property_id uuid not null,
  owner_id uuid not null,
  gallery text not null check (gallery = 'iguide' or gallery ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'),
  photo_order text[] not null check (cardinality(photo_order) between 1 and 1000),
  hidden text[] not null check (hidden <@ photo_order and cardinality(hidden) <= cardinality(photo_order)),
  revision uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default now(),
  primary key (booking_id, gallery),
  constraint gallery_layout_booking_fk foreign key (booking_id,property_id,owner_id,organization_id)
    references public.bookings(id,property_id,owner_id,organization_id) on delete cascade
);

alter table public.listing_gallery_layouts enable row level security;
revoke all on public.listing_gallery_layouts from public,anon,authenticated;
grant select,insert on public.listing_gallery_layouts to service_role;
grant update(photo_order, hidden) on public.listing_gallery_layouts to service_role;

create function public.check_gallery_layout() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.bookings where id=new.booking_id and owner_id=new.owner_id
    and property_id=new.property_id and organization_id=new.organization_id and status <> 'cancelled' for share;
  if not found then raise exception 'gallery unavailable' using errcode='42501'; end if;
  if (select count(distinct id) from unnest(new.photo_order) as t(id)) <> cardinality(new.photo_order)
     or (select count(distinct id) from unnest(new.hidden) as t(id)) <> cardinality(new.hidden)
     or exists (select 1 from unnest(new.photo_order) as t(id) where
       case when new.gallery='iguide' then id !~ '^[a-f0-9]{32}$'
       else id !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}(:stage|:declutter)?$' end)
    then raise exception 'bad gallery layout' using errcode='23514'; end if;
  new.revision := gen_random_uuid();
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.check_gallery_layout() from public,anon,authenticated;
create trigger gallery_layout_revision before insert or update on public.listing_gallery_layouts
  for each row execute function public.check_gallery_layout();

-- ============================================================================
-- End supabase/migrations/20261217182500_shared_gallery_layouts.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261217194000_listing_workflow.sql
-- ============================================================================

-- Private studio workflow. The caller first verifies session, tenant and booking
-- ownership. No PostgREST access for a browser, including a signed-in realtor.
create table public.listing_delivery_jobs (
  booking_id uuid primary key, organization_id uuid not null, property_id uuid not null, owner_id uuid not null,
  id uuid not null unique, approved_by uuid not null,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  extras text[] not null default '{}' check (cardinality(extras) <= 10),
  due_at timestamptz not null, updated_at timestamptz not null default now(),
  state text not null check (state in ('scheduled','sending','paused','sent','cancelled','check')),
  detail text check (length(detail) <= 350),
  foreign key (booking_id,property_id,owner_id,organization_id) references public.bookings(id,property_id,owner_id,organization_id) on delete cascade,
  foreign key (approved_by,organization_id) references public.profiles(id,organization_id)
);
create index listing_due on public.listing_delivery_jobs(due_at) where state='scheduled';

create table public.listing_photo_feedback (
  booking_id uuid not null, organization_id uuid not null, property_id uuid not null, owner_id uuid not null,
  gallery text not null, photo_id text not null, favourite boolean not null default false,
  note text check (length(btrim(note)) between 1 and 600),
  status text check (status in ('open','completed','declined')),
  updated_at timestamptz not null default now(), revision uuid not null default gen_random_uuid(),
  primary key (booking_id,gallery,photo_id),
  check ((status is null) = (note is null)),
  check ((gallery='iguide' and photo_id ~ '^[a-f0-9]{32}$') or
    (gallery ~ '^[a-f0-9-]{36}$' and photo_id ~ '^[a-f0-9-]{36}(:stage|:declutter)?$')),
  foreign key (booking_id,property_id,owner_id,organization_id) references public.bookings(id,property_id,owner_id,organization_id) on delete cascade
);
create index listing_feedback_open on public.listing_photo_feedback(organization_id,booking_id) where status='open';

create table public.listing_preferences (
  organization_id uuid not null, owner_id uuid not null,
  colour text check (colour ~ '^#[a-fA-F0-9]{6}$'),
  style text check (length(style) between 1 and 60),
  primary key(organization_id,owner_id),
  foreign key (owner_id,organization_id) references public.profiles(id,organization_id) on delete cascade
);

create table public.listing_activity (
  id uuid primary key default gen_random_uuid(), booking_id uuid not null, organization_id uuid not null,
  property_id uuid not null, owner_id uuid not null,
  actor text not null check(actor in ('studio','realtor','system')),
  message text not null check (length(message) between 1 and 200),
  dedupe text check(length(dedupe) <= 100), created_at timestamptz not null default now(),
  unique(booking_id,dedupe),
  foreign key (booking_id,property_id,owner_id,organization_id) references public.bookings(id,property_id,owner_id,organization_id) on delete cascade
);
create index listing_activity_recent on public.listing_activity(organization_id, booking_id, created_at desc);

create table public.listing_delivery_checks (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  checked_at timestamptz not null
);

alter table public.listing_delivery_jobs enable row level security;
alter table public.listing_photo_feedback enable row level security;
alter table public.listing_preferences enable row level security;
alter table public.listing_activity enable row level security;
alter table public.listing_delivery_checks enable row level security;
revoke all on public.listing_delivery_jobs, public.listing_photo_feedback, public.listing_preferences,
 public.listing_activity, public.listing_delivery_checks from public, anon, authenticated, service_role;
grant select,insert on public.listing_delivery_jobs, public.listing_photo_feedback, public.listing_preferences,
 public.listing_activity, public.listing_delivery_checks to service_role;
grant update(id,approved_by,fingerprint,extras,due_at,updated_at,state,detail) on public.listing_delivery_jobs to service_role;
grant update(favourite,note,status,updated_at,revision) on public.listing_photo_feedback to service_role;
grant update on public.listing_preferences,public.listing_delivery_checks to service_role;

-- One live approval per booking. A stale review cannot replace a newer one, or
-- retry a send with an unknown outcome. Every state change leaves a receipt.
create function public.listing_job_transition() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' or new.id<>old.id then
   if new.state not in ('scheduled','sending') or
      (tg_op='UPDATE' and old.state not in ('sent','paused','cancelled')) then
     raise exception 'delivery already in progress' using errcode='23514';
   end if;
   perform 1 from public.bookings where id=new.booking_id and owner_id=new.owner_id
     and property_id=new.property_id and organization_id=new.organization_id and status<>'cancelled'
     and realtor_media_access='download' for share;
   if not found then raise exception 'delivery unavailable' using errcode='42501'; end if;
 elsif not ((old.state='scheduled' and new.state in ('sending','cancelled','paused')) or
            (old.state='sending' and new.state in ('sent','paused','check')) or
            (old.state='check' and new.state in ('sent','cancelled'))) or
       (new.approved_by,new.fingerprint,new.due_at) is distinct from (old.approved_by,old.fingerprint,old.due_at) or
       (new.state='sending' and (new.due_at>now() or new.extras<>old.extras)) then
   raise exception 'invalid delivery transition' using errcode='23514';
 end if;
 new.updated_at:=clock_timestamp();
 if new.state not in ('scheduled','sending') then new.extras:='{}'; end if;
 insert into public.listing_activity(booking_id,organization_id,property_id,owner_id,actor,message)
 values (new.booking_id,new.organization_id,new.property_id,new.owner_id,
   case when new.state in ('scheduled','cancelled') then 'studio' else 'system' end,
   case new.state when 'scheduled' then 'Delivery scheduled for '||to_char(new.due_at at time zone 'America/Toronto','Mon DD, YYYY HH24:MI')||' Toronto'
     when 'sending' then 'Checking approved delivery' when 'paused' then 'Delivery paused for review'
     when 'cancelled' then 'Delivery cancelled' when 'check' then 'Check email outcome before retrying'
     when 'sent' then 'Delivery email sent' end);
 return new;
end $$;
revoke all on function public.listing_job_transition() from public,anon,authenticated;
create trigger listing_job_transition before insert or update on public.listing_delivery_jobs
 for each row execute function public.listing_job_transition();

-- Bounded round-robin for studio alerts. Never authorize a send from this list.
create function public.listing_watch_batch() returns table(booking_id uuid,organization_id uuid,admin_id uuid)
language sql security invoker set search_path='' as $$
 with candidates as (
   select b.id,b.organization_id,staff.profile_id from public.bookings b
   cross join lateral (
     select m.profile_id from public.organization_members m join public.profiles p
       on p.id=m.profile_id and p.organization_id=m.organization_id
     where m.organization_id=b.organization_id and m.role in ('admin','owner') and p.archived_at is null
     order by m.profile_id limit 1
   ) staff
   left join public.listing_delivery_checks c on c.booking_id=b.id
   where b.owner_id is not null and b.status in ('shot','editing','confirmed')
     and (b.status<>'confirmed' or b.scheduled_at between now()-interval '21 days' and now())
     and (c.checked_at is null or c.checked_at<now()-interval '5 minutes')
     and not exists(select 1 from public.listing_delivery_jobs j where j.booking_id=b.id and j.state in ('sent','sending','scheduled','check'))
     and not exists(select 1 from public.booking_notifications n where n.booking_id=b.id and n.kind='delivery_ready')
   order by c.checked_at nulls first,b.created_at desc,b.id limit 8
 ), checked as (
   insert into public.listing_delivery_checks as old(booking_id,checked_at)
   select id,now() from candidates on conflict (booking_id) do update set checked_at=now()
     where old.checked_at<now()-interval '5 minutes' returning booking_id
 )
 select c.id,c.organization_id,c.profile_id from candidates c join checked k on k.booking_id=c.id
$$;
revoke all on function public.listing_watch_batch() from public,anon,authenticated;
grant execute on function public.listing_watch_batch() to service_role;
notify pgrst, 'reload schema';

-- ============================================================================
-- End supabase/migrations/20261217194000_listing_workflow.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261217203000_delivery_approval.sql
-- ============================================================================

-- A scheduled release uses the same proof-only access enforced by every
-- gallery, download, ZIP and marketing endpoint. Only the due worker unlocks it.
alter table public.listing_delivery_jobs
 add column release_downloads boolean not null default false,
 add column photos_confirmed boolean not null default false,
 add column booking_version bigint check (booking_version>0);
grant update(release_downloads,photos_confirmed,booking_version) on public.listing_delivery_jobs to service_role;

create or replace function public.listing_job_transition() returns trigger
language plpgsql security invoker set search_path='' as $$
declare access_mode text;
begin
 if tg_op='INSERT' or new.id<>old.id then
   if new.state not in ('scheduled','sending') or
      (tg_op='UPDATE' and old.state not in ('sent','paused','cancelled')) then
     raise exception 'delivery already in progress' using errcode='23514';
   end if;
   select b.realtor_media_access into access_mode from public.bookings b
     where b.id=new.booking_id and b.owner_id=new.owner_id
     and b.property_id=new.property_id and b.organization_id=new.organization_id
     and b.status<>'cancelled' and not b.suppress_realtor_notifications
     and b.lifecycle_version=new.booking_version for update;
   if not found or (not new.release_downloads and access_mode<>'download')
      or (new.release_downloads and (new.state<>'scheduled' or new.due_at<=now())) then
     raise exception 'delivery unavailable' using errcode='42501';
   end if;
   if new.release_downloads and access_mode='download' then
     update public.bookings set realtor_media_access='view'
      where id=new.booking_id and organization_id=new.organization_id
      returning lifecycle_version into new.booking_version;
   end if;
 elsif not ((old.state='scheduled' and new.state in ('sending','cancelled','paused')) or
            (old.state='sending' and new.state in ('sent','paused','check')) or
            (old.state='check' and new.state in ('sent','cancelled'))) or
       (new.approved_by,new.fingerprint,new.due_at,new.release_downloads,new.photos_confirmed,new.booking_version)
         is distinct from
       (old.approved_by,old.fingerprint,old.due_at,old.release_downloads,old.photos_confirmed,old.booking_version) or
       (new.state='sending' and (new.due_at>now() or new.extras<>old.extras)) then
   raise exception 'invalid delivery transition' using errcode='23514';
 end if;
 new.updated_at:=clock_timestamp();
 if new.state not in ('scheduled','sending') then new.extras:='{}'; end if;
 insert into public.listing_activity(booking_id,organization_id,property_id,owner_id,actor,message)
 values (new.booking_id,new.organization_id,new.property_id,new.owner_id,
   case when new.state in ('scheduled','cancelled') then 'studio' else 'system' end,
   case new.state when 'scheduled' then
      (case when new.release_downloads then 'Downloads and email scheduled for ' else 'Email scheduled for ' end)
      ||to_char(new.due_at at time zone 'America/Toronto','Mon DD, YYYY HH24:MI')||' Toronto'
     when 'sending' then 'Checking approved delivery' when 'paused' then 'Delivery paused for review'
     when 'cancelled' then 'Delivery cancelled' when 'check' then 'Check email outcome before retrying'
     when 'sent' then 'Delivery email sent' end);
 return new;
end $$;
revoke all on function public.listing_job_transition() from public,anon,authenticated;

-- A stale access form cannot undo a hold. The definer only checks the private
-- job for this row and exposes no table, recipients or credentials to clients.
create function public.guard_held_listing_access() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if old.realtor_media_access='view' and new.realtor_media_access='download' and exists (
   select 1 from public.listing_delivery_jobs j
    where j.booking_id=old.id and j.organization_id=old.organization_id and j.release_downloads
      and (j.state='scheduled' or (j.state='sending' and current_setting('role',true) is distinct from 'service_role'))
 ) then
   raise exception 'cancel the scheduled release before changing access' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function public.guard_held_listing_access() from public,anon,authenticated;
create trigger guard_held_listing_access before update of realtor_media_access on public.bookings
 for each row execute function public.guard_held_listing_access();

create function public.release_listing_downloads(p_job uuid,p_org uuid,p_version bigint,p_fingerprint text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare j public.listing_delivery_jobs%rowtype;
begin
 select * into j from public.listing_delivery_jobs
  where id=p_job and organization_id=p_org and fingerprint=p_fingerprint
    and release_downloads and state='sending' and due_at<=now()
    and p_version between booking_version and booking_version+1 for update;
 if not found then return false; end if;
 perform 1 from public.organization_members m join public.profiles a
    on a.organization_id=m.organization_id and a.id=m.profile_id
    where m.organization_id=p_org and m.profile_id=j.approved_by
      and m.role in ('admin','owner') and a.archived_at is null for share;
 if not found then return false; end if;
 update public.bookings set realtor_media_access='download'
   where id=j.booking_id and owner_id=j.owner_id and property_id=j.property_id and organization_id=p_org
     and status<>'cancelled' and not suppress_realtor_notifications
     and lifecycle_version=p_version and realtor_media_access='view';
 if not found then return false; end if;
 insert into public.listing_activity(booking_id,organization_id,property_id,owner_id,actor,message)
 values (j.booking_id,p_org,j.property_id,j.owner_id,'system','Scheduled downloads opened');
 return true;
end $$;
revoke all on function public.release_listing_downloads(uuid,uuid,bigint,text) from public,anon,authenticated;
grant execute on function public.release_listing_downloads(uuid,uuid,bigint,text) to service_role;
notify pgrst,'reload schema';

-- ============================================================================
-- End supabase/migrations/20261217203000_delivery_approval.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261218171000_booking_fotello_sessions.sql
-- ============================================================================

-- Private editing journal. Never write provider links to the delivery tables.
create table public.booking_fotello_sessions (
  organization_id uuid not null,
  booking_id uuid not null,
  property_id uuid not null,
  listing_id text check (listing_id ~ '^[A-Za-z0-9_-]{8,100}$'),
  revision uuid not null,
  state jsonb not null check (jsonb_typeof(state) = 'object' and octet_length(state::text) < 524288),
  updated_at timestamptz not null default now(),
  primary key (organization_id, booking_id),
  unique (organization_id, listing_id),
  foreign key (organization_id, booking_id, property_id)
    references public.bookings (organization_id, id, property_id) on delete restrict
);

alter table public.booking_fotello_sessions enable row level security;
revoke all on public.booking_fotello_sessions from public, anon, authenticated, service_role;
grant select, insert, update on public.booking_fotello_sessions to service_role;

-- Recheck eligibility under lock before reserving a potentially billable call.
-- Keep receipts even if a booking is cancelled while Fotello is responding.
create function public.guard_booking_fotello_session()
returns trigger language plpgsql set search_path = '' as $$
declare
  job public.bookings%rowtype;
begin
  select * into strict job from public.bookings
    where organization_id = new.organization_id and id = new.booking_id
      and property_id = new.property_id for update;
  if (tg_op = 'INSERT' or new.state->>'claim' is not null)
     and job.status not in ('confirmed','shot','editing') then
    raise exception 'Inactive booking' using errcode = '23514';
  end if;
  if new.listing_id is not null and (
    (job.fotello_listing_id is not null and job.fotello_listing_id <> new.listing_id)
    or exists (select 1 from public.bookings where organization_id = new.organization_id
      and id <> new.booking_id and fotello_listing_id = new.listing_id)
  ) then
    raise exception 'Listing already linked' using errcode = '23505';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.guard_booking_fotello_session() from public, anon, authenticated;
create trigger check_booking_fotello_session before insert or update on public.booking_fotello_sessions
  for each row execute function public.guard_booking_fotello_session();

-- ============================================================================
-- End supabase/migrations/20261218171000_booking_fotello_sessions.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261219170000_lightroom_cloud.sql
-- ============================================================================

-- Private Lightroom pilot. No images, download URLs or provider keys in these rows.
create table public.lightroom_accounts (
  organization_id uuid not null,
  actor_id uuid not null,
  account_id text not null check (account_id ~ '^[0-9a-f]{32}$'),
  catalog_id text not null check (catalog_id ~ '^[0-9a-f]{32}$'),
  auto_fotello boolean not null default false,
  sample jsonb check (sample is null or (jsonb_typeof(sample)='object' and octet_length(sample::text)<16384)),
  sealed text not null check (length(sealed) between 40 and 65536),
  revision uuid not null,
  refresh_until timestamptz not null default '-infinity',
  primary key (organization_id,actor_id),
  foreign key (organization_id,actor_id) references public.organization_members (organization_id,profile_id) on delete cascade
);
create table public.booking_lightroom_jobs (
  organization_id uuid not null,
  actor_id uuid not null,
  booking_id uuid not null,
  property_id uuid not null,
  owner_id uuid not null,
  account_id text not null check (account_id ~ '^[0-9a-f]{32}$'),
  catalog_id text not null check (catalog_id ~ '^[0-9a-f]{32}$'),
  state jsonb not null check (jsonb_typeof(state)='object' and octet_length(state::text)<131072),
  revision uuid not null,
  paused boolean not null default false,
  issue text,
  attempts integer not null default 0 check (attempts>=0),
  next_at timestamptz not null default now(),
  lease_until timestamptz not null default '-infinity',
  checked_at timestamptz,
  primary key (organization_id,booking_id),
  foreign key (organization_id,booking_id,property_id) references public.bookings (organization_id,id,property_id) on delete restrict,
  foreign key (organization_id,actor_id) references public.organization_members (organization_id,profile_id) on delete cascade
);
create index booking_lightroom_due on public.booking_lightroom_jobs(organization_id,actor_id,next_at) where not paused;
create unique index booking_lightroom_album on public.booking_lightroom_jobs(catalog_id,(state->>'album'));
alter table public.lightroom_accounts enable row level security;
alter table public.booking_lightroom_jobs enable row level security;
revoke all on public.lightroom_accounts,public.booking_lightroom_jobs from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.lightroom_accounts to service_role;
grant select,insert,update on public.booking_lightroom_jobs to service_role;

-- ============================================================================
-- End supabase/migrations/20261219170000_lightroom_cloud.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261221203000_quickbooks_canada.sql
-- ============================================================================

-- Canadian QuickBooks setup is read-only until an administrator confirms the
-- company, service and tax mappings. Never replay work from before opt-in.
alter table public.quickbooks_connection
  add column company_name text,
  add column invoice_mode text not null default 'paused'
    check (invoice_mode in ('paused','manual','automatic')),
  add column auto_enabled_at timestamptz,
  add column taxable_code text,
  add column untaxed_code text,
  add column tax_percent numeric(7,4),
  add column settings_version uuid not null default gen_random_uuid(),
  add column token_version uuid not null default gen_random_uuid(),
  add column refresh_until timestamptz,
  add constraint quickbooks_mapping_ready check (
    invoice_mode='paused' or (
      company_name is not null and btrim(company_name)<>''
      and default_item_id is not null and default_item_id ~ '^[0-9]{1,64}$'
      and taxable_code is not null and taxable_code ~ '^[0-9]{1,64}$'
      and tax_percent is not null and tax_percent > 0 and tax_percent <= 100
      and (untaxed_code is null or (untaxed_code ~ '^[0-9]{1,64}$' and untaxed_code<>taxable_code))
    )
  );
revoke all on public.quickbooks_connection from public, anon, authenticated;

-- A realm is one set of books. A reconnect must not repoint a studio's invoices
-- at an unrelated company, even when the numeric invoice IDs happen to match.
create unique index quickbooks_connection_company on public.quickbooks_connection(environment,realm_id);
create function public.guard_quickbooks_mapping() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.realm_id !~ '^[0-9]{1,64}$' then raise exception 'Invalid company'; end if;
  if tg_op='UPDATE' and (new.realm_id,new.environment,new.organization_id) is distinct from
     (old.realm_id,old.environment,old.organization_id) then
    raise exception 'Disconnect before changing accounting company';
  end if;
  if tg_op='INSERT' and exists (
    select 1 from public.quickbooks_invoice_intents i
    where i.realm_id is not null and i.environment is not null
      and ((i.organization_id=new.organization_id and (i.realm_id,i.environment)<>(new.realm_id,new.environment))
        or (i.organization_id<>new.organization_id and (i.realm_id,i.environment)=(new.realm_id,new.environment)))
  ) then raise exception 'Accounting history belongs to another company'; end if;
  new.settings_version:=gen_random_uuid();
  if new.invoice_mode<>'automatic' then new.auto_enabled_at:=null;
  elsif tg_op='INSERT' or old.invoice_mode<>'automatic' then new.auto_enabled_at:=clock_timestamp();
  else new.auto_enabled_at:=old.auto_enabled_at;
  end if;
  return new;
end $$;
revoke all on function public.guard_quickbooks_mapping() from public,anon,authenticated;
create trigger guard_quickbooks_mapping before insert or update of
  organization_id,realm_id,environment,company_name,default_item_id,taxable_code,untaxed_code,tax_percent,invoice_mode,auto_enabled_at
on public.quickbooks_connection for each row execute function public.guard_quickbooks_mapping();

-- Snapshot taxability alongside the immutable price. Never silently guess the
-- historical flag for older lines. Manual review can use the current catalogue.
alter table public.booking_line_items add column invoice_taxable boolean;
create function public.snapshot_quickbooks_taxability() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' or new.catalog_item_id is distinct from old.catalog_item_id
      or new.booking_id is distinct from old.booking_id then
    select c.taxable into new.invoice_taxable from public.catalog_items c
    join public.bookings b on b.organization_id=c.organization_id
    where b.id=new.booking_id and c.id=new.catalog_item_id;
  else new.invoice_taxable:=old.invoice_taxable;
  end if;
  return new;
end $$;
revoke all on function public.snapshot_quickbooks_taxability() from public,anon,authenticated,service_role;
create trigger snapshot_quickbooks_taxability before insert or update on public.booking_line_items
for each row execute function public.snapshot_quickbooks_taxability();

-- Lock the current mapping at both acquisition and staging, before either POST.
-- Receipt completion and investigation of old attempts must stay possible.
create function public.guard_quickbooks_creation() returns trigger
language plpgsql set search_path='' as $$
declare c public.quickbooks_connection%rowtype;
begin
  if new.state<>'processing' or (new.snapshot is not distinct from old.snapshot
       and new.invoice_body is not distinct from old.invoice_body) then return new; end if;
  select * into c from public.quickbooks_connection where organization_id=new.organization_id
    and environment=new.environment and realm_id=new.realm_id for share;
  if not found or c.invoice_mode='paused'
    or (new.snapshot->>'settingsVersion') is distinct from c.settings_version::text
    or (new.snapshot->>'defaultItemId') is distinct from c.default_item_id
    or (new.snapshot->>'taxPercent')::numeric is distinct from c.tax_percent
    or (new.snapshot->>'trigger') is null or (new.snapshot->>'trigger') not in ('manual','delivery','booking')
    or ((new.snapshot->>'trigger')<>'manual' and (c.invoice_mode<>'automatic' or not exists (
      select 1 from public.bookings b join public.organizations o on o.id=b.organization_id
      where b.id=new.booking_id and b.organization_id=new.organization_id and b.created_at>=c.auto_enabled_at
      and c.tax_percent=13 and upper(btrim(new.snapshot#>>'{property,province}')) in ('ON','ONTARIO')
      and (new.snapshot->>'hasBookedPrices')::boolean
      and o.invoice_timing=case new.snapshot->>'trigger' when 'booking' then 'at_booking' else 'on_delivery' end
    ))) then raise exception 'QuickBooks setup changed or invoice is not approved'; end if;
  -- Re-check the saved booking after the provider lookups and at staging.
  -- A cancellation, edit or recipient change must invalidate the approval.
  if not exists (
    select 1 from public.bookings b
    join public.profiles p on p.id=b.owner_id and p.organization_id=b.organization_id
    join public.properties a on a.id=b.property_id and a.organization_id=b.organization_id and a.owner_id=b.owner_id
    where b.id=new.booking_id and b.organization_id=new.organization_id
      and b.status in ('confirmed','shot','editing','delivered') and b.quickbooks_invoice_id is null
      and p.archived_at is null and p.role='realtor' and b.owner_id::text=new.snapshot->>'ownerId'
      and p.email=new.snapshot#>>'{realtor,email}'
      and a.street_address=new.snapshot#>>'{property,street_address}'
      and a.city is not distinct from new.snapshot#>>'{property,city}'
      and a.postal_code is not distinct from new.snapshot#>>'{property,postal_code}'
      and a.province is not distinct from new.snapshot#>>'{property,province}'
      and b.unit_number is not distinct from new.snapshot#>>'{property,unit_number}'
      and new.snapshot->>'billTo'=case when new.snapshot->>'usesPreferences'='true'
        then coalesce(public.booking_email_routes(b.organization_id,b.id)->>'billing',p.email) else p.email end
  ) then raise exception 'Booking or billing contact changed'; end if;
  if (new.snapshot->>'hasBookedPrices')::boolean is distinct from
      exists (select 1 from public.booking_line_items l where l.booking_id=new.booking_id)
     or (new.snapshot->>'hasBookedPrices'='true' and new.snapshot->'lineItems' is distinct from (
       select jsonb_agg(jsonb_build_object('description',l.item_name,
         'amountCents',l.unit_price_cents::bigint*l.quantity,
         'taxable',coalesce(l.invoice_taxable,case when new.snapshot->>'trigger'='manual' then cat.taxable end)
       ) order by l.id) from public.booking_line_items l
       left join public.catalog_items cat on cat.id=l.catalog_item_id and cat.organization_id=new.organization_id
       where l.booking_id=new.booking_id
     )) then raise exception 'Booked prices changed'; end if;
  if new.invoice_body is not null and (
    new.invoice_body#>>'{BillEmail,Address}' is distinct from new.snapshot->>'billTo'
    or (new.snapshot->>'customerId' is not null and
        new.invoice_body#>>'{CustomerRef,value}' is distinct from new.snapshot->>'customerId')
    or new.invoice_body->>'GlobalTaxCalculation' is distinct from 'TaxExcluded'
    or new.invoice_body#>>'{CurrencyRef,value}' is distinct from 'CAD'
    or jsonb_array_length(new.invoice_body->'Line')<>jsonb_array_length(new.snapshot->'lineItems')
    or exists (
      select 1 from jsonb_array_elements(new.invoice_body->'Line') with ordinality as lines(l,n)
      where l#>>'{SalesItemLineDetail,ItemRef,value}' is distinct from c.default_item_id
        or l#>>'{SalesItemLineDetail,TaxCodeRef,value}' is null
        or l#>>'{SalesItemLineDetail,TaxCodeRef,value}' is distinct from
        case new.snapshot->'lineItems'->(n::int-1)->>'taxable'
          when 'true' then c.taxable_code when 'false' then c.untaxed_code end
        or ((l->>'Amount')::numeric*100) is distinct from
          (new.snapshot->'lineItems'->(n::int-1)->>'amountCents')::numeric
    )
  ) then raise exception 'Invoice lines changed'; end if;
  return new;
end $$;
revoke all on function public.guard_quickbooks_creation() from public,anon,authenticated;
create trigger guard_quickbooks_creation before update of state,invoice_body on public.quickbooks_invoice_intents
for each row execute function public.guard_quickbooks_creation();

-- Poll only confirmed invoices. Regular checks update this private table, not
-- the booking's lifecycle version, unless something client-visible changes.
alter table public.quickbooks_invoice_intents
  add column balance_cents integer check (balance_cents>=0),
  add column checked_at timestamptz,
  add column check_after timestamptz not null default now(),
  add column check_failed boolean not null default false,
  add column check_version uuid not null default gen_random_uuid(),
  add column provider_version bigint;
create index quickbooks_next_check on public.quickbooks_invoice_intents(check_after,id) where state='confirmed';

-- The original create/adopt transaction now records the balance with its receipt.
create or replace function public.finish_quickbooks_invoice(p_organization_id uuid,p_intent_id uuid,p_lease_token uuid,p_state text,p_invoice_id text default null,p_number text default null,p_total integer default null,p_balance integer default null)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare i public.quickbooks_invoice_intents%rowtype; b public.bookings%rowtype; u text;
begin
 select * into i from public.quickbooks_invoice_intents where id=p_intent_id and organization_id=p_organization_id;
 if not found then return false; end if;
 select * into b from public.bookings where id=i.booking_id and organization_id=p_organization_id for update;
 select * into i from public.quickbooks_invoice_intents where id=p_intent_id and organization_id=p_organization_id for update;
 if i.state <> 'processing' or p_lease_token is null or i.lease_token is distinct from p_lease_token or i.lease_expires_at <= clock_timestamp() then return false; end if;
 if p_state is null or p_state not in ('confirmed','rejected','unknown') then raise exception 'invalid invoice outcome'; end if;
 if p_state='confirmed' then
  if i.invoice_body is null then raise exception 'invoice request evidence missing'; end if;
  if exists(select 1 from public.bookings other join public.quickbooks_connection conn on conn.organization_id=other.organization_id where other.id<>b.id and other.quickbooks_invoice_id=p_invoice_id and conn.realm_id=i.realm_id and conn.environment=i.environment) then raise exception 'invoice already linked'; end if;
  if p_invoice_id is null or p_invoice_id !~ '^[0-9]{1,64}$' or p_total is null or p_balance is null or p_total<0 or p_balance<0 or p_balance>p_total or length(p_number)>128 then raise exception 'invalid invoice receipt'; end if;
  if b.quickbooks_invoice_id is not null and b.quickbooks_invoice_id<>p_invoice_id then raise exception 'invoice already linked'; end if;
  -- Staff links resolve the encrypted company ID on access, never in a
  -- booking column. A sandbox receipt must not generate a client email link.
  u := '/api/admin/quickbooks/invoice/' || b.id::text || case when i.environment='sandbox' then '?sandbox=1' else '' end;
  update public.bookings set quickbooks_invoice_id=p_invoice_id,quickbooks_invoice_number=p_number,quickbooks_invoice_url=u,quickbooks_invoice_total_cents=p_total,quickbooks_invoice_status=case when p_balance=p_total then 'open' when p_balance>0 then 'partial' else 'paid' end,quickbooks_invoice_synced_at=now() where id=b.id and organization_id=p_organization_id;
 else
  update public.bookings set quickbooks_invoice_status='reconciliation_required' where id=b.id and organization_id=p_organization_id;
 end if;
 update public.quickbooks_invoice_intents set state=p_state,balance_cents=p_balance,checked_at=case when p_state='confirmed' then now() end,invoice_id=case when p_state='confirmed' then p_invoice_id else null end,error_code=case when p_state='confirmed' then null else p_state end,lease_token=null,lease_expires_at=null,updated_at=now() where id=i.id;
 return true;
end $$;
revoke all on function public.finish_quickbooks_invoice(uuid,uuid,uuid,text,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.finish_quickbooks_invoice(uuid,uuid,uuid,text,text,text,integer,integer) to service_role;

-- Manual checks specify both IDs. Cron uses the same path with a bounded batch.
-- Rotation of the check version rejects a slow worker after a newer check.
create function public.claim_quickbooks_checks(p_environment text, p_org uuid default null, p_booking uuid default null)
returns table (org uuid, booking uuid, realm text, invoice text, customer text, version uuid)
language sql security definer set search_path='' as $$
  with due as (
    select i.id from public.quickbooks_invoice_intents i
    join public.quickbooks_connection c on c.organization_id=i.organization_id
      and c.environment=i.environment and c.realm_id=i.realm_id
    join public.bookings b on b.id=i.booking_id and b.organization_id=i.organization_id
      and b.quickbooks_invoice_id=i.invoice_id
    where i.state='confirmed' and i.environment=p_environment
      and ((p_booking is null and (p_org is null or i.organization_id=p_org) and i.check_after<=now()) or
           (i.organization_id=p_org and i.booking_id=p_booking))
    order by i.check_after,i.id limit 8 for update of i skip locked
  )
  update public.quickbooks_invoice_intents i set check_after=now()+interval '5 minutes', check_version=gen_random_uuid()
    from due where due.id=i.id
    returning i.organization_id,i.booking_id,i.realm_id,i.invoice_id,i.invoice_body#>>'{CustomerRef,value}',i.check_version;
$$;

create function public.save_quickbooks_check(p_org uuid,p_booking uuid,p_version uuid,
 p_environment text,p_realm text,p_invoice text,p_balance integer default null,p_total integer default null,
 p_number text default null,p_provider_version bigint default null,p_void boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare b public.bookings%rowtype; i public.quickbooks_invoice_intents%rowtype; s text;
begin
  select * into b from public.bookings where id=p_booking and organization_id=p_org and quickbooks_invoice_id=p_invoice for update;
  if not found then return false; end if;
  select * into i from public.quickbooks_invoice_intents where booking_id=p_booking and organization_id=p_org
    and state='confirmed' and check_version=p_version and environment=p_environment and realm_id=p_realm and invoice_id=p_invoice for update;
  if not found or not exists (select 1 from public.quickbooks_connection c where c.organization_id=p_org
    and c.realm_id=p_realm and c.environment=p_environment) then return false; end if;
  if p_balance is null or p_total is null or p_balance<0 or p_total<0 or p_balance>p_total
     or length(p_number)>128 or p_provider_version is null or p_provider_version<0
     or p_provider_version<i.provider_version or p_void is distinct from (p_total=0) then
    update public.quickbooks_invoice_intents set check_after=now()+interval '30 minutes',
      check_failed=true,check_version=gen_random_uuid() where id=i.id;
    return false;
  end if;
  s:=case when p_void then 'void' when p_balance=0 then 'paid' when p_balance<p_total then 'partial' else 'open' end;
  if (b.quickbooks_invoice_status,b.quickbooks_invoice_total_cents,b.quickbooks_invoice_number,i.balance_cents)
     is distinct from (s,p_total,p_number,p_balance) then
    update public.bookings set quickbooks_invoice_status=s,quickbooks_invoice_total_cents=p_total,
      quickbooks_invoice_number=p_number,quickbooks_invoice_synced_at=now()
      where id=b.id and organization_id=p_org;
  end if;
  update public.quickbooks_invoice_intents set balance_cents=p_balance,checked_at=now(),
    check_after=now()+case when s in ('paid','void') then interval '1 day' else interval '30 minutes' end,
    check_failed=false,check_version=gen_random_uuid(),provider_version=p_provider_version where id=i.id;
  return true;
end $$;
revoke all on function public.claim_quickbooks_checks(text,uuid,uuid),
 public.save_quickbooks_check(uuid,uuid,uuid,text,text,text,integer,integer,text,bigint,boolean)
 from public,anon,authenticated;
-- The ledger stays read-only outside the service-only functions.
grant execute on function public.claim_quickbooks_checks(text,uuid,uuid),
 public.save_quickbooks_check(uuid,uuid,uuid,text,text,text,integer,integer,text,bigint,boolean)
 to service_role;

-- ============================================================================
-- End supabase/migrations/20261221203000_quickbooks_canada.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261222001344_booking_listing_photos.sql
-- ============================================================================

-- Local device and completed Fotello JPEGs are independent of the Adobe job.
-- Never store files, filenames, signed URLs or provider tokens in these arrays.
create table public.booking_listing_photos (
  organization_id uuid not null,
  booking_id uuid not null,
  property_id uuid not null,
  owner_id uuid not null,
  actor_id uuid not null,
  revision uuid not null,
  gallery_revision uuid,
  pending jsonb not null default '[]'::jsonb
    check (jsonb_typeof(pending) = 'array' and jsonb_array_length(pending) <= 1000 and octet_length(pending::text) <= 262144),
  published jsonb not null default '[]'::jsonb
    check (jsonb_typeof(published) = 'array' and jsonb_array_length(published) <= 1000 and octet_length(published::text) <= 262144),
  last_count integer not null default 0 check (last_count between 0 and jsonb_array_length(published)),
  primary key (organization_id, booking_id),
  foreign key (organization_id, booking_id, property_id)
    references public.bookings (organization_id, id, property_id) on delete restrict,
  foreign key (organization_id, actor_id)
    references public.organization_members (organization_id, profile_id) on delete restrict
);
create index booking_listing_photos_actor on public.booking_listing_photos (organization_id, actor_id);
alter table public.booking_listing_photos enable row level security;
revoke all on public.booking_listing_photos from public, anon, authenticated, service_role;
grant select, insert, update on public.booking_listing_photos to service_role;

-- Recheck after any slow upload. No writes to another shoot or after delivery.
create function public.guard_booking_listing_photos()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (
    (old.organization_id,old.booking_id,old.property_id,old.owner_id,old.actor_id) is distinct from
    (new.organization_id,new.booking_id,new.property_id,new.owner_id,new.actor_id)
    or old.revision = new.revision
    or (old.published is distinct from new.published and old.gallery_revision is not distinct from new.gallery_revision)
  ) then
    raise exception 'Invalid listing photo revision' using errcode = '23514';
  end if;
  perform 1 from public.bookings b
    join public.properties p on p.id=b.property_id and p.organization_id=b.organization_id and p.owner_id=b.owner_id
    join public.organization_members m on m.organization_id=b.organization_id and m.profile_id=new.actor_id
    join public.profiles a on a.id=m.profile_id and a.organization_id=m.organization_id
    join public.profiles o on o.id=b.owner_id and o.organization_id=b.organization_id
    where b.organization_id=new.organization_id and b.id=new.booking_id
      and b.property_id=new.property_id and b.owner_id=new.owner_id
      and b.status in ('confirmed','shot','editing') and m.role in ('owner','admin')
      and a.archived_at is null and o.archived_at is null and p.archived_at is null
    for update of b;
  if not found then
    raise exception 'Inactive listing photo workspace' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_booking_listing_photos() from public,anon,authenticated;
create trigger check_booking_listing_photos before insert or update on public.booking_listing_photos
  for each row execute function public.guard_booking_listing_photos();

-- ============================================================================
-- End supabase/migrations/20261222001344_booking_listing_photos.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261222025800_iguide_photo_choice.sql
-- ============================================================================

-- A pending iGUIDE gallery is an unready deliverable. The existing delivery
-- readers and RLS already exclude it, including direct gallery ZIP links.
-- No backfill: leave every previously released gallery in place.
set local lock_timeout = '5s';

-- NULL means an empty listing. Zero means a separate, approved finals
-- gallery is present, but it uses no slots in the shared listing gallery.
create function public.iguide_existing_photo_count(
  p_org uuid, p_booking uuid, p_property uuid, p_owner uuid
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  n integer;
begin
  select coalesce((
    select jsonb_array_length(published) from public.booking_listing_photos
    where organization_id=p_org and booking_id=p_booking and property_id=p_property and owner_id=p_owner
  ),0) + coalesce((
    select jsonb_array_length(state->'listingPicks') from public.booking_lightroom_jobs
    where organization_id=p_org and booking_id=p_booking and property_id=p_property and owner_id=p_owner
      and state->>'studio' in ('uploads','fotello')
      and jsonb_typeof(state->'listingPicks')='array'
  ),0) into n;
  if n > 0 then return n; end if;

  if exists (
    select 1 from public.media_batches m
      join public.properties p on p.organization_id=m.organization_id and p.id=m.property_id and p.owner_id=p_owner
      join public.profiles o on o.organization_id=p.organization_id and o.id=p.owner_id and o.archived_at is null
    where m.organization_id=p_org and m.booking_id=p_booking
      and m.property_id=p_property and m.source_provider='manual_finals'
  ) then
    if public.photo_finals_current(p_org,p_owner,p_booking,p_property,false)->>'complete'='true' then
      return 0;
    end if;
  end if;
  return null;
end $$;
revoke all on function public.iguide_existing_photo_count(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.iguide_existing_photo_count(uuid,uuid,uuid,uuid) to service_role;

-- The managed gallery upsert runs through INSERT and potentially UPDATE.
-- Decide again against the locked, current row on conflict. Provider data
-- cannot supply the approval token or reset an already released gallery.
create function public.guard_iguide_photo_release()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  owner_key uuid;
  same_batch text;
begin
  select owner_id into owner_key from public.bookings
    where organization_id=new.organization_id and id=new.booking_id and property_id=new.property_id
      and status <> 'cancelled' and iguide_id=new.metadata->>'alias'
      and iguide_portal_id is not distinct from new.metadata->>'portal_id'
    for update;
  if not found then raise exception 'iGUIDE link changed' using errcode='40001'; end if;
  new.metadata := new.metadata - 'pbm_photo_batch';

  if tg_op='UPDATE' and old.booking_id=new.booking_id and old.property_id=new.property_id
     and old.organization_id=new.organization_id and old.source='iguide' and old.type='photo_gallery'
     and old.metadata->>'alias'=new.metadata->>'alias'
     and (old.metadata->>'portal_id' is null or old.metadata->>'portal_id'=new.metadata->>'portal_id')
     and old.metadata->>'photo_source'='gallery' then
    -- A late sparse webhook must not replace a full set with a cover.
    if new.metadata->>'photo_source' is distinct from 'gallery' then
      new.url := old.url;
      new.thumbnail_url := old.thumbnail_url;
      new.metadata := new.metadata || jsonb_build_object('photo_source','gallery','image_urls',old.metadata->'image_urls');
    end if;
    if old.ready_at is not null then
      new.ready_at := coalesce(new.ready_at,old.ready_at);
      if old.metadata ? 'pbm_photo_batch' then
        new.metadata := new.metadata || jsonb_build_object('pbm_photo_batch',old.metadata->'pbm_photo_batch');
      end if;
      return new;
    end if;
    -- A retry of the same set can arrive while the photographer is
    -- reviewing it. A change in the links or their order needs a new review.
    if old.metadata->'image_urls'=new.metadata->'image_urls'
       and old.metadata->>'portal_id' is not distinct from new.metadata->>'portal_id' then
      same_batch := old.metadata->>'pbm_photo_batch';
    end if;
  end if;

  if public.iguide_existing_photo_count(new.organization_id,new.booking_id,new.property_id,owner_key) is not null then
    new.ready_at := null;
    new.metadata := new.metadata || jsonb_build_object('pbm_photo_batch',coalesce(same_batch,gen_random_uuid()::text));
  end if;
  return new;
end $$;
revoke all on function public.guard_iguide_photo_release() from public,anon,authenticated;
-- Sort after deliverables_set_organization. A studio import below updates
-- ready_at only. Every sync writes metadata and goes through this guard.
create trigger iguide_photo_release before insert or update of metadata,url,external_id,type,source
  on public.deliverables for each row
  when (new.source='iguide' and new.type='photo_gallery'
    and new.external_id=new.booking_id::text || ':iguide-photos')
  execute function public.guard_iguide_photo_release();

-- Only a verified studio action can release the precise set it reviewed.
-- No customer input, photo URLs or provider calls are needed for this step.
create function public.import_iguide_photos(p_org uuid,p_actor uuid,p_booking uuid,p_batch uuid)
returns integer language plpgsql security invoker set search_path = '' set lock_timeout = '5s' as $$
declare
  b public.bookings;
  d public.deliverables;
  existing integer;
  incoming integer;
begin
  select bookings.* into b from public.bookings
    join public.properties p on p.organization_id=bookings.organization_id and p.id=bookings.property_id
      and p.owner_id=bookings.owner_id and p.archived_at is null
    join public.profiles o on o.organization_id=bookings.organization_id and o.id=bookings.owner_id and o.archived_at is null
    join public.organization_members m on m.organization_id=bookings.organization_id and m.profile_id=p_actor
      and m.role in ('admin','owner')
    join public.profiles a on a.id=p_actor and a.organization_id=bookings.organization_id and a.archived_at is null
    where bookings.id=p_booking and bookings.organization_id=p_org and bookings.status <> 'cancelled'
    for update of bookings;
  if not found then return 0; end if;

  select * into d from public.deliverables
    where organization_id=p_org and booking_id=b.id and property_id=b.property_id
      and source='iguide' and type='photo_gallery' and external_id=b.id::text || ':iguide-photos'
      and ready_at is null and metadata->>'pbm_photo_batch'=p_batch::text
      and metadata->>'alias'=b.iguide_id and metadata->>'portal_id' is not distinct from b.iguide_portal_id
      and metadata->>'photo_source'='gallery' and jsonb_typeof(metadata->'image_urls')='array'
    for update;
  if not found then return 0; end if;
  incoming := jsonb_array_length(d.metadata->'image_urls');
  existing := public.iguide_existing_photo_count(p_org,b.id,b.property_id,b.owner_id);
  if existing is null or incoming=0 then return 0; end if;
  if existing + incoming > 1000 then return -1; end if;
  update public.deliverables set ready_at=clock_timestamp() where id=d.id;
  return incoming;
end $$;
revoke all on function public.import_iguide_photos(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.import_iguide_photos(uuid,uuid,uuid,uuid) to service_role;
notify pgrst, 'reload schema';

-- ============================================================================
-- End supabase/migrations/20261222025800_iguide_photo_choice.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261222041400_floor_plan_renders.sql
-- ============================================================================

-- Private working copies. Never write previews to deliverables or published media.
create table public.floor_plan_renders (
  organization_id uuid not null,
  booking_id uuid not null,
  actor_id uuid not null,
  source_key text not null check (source_key ~ '^[0-9a-f]{64}$'),
  revision uuid not null default gen_random_uuid(),
  state text not null check (state in ('queued','rendering','ready','failed','cancelled')),
  queued_at timestamptz not null default now(),
  lease_until timestamptz,
  attempts int not null default 0 check (attempts between 0 and 3),
  levels text[] not null default '{}' check (cardinality(levels) <= 8),
  completed int not null default 0 check (completed between 0 and 2 * cardinality(levels)),
  issue text check (issue in ('source','unsupported','render','storage','timeout','changed')),
  primary key (organization_id,actor_id,booking_id),
  foreign key (organization_id,actor_id) references public.organization_members(organization_id,profile_id) on delete cascade,
  foreign key (organization_id,booking_id) references public.bookings(organization_id,id) on delete cascade,
  check ((state='rendering') = (lease_until is not null)),
  check ((state='failed') = (issue is not null)),
  check (state <> 'ready' or (completed > 0 and completed = 2 * cardinality(levels)))
);
create index floor_plan_due on public.floor_plan_renders(organization_id,actor_id,queued_at)
  where state in ('queued','rendering');
alter table public.floor_plan_renders enable row level security;
revoke all on public.floor_plan_renders from public, anon, authenticated, service_role;
grant select, insert, update on public.floor_plan_renders to service_role;

-- Pair a single computer per studio operator. A new pairing invalidates the old key.
-- The database never contains a usable credential or a listing URL.
create table public.floor_plan_devices (
  organization_id uuid not null,
  actor_id uuid not null,
  revision uuid not null default gen_random_uuid(),
  pairing_hash text check (pairing_hash ~ '^[0-9a-f]{64}$'),
  pairing_expires_at timestamptz,
  device_hash text check (device_hash ~ '^[0-9a-f]{64}$'),
  last_seen_at timestamptz,
  primary key (organization_id, actor_id),
  foreign key (organization_id, actor_id)
    references public.organization_members(organization_id,profile_id) on delete cascade,
  check ((pairing_hash is null) = (pairing_expires_at is null)),
  check ((device_hash is null) = (last_seen_at is null)),
  check (pairing_hash is null or device_hash is null)
);
alter table public.floor_plan_devices enable row level security;
revoke all on public.floor_plan_devices from public, anon, authenticated, service_role;
grant select, insert, update on public.floor_plan_devices to service_role;

-- ============================================================================
-- End supabase/migrations/20261222041400_floor_plan_renders.sql
-- ============================================================================

-- ============================================================================
-- Begin supabase/migrations/20261222145500_booking_videos.sql
-- ============================================================================

-- Upload capabilities and Stream identifiers are never copied to client-readable links.
create table public.booking_video_uploads (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  property_id uuid not null,
  owner_id uuid not null,
  actor_id uuid not null,
  title text not null check (length(btrim(title)) between 1 and 100),
  size_bytes bigint not null check (size_bytes between 1 and 5000000000),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  state text not null default 'reserved' check (state in ('reserved','uploading','ready','removing')),
  stream_uid text unique check (stream_uid ~ '^[0-9a-f]{32}$'),
  upload_url text check (length(upload_url) <= 4096),
  share_id uuid unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check (organization_id = '00000000-0000-0000-0000-000000000001'),
  check (state not in ('uploading','ready') or stream_uid is not null),
  check ((state = 'uploading') = (upload_url is not null)),
  check (state = 'ready' or share_id is null)
);
create index booking_video_booking_idx on public.booking_video_uploads(organization_id,booking_id);
create unique index booking_video_same_file_idx on public.booking_video_uploads(booking_id,fingerprint)
  where state <> 'removing';
alter table public.booking_video_uploads enable row level security;
revoke all on public.booking_video_uploads from public, anon, authenticated;
grant select, insert, update, delete on public.booking_video_uploads to service_role;

-- Serialize mutations with the booking. Only a verified studio operator can
-- change which video leads, release a processed upload or issue a share link.
create function public.manage_booking_video(
  p_org uuid, p_actor uuid, p_booking uuid, p_id uuid, p_action text, p_input jsonb
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  b public.bookings%rowtype;
  v public.booking_video_uploads%rowtype;
  d public.deliverables%rowtype;
  share uuid;
  existing uuid;
begin
  if p_id is null or not exists (
    select 1 from public.organization_members m join public.profiles p on p.id=m.profile_id
    where m.organization_id=p_org and p.organization_id=p_org and m.profile_id=p_actor
      and m.role in ('owner','admin') and p.archived_at is null
  ) then raise exception 'Video access denied'; end if;
  select * into b from public.bookings where id=p_booking and organization_id=p_org for update;
  if not found or (b.status='cancelled' and p_action not in ('remove','unshare')) or not exists (
    select 1 from public.properties where id=b.property_id and owner_id=b.owner_id and organization_id=p_org
  ) then raise exception 'Video booking unavailable'; end if;

  if p_action in ('share','website') and b.realtor_media_access is distinct from 'download' then
    raise exception 'Booking is view only';
  end if;

  if p_action='add' then
    if coalesce(length(btrim(p_input->>'title')),0) not between 1 and 100
      or coalesce(length(p_input->>'url'),0) not between 9 and 2048
      or p_input->>'url' not like 'https://%'
      or coalesce(p_input->>'source','') not in ('youtube','vimeo','dropbox','link')
      or coalesce(p_input->>'kind','') not in ('streaming','download') then
      raise exception 'Invalid video link';
    end if;
    if exists (select 1 from public.deliverables where organization_id=p_org and booking_id=p_booking
        and type in ('video','aerial') and url=p_input->>'url' and ready_at is not null) then
      return 'duplicate';
    end if;
    insert into public.deliverables(id,booking_id,property_id,organization_id,type,source,url,ready_at,metadata)
      values (p_id,p_booking,b.property_id,p_org,'video','manual',p_input->>'url',now(),
        jsonb_build_object('delivery_label',btrim(p_input->>'title'),'delivery_kind',p_input->>'kind',
        'video_source',p_input->>'source','video_download',coalesce((p_input->>'download')::boolean,false),
        'video_website',false));
    return 'ok';
  end if;

  if p_action='reserve' then
    if p_org <> '00000000-0000-0000-0000-000000000001' then raise exception 'Studio only'; end if;
    -- Concurrent preparations cannot reserve the same file or exhaust the account.
    perform pg_advisory_xact_lock(12488162, 1);
    select id into existing from public.booking_video_uploads
      where booking_id=p_booking and organization_id=p_org and property_id=b.property_id
        and owner_id=b.owner_id and fingerprint=p_input->>'fingerprint' and state<>'removing';
    if found then return existing::text; end if;
    if (select count(*) from public.booking_video_uploads where organization_id=p_org
          and state in ('reserved','uploading') and expires_at>now()) >= 6 then
      return 'busy';
    end if;
    insert into public.booking_video_uploads
      (id,organization_id,booking_id,property_id,owner_id,actor_id,title,size_bytes,fingerprint,expires_at)
      values (p_id,p_org,p_booking,b.property_id,b.owner_id,p_actor,btrim(p_input->>'title'),
              (p_input->>'size')::bigint,p_input->>'fingerprint',date_trunc('second',now())+interval '6 hours');
    return p_id::text;
  end if;

  select * into v from public.booking_video_uploads
    where id=p_id and booking_id=p_booking and property_id=b.property_id
      and organization_id=p_org and owner_id=b.owner_id for update;
  if p_action='finish' then
    if v.state='ready' then return 'ready'; end if;
    if v.state is distinct from 'uploading' or v.stream_uid is distinct from p_input->>'uid'
      or coalesce((p_input->>'width')::int,0) not between 1 and 32768
      or coalesce((p_input->>'height')::int,0) not between 1 and 32768
      or coalesce((p_input->>'seconds')::int,0) not between 1 and 1200
      or (p_input->>'url') is distinct from
        'https://pixelblastermedia.com/portal/videos/'||p_booking::text||'/'||p_id::text then
      raise exception 'Upload changed';
    end if;
    insert into public.deliverables(id,booking_id,property_id,organization_id,type,source,external_id,url,ready_at,metadata)
      values (p_id,p_booking,b.property_id,p_org,'video','manual','booking-video:'||p_id::text,
        p_input->>'url',now(),jsonb_build_object('delivery_label',v.title,'delivery_kind','streaming',
          'video_source','stream','video_width',(p_input->>'width')::int,'video_height',(p_input->>'height')::int,
          'video_seconds',(p_input->>'seconds')::int,'video_website',false));
    update public.booking_video_uploads set state='ready',upload_url=null where id=p_id;
    return 'ready';
  end if;
  select * into d from public.deliverables where id=p_id and booking_id=p_booking
    and organization_id=p_org and property_id=b.property_id and source='manual'
    and type in ('video','aerial') and ready_at is not null for update;
  if p_action='remove' then
    if v.id is not null then
      -- Revoke first. Provider cleanup is retriable, including after network failure.
      update public.booking_video_uploads set state='removing',upload_url=null,share_id=null where id=p_id;
    elsif d.id is null then return 'gone';
    end if;
    delete from public.deliverables where id=d.id and booking_id=p_booking and organization_id=p_org;
    return case when v.id is null then 'gone' else 'removing' end;
  end if;
  if d.id is null then raise exception 'Missing video'; end if;
  if p_action='main' then
    update public.deliverables set metadata=metadata-'video_main'
      where booking_id=p_booking and organization_id=p_org and property_id=b.property_id
        and type in ('video','aerial') and source='manual' and metadata ? 'video_main' and id<>p_id;
    update public.deliverables set metadata=coalesce(metadata,'{}'::jsonb)||'{"video_main":true}'::jsonb where id=p_id;
  elsif p_action in ('share','unshare') then
    if v.state is distinct from 'ready' or d.external_id is distinct from 'booking-video:'||p_id::text then
      raise exception 'Missing upload';
    end if;
    if p_action='share' then share:=coalesce(v.share_id,gen_random_uuid()); end if;
    update public.booking_video_uploads set share_id=share where id=p_id;
    update public.deliverables set metadata=case when share is null
        then (metadata-'video_share')||'{"video_website":false}'::jsonb
        else metadata||jsonb_build_object('video_share',share) end where id=p_id;
  elsif p_action in ('website','hide') then
    if p_action='website' and (
      (d.metadata->>'video_source'='stream' and v.share_id is null)
      or d.metadata->>'video_source'='dropbox' or d.metadata->>'delivery_kind'='download'
    ) then raise exception 'No public player'; end if;
    update public.deliverables set metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('video_website',p_action='website') where id=p_id;
  elsif p_action='rename' and length(btrim(p_input->>'title')) between 1 and 100 then
    update public.deliverables set metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('delivery_label',btrim(p_input->>'title')) where id=p_id;
    update public.booking_video_uploads set title=btrim(p_input->>'title') where id=v.id;
  else raise exception 'Unsupported video action';
  end if;
  return 'ok';
end $$;
revoke all on function public.manage_booking_video(uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.manage_booking_video(uuid,uuid,uuid,uuid,text,jsonb) to service_role;

-- ============================================================================
-- End supabase/migrations/20261222145500_booking_videos.sql
-- ============================================================================
