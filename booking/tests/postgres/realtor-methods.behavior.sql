\set ON_ERROR_STOP on
begin;
insert into public.organizations(id,name,slug) values
 ('10000000-0000-4000-8000-000000000001','Account tests','method-testing'),
 ('10000000-0000-4000-8000-000000000002','Other test','method-testing-other');
insert into auth.users(id,email,raw_app_meta_data)
select ('20000000-0000-4000-8000-00000000000'||n)::uuid, 'person'||n||'@example.invalid',
 jsonb_build_object('realtor_organization_id','10000000-0000-4000-8000-000000000001') from generate_series(1,2) n;
update public.profiles set phone='+1 (905) 555-0123',alternate_phones=array['905-555-0124']
 where organization_id='10000000-0000-4000-8000-000000000001';
do $$ declare f record; begin
 for f in select oid from pg_proc where proname in ('resolve_realtor_login','begin_realtor_method','finish_realtor_method') loop
   assert not has_function_privilege('anon',f.oid,'EXECUTE');
   assert not has_function_privilege('authenticated',f.oid,'EXECUTE');
 end loop;
 assert not has_table_privilege('authenticated','public.realtor_login_methods','SELECT');
 assert not has_table_privilege('anon','public.realtor_method_challenges','SELECT');
end $$;
set local role service_role;
do $$
declare
 org uuid:='10000000-0000-4000-8000-000000000001'; other_org uuid:='10000000-0000-4000-8000-000000000002';
 owner uuid:='20000000-0000-4000-8000-000000000001'; other_owner uuid:='20000000-0000-4000-8000-000000000002';
 challenge uuid:=gen_random_uuid(); proof text:=repeat('a',64);
begin
 assert (select count(*)=0 from public.resolve_realtor_login(org,'phone','9055550123')), 'shared primary';
 assert (select count(*)=0 from public.resolve_realtor_login(org,'phone','9055550124')), 'unverified contact';
 assert (select id=owner from public.resolve_realtor_login(org,'email','person1@example.invalid'));
 assert not public.begin_realtor_method(other_org,owner,challenge,'email','secondary@example.invalid',true,proof);
 assert public.begin_realtor_method(org,owner,challenge,'email','secondary@example.invalid',true,proof);
 assert not public.begin_realtor_method(org,owner,gen_random_uuid(),'email','different@example.invalid',true,proof);
 assert not public.begin_realtor_method(org,other_owner,gen_random_uuid(),'email','secondary@example.invalid',true,proof);
 assert public.finish_realtor_method(org,other_owner,challenge,proof)='invalid';
 assert public.finish_realtor_method(org,owner,challenge,repeat('c',64))='invalid';
 assert not exists (select 1 from public.resolve_realtor_login(org,'email','secondary@example.invalid'));
 assert public.finish_realtor_method(org,owner,challenge,proof)='verified';
 assert public.finish_realtor_method(org,owner,challenge,proof)='invalid';
 assert (select id=owner from public.resolve_realtor_login(org,'email','secondary@example.invalid'));
 assert not exists (select 1 from public.resolve_realtor_login(other_org,'email','secondary@example.invalid'));
 delete from public.realtor_method_challenges where organization_id=org;
 challenge:=gen_random_uuid();
 assert public.begin_realtor_method(org,other_owner,challenge,'email','secondary@example.invalid',true,proof);
 assert public.finish_realtor_method(org,other_owner,challenge,proof)='unavailable';
 delete from public.realtor_method_challenges where organization_id=org;
 assert public.begin_realtor_method(org,owner,challenge,'email','person2@example.invalid',true,proof);
 assert public.finish_realtor_method(org,owner,challenge,proof)='unavailable';
 delete from public.realtor_method_challenges where organization_id=org;
 assert public.begin_realtor_method(org,owner,challenge,'email','copy@example.invalid',false,proof);
 assert public.finish_realtor_method(org,owner,challenge,proof)='verified';
 assert not exists (select 1 from public.resolve_realtor_login(org,'email','copy@example.invalid'));
 delete from public.realtor_method_challenges where organization_id=org;
 assert public.begin_realtor_method(org,owner,challenge,'phone','9055550109',true,proof);
 update public.realtor_method_challenges set created_at=now()-interval '11 minutes' where organization_id=org;
 assert public.finish_realtor_method(org,owner,challenge,proof)='invalid';
 delete from public.realtor_method_challenges where organization_id=org;
 assert public.begin_realtor_method(org,owner,challenge,'phone','9055550109',true,proof);
 for n in 1..5 loop perform public.finish_realtor_method(org,owner,challenge,'wrong'); end loop;
 assert public.finish_realtor_method(org,owner,challenge,proof)='invalid';
 delete from public.realtor_method_challenges where organization_id=org;
 assert public.begin_realtor_method(org,owner,challenge,'phone','9055550109',true,proof);
 assert public.finish_realtor_method(org,owner,challenge,proof)='verified';
 assert (select id=owner from public.resolve_realtor_login(org,'phone','9055550109'));
 update public.profiles set phone='905.555.0109' where id=other_owner;
 assert not exists (select 1 from public.resolve_realtor_login(org,'phone','9055550109'));
 assert (select id=owner from public.resolve_realtor_login(org,'phone','9055550123'));
 update public.profiles set archived_at=now() where id=owner;
 assert not exists (select 1 from public.resolve_realtor_login(org,'email','secondary@example.invalid'));
end $$;
rollback;
