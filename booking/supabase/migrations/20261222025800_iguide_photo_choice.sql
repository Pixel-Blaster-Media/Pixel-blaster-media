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
