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
