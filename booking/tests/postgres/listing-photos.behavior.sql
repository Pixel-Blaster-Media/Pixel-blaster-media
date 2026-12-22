\set ON_ERROR_STOP on
-- The disposable fresh-schema harness rolls back this entire fixture.
begin;
insert into public.organizations(id,name,slug) values
 ('55555555-5555-4555-8555-555555555555','Photo test','photo-test');
insert into auth.users(id,email) values
 ('55000000-0000-4000-8000-000000000001','customer@photos.invalid'),
 ('55000000-0000-4000-8000-000000000002','admin@photos.invalid');
update auth.users set raw_app_meta_data=jsonb_build_object('realtor_organization_id',
 '55555555-5555-4555-8555-555555555555') where email like '%@photos.invalid';
update public.profiles set role='admin' where id='55000000-0000-4000-8000-000000000002';
update public.organization_members set role='admin' where profile_id='55000000-0000-4000-8000-000000000002';
insert into public.properties(id,organization_id,owner_id,street_address) values
 ('55000000-0000-4000-8000-000000000003','55555555-5555-4555-8555-555555555555',
  '55000000-0000-4000-8000-000000000001','Example Road');
insert into public.bookings(id,organization_id,property_id,owner_id,status) values
 ('55000000-0000-4000-8000-000000000004','55555555-5555-4555-8555-555555555555',
  '55000000-0000-4000-8000-000000000003','55000000-0000-4000-8000-000000000001','editing');

do $$ declare r text; begin
 if not (select relrowsecurity from pg_class where oid='public.booking_listing_photos'::regclass)
    or has_table_privilege('service_role','public.booking_listing_photos','DELETE') then
   raise exception 'Unsafe photo library permissions';
 end if;
 foreach r in array array['anon','authenticated'] loop
   if has_table_privilege(r,'public.booking_listing_photos','SELECT,INSERT,UPDATE,DELETE')
     or has_function_privilege(r,'public.guard_booking_listing_photos()','EXECUTE') then
     raise exception 'Private library exposed to browser role';
   end if;
 end loop;
end $$;

set local role service_role;
do $$ declare
 org uuid := '55555555-5555-4555-8555-555555555555';
 customer uuid := '55000000-0000-4000-8000-000000000001';
 actor uuid := '55000000-0000-4000-8000-000000000002';
 property uuid := '55000000-0000-4000-8000-000000000003';
 shoot uuid := '55000000-0000-4000-8000-000000000004';
 first_revision uuid := gen_random_uuid();
begin
 begin
   insert into public.booking_listing_photos(organization_id,booking_id,property_id,owner_id,actor_id,revision)
     values (org,shoot,property,customer,customer,first_revision);
   raise exception 'Realtor became a photo operator';
 exception when check_violation then null; end;
 insert into public.booking_listing_photos(organization_id,booking_id,property_id,owner_id,actor_id,revision,pending)
   values (org,shoot,property,customer,actor,first_revision,'[{"asset":"test"}]');
 begin
   update public.booking_listing_photos set owner_id=actor,revision=gen_random_uuid() where booking_id=shoot;
   raise exception 'Photo owner could change';
 exception when check_violation then null; end;
 begin
   update public.booking_listing_photos set published=pending,revision=gen_random_uuid() where booking_id=shoot;
   raise exception 'Gallery update kept a stale revision';
 exception when check_violation then null; end;
 update public.booking_listing_photos set pending='[]',published=pending,revision=gen_random_uuid(),
   gallery_revision=gen_random_uuid(),last_count=1 where booking_id=shoot and revision=first_revision;
 if not found then raise exception 'No confirmed addition'; end if;
 update public.booking_listing_photos set revision=gen_random_uuid() where booking_id=shoot and revision=first_revision;
 if found then raise exception 'Stale write accepted'; end if;
 update public.bookings set status='delivered' where id=shoot;
 begin
   update public.booking_listing_photos set revision=gen_random_uuid() where booking_id=shoot;
   raise exception 'Write after delivery';
 exception when check_violation then null; end;
end $$;
select 'LISTING_PHOTOS_PASSED';
rollback;
