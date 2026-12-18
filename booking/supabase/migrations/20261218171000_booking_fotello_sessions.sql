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
