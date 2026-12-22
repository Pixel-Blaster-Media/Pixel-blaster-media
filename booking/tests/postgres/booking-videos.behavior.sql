\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('56000000-0000-4000-8000-000000000101','client@films.invalid'),
 ('56000000-0000-4000-8000-000000000102','studio@films.invalid');
update auth.users set raw_app_meta_data=jsonb_build_object('realtor_organization_id',
 '00000000-0000-0000-0000-000000000001') where email like '%@films.invalid';
update public.profiles set role='admin' where id='56000000-0000-4000-8000-000000000102';
update public.organization_members set role='admin' where profile_id='56000000-0000-4000-8000-000000000102';
insert into public.properties(id,organization_id,owner_id,street_address) values
 ('56000000-0000-4000-8000-000000000103','00000000-0000-0000-0000-000000000001',
  '56000000-0000-4000-8000-000000000101','Film Road');
insert into public.bookings(id,organization_id,property_id,owner_id,status,realtor_media_access)
 select i,'00000000-0000-0000-0000-000000000001','56000000-0000-4000-8000-000000000103',
  '56000000-0000-4000-8000-000000000101','editing','download'
 from unnest(array['56000000-0000-4000-8000-000000000104','56000000-0000-4000-8000-000000000105']::uuid[]) i;
set local role service_role;
do $$ declare
 org uuid := '00000000-0000-0000-0000-000000000001';
 customer uuid := '56000000-0000-4000-8000-000000000101';
 actor uuid := '56000000-0000-4000-8000-000000000102';
 shoot uuid := '56000000-0000-4000-8000-000000000104';
 other uuid := '56000000-0000-4000-8000-000000000105';
 film uuid := gen_random_uuid();
 reel uuid := gen_random_uuid();
 old_key uuid;
 who text;
 file jsonb := jsonb_build_object('size',5000000000,'fingerprint',repeat('f',64),'title','Walkthrough');
 link jsonb := '{"title":"Social","source":"vimeo","kind":"streaming","url":"https://vimeo.com/123456"}';
 done jsonb := jsonb_build_object('width',1920,'height',1080,'seconds',60,'uid',repeat('a',32),
     'url','https://pixelblastermedia.com/portal/videos/'||shoot||'/'||film);
begin
 foreach who in array array['anon','authenticated'] loop
   if has_function_privilege(who,'public.manage_booking_video(uuid,uuid,uuid,uuid,text,jsonb)','execute')
     or has_table_privilege(who,'public.booking_video_uploads','select,insert,update,delete') then
     raise exception 'Browser access to video secrets';
   end if;
 end loop;
 begin
   perform public.manage_booking_video(org,customer,shoot,film,'reserve',file);
   raise exception 'Non-admin accepted';
 exception when raise_exception then if sqlerrm<>'Video access denied' then raise; end if;
 end;
 begin
   perform public.manage_booking_video(gen_random_uuid(),actor,shoot,film,'reserve',file);
   raise exception 'Wrong team accepted';
 exception when raise_exception then if sqlerrm<>'Video access denied' then raise; end if;
 end;
 assert public.manage_booking_video(org,actor,shoot,film,'reserve',file)=film::text;
 assert public.manage_booking_video(org,actor,shoot,reel,'reserve',file)=film::text;
 assert not exists(select 1 from public.deliverables where booking_id=shoot);
 update public.booking_video_uploads set state='uploading',stream_uid=repeat('a',32),upload_url='https://upload.videodelivery.net/fixture' where id=film;
 begin
   perform public.manage_booking_video(org,actor,shoot,film,'finish',done||'{"uid":"wrong"}');
   raise exception 'Different upload accepted';
 exception when raise_exception then if sqlerrm<>'Upload changed' then raise; end if;
 end;
 assert public.manage_booking_video(org,actor,shoot,film,'finish',done)='ready';
 assert public.manage_booking_video(org,actor,shoot,film,'finish',done)='ready';
 assert (select upload_url is null and share_id is null from public.booking_video_uploads where id=film);
 assert (select not(metadata ? 'video_share') and metadata->>'video_website'='false' and metadata::text not like '%videodelivery%'
         and metadata::text not like '%'||repeat('a',32)||'%' from public.deliverables where id=film);
 assert public.manage_booking_video(org,actor,shoot,reel,'add',link)='ok';
 assert public.manage_booking_video(org,actor,shoot,gen_random_uuid(),'add',link)='duplicate';
 assert public.manage_booking_video(org,actor,shoot,reel,'main','{}')='ok';
 assert public.manage_booking_video(org,actor,shoot,film,'main','{}')='ok';
 assert (select count(*)=1 from public.deliverables where booking_id=shoot and metadata->>'video_main'='true');
 assert (select metadata->>'video_main'='true' from public.deliverables where id=film);
 assert public.manage_booking_video(org,actor,shoot,film,'rename','{"title":"Evening tour"}')='ok';
 assert (select title='Evening tour' from public.booking_video_uploads where id=film);
 begin
   perform public.manage_booking_video(org,actor,shoot,film,'website','{}');
   raise exception 'Private video published';
 exception when raise_exception then if sqlerrm<>'No public player' then raise; end if;
 end;
 assert public.manage_booking_video(org,actor,other,film,'remove','{}')='gone';
 assert public.manage_booking_video(org,actor,shoot,film,'share','{}')='ok';
 select share_id into old_key from public.booking_video_uploads where id=film;
 assert old_key is not null;
 assert public.manage_booking_video(org,actor,shoot,film,'website','{}')='ok';
 assert public.manage_booking_video(org,actor,shoot,film,'share','{}')='ok';
 assert (select metadata->>'video_share'=old_key::text and metadata->>'video_website'='true' from public.deliverables where id=film);
 assert public.manage_booking_video(org,actor,shoot,film,'unshare','{}')='ok';
 assert (select not(metadata ? 'video_share') and metadata->>'video_website'='false' from public.deliverables where id=film);
 assert public.manage_booking_video(org,actor,shoot,film,'share','{}')='ok';
 assert (select share_id<>old_key from public.booking_video_uploads where id=film);
 update public.bookings set status='cancelled' where id=shoot;
 begin
   perform public.manage_booking_video(org,actor,shoot,film,'share','{}');
   raise exception 'Cancelled booking shared';
 exception when raise_exception then if sqlerrm<>'Video booking unavailable' then raise; end if;
 end;
 assert public.manage_booking_video(org,actor,shoot,film,'unshare','{}')='ok';
 assert public.manage_booking_video(org,actor,shoot,film,'remove','{}')='removing';
 assert public.manage_booking_video(org,actor,shoot,film,'remove','{}')='removing';
 assert (select state='removing' and share_id is null from public.booking_video_uploads where id=film);
 assert public.manage_booking_video(org,actor,shoot,reel,'remove','{}')='gone';
 assert not exists(select 1 from public.deliverables where booking_id=shoot);
end $$;
rollback;
\echo BOOKING_VIDEOS_PASSED
