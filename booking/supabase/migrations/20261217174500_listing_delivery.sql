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
