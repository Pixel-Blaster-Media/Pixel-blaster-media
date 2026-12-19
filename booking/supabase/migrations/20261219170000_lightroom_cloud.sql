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
