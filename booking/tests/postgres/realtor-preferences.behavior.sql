\set ON_ERROR_STOP on
-- Run only through the disposable PostgreSQL 17 clean-bootstrap harness.
-- This exercises the final catalog wrapper, Auth triggers, overlap constraint,
-- lifecycle triggers and service-role grants together. It sends no provider I/O.
begin;
insert into public.organizations(id,name,slug) values
 ('11111111-1111-4111-8111-111111111111','Audit A','audit-a'),
 ('22222222-2222-4222-8222-222222222222','Audit B','audit-b');
insert into auth.users(id,email) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','a@audit.invalid'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','b@audit.invalid'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','c@audit.invalid');
update auth.users set raw_app_meta_data=jsonb_build_object('realtor_organization_id',
 case when email='b@audit.invalid' then '22222222-2222-4222-8222-222222222222'
 else '11111111-1111-4111-8111-111111111111' end) where email like '%@audit.invalid';
insert into public.catalog_items(id,organization_id,slug,name,kind,duration_minutes,price_cents,is_photo) values
 ('10000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','audit_photo','Audit Photo','a_la_carte',90,20000,true),
 ('20000000-0000-4000-8000-000000000001','22222222-2222-4222-8222-222222222222','audit_photo','Audit Photo','a_la_carte',90,20000,true);
set local role service_role;
do $$
declare
 org uuid:='11111111-1111-4111-8111-111111111111'; owner uuid:='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 other uuid:='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
 phone uuid:=gen_random_uuid(); booking uuid:=gen_random_uuid(); delivery uuid:=gen_random_uuid();
 billing uuid:=gen_random_uuid(); copy uuid:=gen_random_uuid(); target uuid; routes jsonb; reminder jsonb;
begin
 assert not has_function_privilege('anon','public.booking_email_routes(uuid,uuid)','execute');
 assert not has_function_privilege('authenticated','public.save_realtor_preferences(uuid,uuid,jsonb)','execute');
 assert not has_table_privilege('authenticated','public.realtor_email_preferences','select');
 insert into public.realtor_login_methods(id,organization_id,profile_id,kind,identifier,can_login) values
   (phone,org,owner,'phone','9055550194',true),
   (booking,org,owner,'email','booking@example.invalid',true),
   (delivery,org,owner,'email','delivery@example.invalid',false),
   (billing,org,owner,'email','billing@example.invalid',false),
   (copy,org,owner,'email','cc@example.invalid',false);
 assert not public.save_realtor_preferences(org,other,jsonb_build_array(jsonb_build_object('channel','billing','method_id',billing)));
 assert public.save_realtor_preferences(org,owner,jsonb_build_array(
   jsonb_build_object('channel','booking','method_id',booking),
   jsonb_build_object('channel','delivery','method_id',delivery),
   jsonb_build_object('channel','delivery_cc','method_id',copy),
   jsonb_build_object('channel','billing','method_id',billing)));
 assert not public.save_realtor_preferences(org,owner,jsonb_build_array(jsonb_build_object('channel','billing','method_id',phone)));
 target := (public.create_public_booking_with_jobs_v2('2026-09-30-v1',gen_random_uuid(),org,owner,
  '10 Test St','Toronto','M1M 1M1','1',date_trunc('second',now())+interval '120 days',1800,'vacant',false,
  'Fixture',array['10000000-0000-4000-8000-000000000001'::uuid],'{}'::uuid[])->>'booking_id')::uuid;
 assert target is not null;
 routes:=public.booking_email_routes(org,target);
 assert routes='{"booking":"booking@example.invalid","delivery":"delivery@example.invalid","billing":"billing@example.invalid","copies":["cc@example.invalid"]}'::jsonb;
 assert public.booking_email_routes('22222222-2222-4222-8222-222222222222',target) is null;
 assert exists(select 1 from public.integration_jobs where booking_id=target and job_type='email.booking.confirmation'
    and payload#>>'{realtor,booking_email}'='booking@example.invalid' and payload#>>'{realtor,email}'='a@audit.invalid'
    and payload#>'{realtor,delivery_cc_emails}'='[]'::jsonb);
 assert not exists(select 1 from public.integration_jobs where booking_id=target and job_type<>'email.booking.confirmation'
    and payload#>>'{realtor,booking_email}' is not null);
 perform public.change_booking_with_lifecycle_notices(org,target,(select lifecycle_version from public.bookings where id=target),
  'rescheduled','realtor',
  '[{"recipient":"realtor","payload":{"to":"a@audit.invalid","from":"studio@audit.invalid","replyTo":null,"subject":"Changed","html":"<p>Fixture</p>"}},{"recipient":"admin","payload":{"to":"studio@example.invalid","from":"studio@audit.invalid","replyTo":null,"subject":"Changed","html":"<p>Fixture</p>"}}]'::jsonb,
  now()+interval '12 hours',now()+interval '12 hours'+(select scheduled_ends_at-scheduled_at from public.bookings where id=target));
 reminder:=public.claim_booking_reminder(org,target,(select schedule_version from public.bookings where id=target),gen_random_uuid());
 delete from public.realtor_login_methods where id=booking;
 assert public.booking_email_routes(org,target)->>'booking'='a@audit.invalid';
 assert public.booking_email_routes(org,target)->>'billing'='billing@example.invalid';
 assert public.save_realtor_preferences(org,owner,'[]'::jsonb);
 assert public.booking_email_routes(org,target) is null;
 assert reminder->>'preferred_recipient'='booking@example.invalid';
 assert (select payload->>'to'='booking@example.invalid' from public.booking_lifecycle_notices where booking_id=target and recipient='realtor');
 assert (select payload->>'to'='studio@example.invalid' from public.booking_lifecycle_notices where booking_id=target and recipient='admin');
end $$;
set constraints all immediate;
rollback;
