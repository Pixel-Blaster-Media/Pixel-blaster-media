-- Local disposable schema only. No provider calls.
begin;
insert into auth.users(id,email,raw_app_meta_data) values
 ('bf000000-0000-4000-8000-000000000001','address-realtor@example.invalid','{"realtor_organization_id":"00000000-0000-0000-0000-000000000001"}'),
 ('bf000000-0000-4000-8000-000000000002','address-admin@example.invalid','{"realtor_organization_id":"00000000-0000-0000-0000-000000000001"}');
update public.profiles set role='admin' where id='bf000000-0000-4000-8000-000000000002';
update public.organization_members set role='admin' where profile_id='bf000000-0000-4000-8000-000000000002';

set local role service_role;
do $$
declare
 org uuid := '00000000-0000-0000-0000-000000000001';
 realtor uuid := 'bf000000-0000-4000-8000-000000000001';
 actor uuid := 'bf000000-0000-4000-8000-000000000002';
 sku uuid := (select id from public.catalog_items where organization_id=org and slug='video_tour');
 req uuid := gen_random_uuid(); slot timestamptz := date_trunc('second',now())+interval '180 days';
 a jsonb; b jsonb; saved jsonb; retry jsonb; bid uuid; ver bigint;
 before_booking jsonb; before_lines jsonb; before_profile jsonb;
 proc_oid oid := 'public.save_admin_booking_address(uuid,uuid,uuid,uuid,bigint,text,text,text,text,text)'::regprocedure;
begin
 if has_function_privilege('anon',proc_oid,'EXECUTE') or has_function_privilege('authenticated',proc_oid,'EXECUTE') then raise exception 'Browser RPC grant'; end if;
 a:=public.create_public_booking_with_jobs_v2('2026-09-30-v1',gen_random_uuid(),org,realtor,'18 Fixture Road','Hamilton','L8P4S8','A',slot,1800,'vacant',true,'keep me',array[sku],'{}'::uuid[]);
 b:=public.create_public_booking_with_jobs_v2('2026-09-30-v1',gen_random_uuid(),org,realtor,'18 Fixture Road','Hamilton','L8P4S8','B',slot+interval '1 day',1800,'vacant',false,'',array[sku],'{}'::uuid[]);
 bid := (a->>'booking_id')::uuid;
 select to_jsonb(x)-array['property_id','unit_number','updated_at','lifecycle_version','effect_version'],lifecycle_version into before_booking,ver from public.bookings x where x.id=bid;
 select jsonb_agg(to_jsonb(l) order by l.id) into before_lines from public.booking_line_items l where l.booking_id=bid;
 select to_jsonb(p) into before_profile from public.profiles p where p.id=realtor;
 begin
   perform public.save_admin_booking_address(org,realtor,bid,req,ver,'20 Fixture Road','9','Hamilton','ON','L8P4S8');
   raise exception 'Non-admin accepted';
 exception when sqlstate 'PB001' then null; end;
 perform set_config('pixel_booking.quote_policy','fixture-before-address-edit',true);
 saved:=public.save_admin_booking_address(org,actor,bid,req,ver,'20 Fixture Road','9','Hamilton','ON','L8P4S8');
 if current_setting('pixel_booking.quote_policy',true) is distinct from 'fixture-before-address-edit' then
   raise exception 'Address save leaked its quote marker';
 end if;
 if not (saved->>'changed')::boolean or saved->>'property_id'=a->>'property_id' then raise exception 'Property not corrected'; end if;
 if not exists(select 1 from public.bookings where id=bid and property_id=(saved->>'property_id')::uuid and unit_number='9') or
   not exists(select 1 from public.properties where id=(saved->>'property_id')::uuid and street_address='20 Fixture Road' and owner_id=realtor and organization_id=org) then raise exception 'Address/unit not saved'; end if;
 if not exists(select 1 from public.bookings where id=(b->>'booking_id')::uuid and unit_number='B' and property_id=(a->>'property_id')::uuid) or
   not exists(select 1 from public.properties where id=(a->>'property_id')::uuid and street_address='18 Fixture Road') then raise exception 'Shared history changed'; end if;
 if before_booking is distinct from (select to_jsonb(x)-array['property_id','unit_number','updated_at','lifecycle_version','effect_version'] from public.bookings x where x.id=bid) or
    before_lines is distinct from (select jsonb_agg(to_jsonb(l) order by l.id) from public.booking_line_items l where l.booking_id=bid) or
    before_profile is distinct from (select to_jsonb(p) from public.profiles p where p.id=realtor) then raise exception 'Unrelated record changed'; end if;
 retry:=public.save_admin_booking_address(org,actor,bid,req,ver,'20 Fixture Road','9','Hamilton','ON','L8P4S8');
 if retry is distinct from saved||'{"replayed":true}'::jsonb then raise exception 'Retry was not idempotent'; end if;
 begin
   perform public.save_admin_booking_address(org,actor,bid,gen_random_uuid(),ver,'99 Stale Road','','Hamilton','ON','');
   raise exception 'Stale edit accepted';
 exception when sqlstate 'PB004' then null; end;
 saved:=public.save_admin_booking_address(org,actor,bid,gen_random_uuid(),(saved->>'lifecycle_version')::bigint,'20 Fixture Road','','Hamilton','ON','L8P4S8');
 if not exists(select 1 from public.bookings where id=bid and unit_number is null and property_id=(retry->>'property_id')::uuid) then raise exception 'Unit-only change moved property or failed'; end if;
 -- A plain alias has no composite FK. Changing a unit is a different
 -- property for delivery purposes even when the building row does not change.
 update public.bookings set iguide_id='fixture_tour_alias' where id=bid returning lifecycle_version into ver;
 begin
   perform public.save_admin_booking_address(org,actor,bid,gen_random_uuid(),ver,'20 Fixture Road','77','Hamilton','ON','L8P4S8');
   raise exception 'Alias-only iGUIDE silently moved to another unit';
 exception when sqlstate 'PB007' then null; end;
 update public.bookings set iguide_id=null where id=bid returning lifecycle_version into ver;
 insert into public.deliverables(booking_id,property_id,type,source,url)
   values(bid,(saved->>'property_id')::uuid,'photo_gallery','manual','https://fixture.invalid/gallery');
 begin
   perform public.save_admin_booking_address(org,actor,bid,gen_random_uuid(),ver,'99 Wrong Road','','Hamilton','ON','');
   raise exception 'Linked gallery silently repointed';
 exception when sqlstate 'PB007' then null; end;
 if exists(select 1 from public.properties where owner_id=realtor and street_address='99 Wrong Road')
   or not exists(select 1 from public.bookings where id=bid and property_id=(saved->>'property_id')::uuid and unit_number is null)
   then raise exception 'Blocked save left partial changes'; end if;
end $$;

-- A released quote-policy pause must still refuse the new path and roll back
-- the whole edit. This scratch test restores the old policy with ROLLBACK.
reset role;
create or replace function public.current_booking_quote_policy()
returns text language sql stable security invoker set search_path='' as $$ select 'paused'::text $$;
set local role service_role;
do $pause$
declare
 org uuid := '00000000-0000-0000-0000-000000000001';
 realtor uuid := 'bf000000-0000-4000-8000-000000000001';
 actor uuid := 'bf000000-0000-4000-8000-000000000002';
 original public.bookings%rowtype;
 req uuid := gen_random_uuid();
begin
 select * into strict original from public.bookings where organization_id=org and owner_id=realtor and unit_number='B';
 perform set_config('pixel_booking.quote_policy','fixture-before-paused-edit',true);
 begin
   perform public.save_admin_booking_address(org,actor,original.id,req,original.lifecycle_version,'77 Paused Road','2','Hamilton','ON','L8P4S8');
   raise exception 'Address editor wrote during quote-policy pause';
 exception when sqlstate 'PB005' then null; end;
 if current_setting('pixel_booking.quote_policy',true) is distinct from 'fixture-before-paused-edit'
    or exists(select 1 from public.properties where owner_id=realtor and street_address='77 Paused Road')
    or exists(select 1 from public.admin_booking_requests where organization_id=org and request_id=req)
    or not exists(select 1 from public.bookings where id=original.id and property_id=original.property_id
      and unit_number=original.unit_number and lifecycle_version=original.lifecycle_version)
 then raise exception 'Refused address edit left partial changes'; end if;
end $pause$;
rollback;
