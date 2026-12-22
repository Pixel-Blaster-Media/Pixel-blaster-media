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
