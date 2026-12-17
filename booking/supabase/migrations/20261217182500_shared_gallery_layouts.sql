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
