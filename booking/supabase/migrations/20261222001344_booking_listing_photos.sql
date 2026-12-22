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
