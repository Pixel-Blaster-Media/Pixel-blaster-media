\set ON_ERROR_STOP on
begin;
insert into public.organizations(id,name,slug) values
 ('10000000-0000-4000-8000-000000000001','Phone approvals','phone-testing'),
 ('10000000-0000-4000-8000-000000000002','Other workspace','phone-testing-other');
insert into auth.users(id,email,raw_app_meta_data)
select ('20000000-0000-4000-8000-00000000000'||n)::uuid, 'person'||n||'@example.invalid',
 jsonb_build_object('realtor_organization_id','10000000-0000-4000-8000-000000000001') from generate_series(1,5) n;
update public.profiles set phone='+1 (905) 555-0123',alternate_phones=array['905-555-0124']
 where id='20000000-0000-4000-8000-000000000001';
update public.profiles set role='admin' where id='20000000-0000-4000-8000-000000000003';
update public.organization_members set role='owner' where profile_id='20000000-0000-4000-8000-000000000003';
update public.profiles set archived_at=now() where id='20000000-0000-4000-8000-000000000004';
update public.organization_members set role='admin' where profile_id='20000000-0000-4000-8000-000000000004';
do $$ declare f record; begin
 for f in select oid from pg_proc where proname in ('request_realtor_phone','review_realtor_phone') loop
   assert not has_function_privilege('anon',f.oid,'EXECUTE');
   assert not has_function_privilege('authenticated',f.oid,'EXECUTE');
 end loop;
 assert (select relrowsecurity from pg_class where oid='public.realtor_phone_requests'::regclass);
 assert not has_table_privilege('authenticated','public.realtor_phone_requests','SELECT,INSERT,UPDATE,DELETE');
 assert not has_table_privilege('anon','public.realtor_phone_requests','SELECT,INSERT,UPDATE,DELETE');
end $$;
set local role service_role;
do $$
declare
 org uuid:='10000000-0000-4000-8000-000000000001'; other_org uuid:='10000000-0000-4000-8000-000000000002';
 agent uuid:='20000000-0000-4000-8000-000000000001'; other_agent uuid:='20000000-0000-4000-8000-000000000002';
 reviewer uuid:='20000000-0000-4000-8000-000000000003'; archived uuid:='20000000-0000-4000-8000-000000000004';
 another uuid:='20000000-0000-4000-8000-000000000005'; req uuid; duplicate uuid;
begin
 assert public.request_realtor_phone(other_org,agent,'9055550100')='invalid';
 assert public.request_realtor_phone(org,reviewer,'9055550100')='invalid';
 assert public.request_realtor_phone(org,archived,'9055550100')='invalid';
 assert public.request_realtor_phone(org,agent,'123')='invalid';
 assert public.request_realtor_phone(org,agent,'9055550123')='existing';
 assert public.request_realtor_phone(org,agent,'9055550100')='requested';
 assert public.request_realtor_phone(org,agent,'9055550100')='pending';
 select id into strict req from public.realtor_phone_requests where profile_id=agent;
 assert not exists(select 1 from public.resolve_realtor_login(org,'phone','9055550100'));
 assert public.review_realtor_phone(other_org,reviewer,req,true)='invalid';
 assert public.review_realtor_phone(org,agent,req,true)='invalid';
 assert public.review_realtor_phone(org,other_agent,req,true)='invalid';
 assert public.review_realtor_phone(org,archived,req,true)='invalid';
 assert public.review_realtor_phone(org,reviewer,req,null)='invalid';
 assert public.request_realtor_phone(org,other_agent,'9055550100')='requested';
 select id into strict duplicate from public.realtor_phone_requests where profile_id=other_agent;
 assert public.review_realtor_phone(org,reviewer,req,true)='approved';
 assert public.review_realtor_phone(org,reviewer,req,false)='invalid';
 assert public.review_realtor_phone(org,reviewer,duplicate,true)='unavailable';
 assert public.review_realtor_phone(org,reviewer,duplicate,false)='declined';
 assert public.review_realtor_phone(org,reviewer,duplicate,true)='invalid';
 assert (select phone is null and reviewed_by=reviewer and reviewed_at is not null
   from public.realtor_phone_requests where id=req);
 assert (select id from public.resolve_realtor_login(org,'phone','9055550100'))=agent;
 assert (select id from public.resolve_realtor_login(org,'phone','9055550123'))=agent;
 assert not exists(select 1 from public.resolve_realtor_login(org,'phone','9055550124'));
 assert not exists(select 1 from public.resolve_realtor_login(other_org,'phone','9055550100'));
 assert public.request_realtor_phone(org,agent,'9055550100')='existing';
 assert public.request_realtor_phone(org,agent,'9055550101')='requested';
 select id into strict req from public.realtor_phone_requests where phone='9055550101';
 update public.realtor_phone_requests set status='cancelled',phone=null where id=req and status='pending';
 assert public.review_realtor_phone(org,reviewer,req,true)='invalid';
 assert not exists(select 1 from public.resolve_realtor_login(org,'phone','9055550101'));
 assert public.request_realtor_phone(org,other_agent,'9055550123')='requested';
 select id into strict req from public.realtor_phone_requests where phone='9055550123';
 assert public.review_realtor_phone(org,reviewer,req,true)='unavailable';
 assert (select id from public.resolve_realtor_login(org,'phone','9055550123'))=agent;
 assert public.request_realtor_phone(org,another,'9055550102')='requested';
 select id into strict req from public.realtor_phone_requests where phone='9055550102';
 update public.profiles set archived_at=now() where id=another;
 assert public.review_realtor_phone(org,reviewer,req,true)='invalid';
 assert public.request_realtor_phone(org,agent,'9055550103')='requested';
 select id into strict req from public.realtor_phone_requests where phone='9055550103';
 assert public.review_realtor_phone(org,reviewer,req,true)='approved';
 assert (select id from public.resolve_realtor_login(org,'phone','9055550103'))=agent;
 delete from public.realtor_login_methods where profile_id=agent and identifier='9055550100';
 assert not exists(select 1 from public.resolve_realtor_login(org,'phone','9055550100'));
 assert (select id from public.resolve_realtor_login(org,'phone','9055550103'))=agent;
 assert (select id from public.resolve_realtor_login(org,'email','person1@example.invalid'))=agent;
 assert public.request_realtor_phone(org,other_agent,'9055550100')='requested';
 assert not exists(select 1 from public.realtor_phone_requests where id=duplicate and phone is not null);
 assert not exists(select 1 from public.realtor_method_challenges where organization_id=org);
end $$;
rollback;
