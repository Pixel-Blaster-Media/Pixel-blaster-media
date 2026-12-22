\set ON_ERROR_STOP on
begin;
insert into public.organizations(id,name,slug) values
 ('55000000-0000-4000-8000-000000000100','Gallery test','gallery-choice');
insert into auth.users(id,email) values
 ('55000000-0000-4000-8000-000000000101','customer@choice.invalid'),
 ('55000000-0000-4000-8000-000000000102','studio@choice.invalid');
update auth.users set raw_app_meta_data=jsonb_build_object('realtor_organization_id',
 '55000000-0000-4000-8000-000000000100') where email like '%@choice.invalid';
update public.profiles set role='admin' where id='55000000-0000-4000-8000-000000000102';
update public.organization_members set role='admin' where profile_id='55000000-0000-4000-8000-000000000102';
insert into public.properties(id,organization_id,owner_id,street_address) values
 ('55000000-0000-4000-8000-000000000103','55000000-0000-4000-8000-000000000100',
  '55000000-0000-4000-8000-000000000101','Gallery Road');
insert into public.bookings(id,organization_id,property_id,owner_id,status,iguide_id,iguide_portal_id,realtor_media_access) values
 ('55000000-0000-4000-8000-000000000104','55000000-0000-4000-8000-000000000100',
  '55000000-0000-4000-8000-000000000103','55000000-0000-4000-8000-000000000101','editing','gallery_sample','igCHOICE1','download');

-- Exercise the INSERT and conflict UPDATE triggers exactly as a Portal upsert.
create function pg_temp.release_photos(links jsonb, kind text default 'gallery') returns public.deliverables
language sql as $$
  insert into public.deliverables(booking_id,property_id,type,source,external_id,url,metadata,ready_at)
  select id,property_id,'photo_gallery','iguide',id::text || ':iguide-photos',
    'https://youriguide.com/gallery_sample/f/first.jpg',
    jsonb_build_object('alias',iguide_id,'portal_id',iguide_portal_id,'image_urls',links,'photo_source',kind,
      'high_res_photo_zip_url','https://youriguide.com/gallery_sample/doc/gallery.zip',
      'pbm_photo_batch','untrusted'),now()
  from public.bookings where id='55000000-0000-4000-8000-000000000104'
  on conflict (organization_id,source,external_id) do update
    set metadata=excluded.metadata,url=excluded.url,ready_at=excluded.ready_at
  returning *
$$;
set local role service_role;
do $$ declare
  org uuid := '55000000-0000-4000-8000-000000000100';
  customer uuid := '55000000-0000-4000-8000-000000000101';
  actor uuid := '55000000-0000-4000-8000-000000000102';
  property uuid := '55000000-0000-4000-8000-000000000103';
  shoot uuid := '55000000-0000-4000-8000-000000000104';
  links jsonb := '["https://youriguide.com/gallery_sample/f/first.jpg","https://youriguide.com/gallery_sample/f/second.jpg"]';
  r public.deliverables;
  batch uuid;
  who text;
begin
  foreach who in array array['anon','authenticated'] loop
    if has_function_privilege(who,'public.import_iguide_photos(uuid,uuid,uuid,uuid)','execute')
      or has_function_privilege(who,'public.iguide_existing_photo_count(uuid,uuid,uuid,uuid)','execute')
      or has_function_privilege(who,'public.guard_iguide_photo_release()','execute') then
      raise exception 'Browser access to photo decision';
    end if;
  end loop;
  insert into public.booking_listing_photos(organization_id,booking_id,property_id,owner_id,actor_id,revision,pending)
    values (org,shoot,property,customer,actor,gen_random_uuid(),'[{"asset":"queued"}]');
  r := pg_temp.release_photos(links);
  if r.ready_at is null or r.metadata ? 'pbm_photo_batch' then raise exception 'Private queue blocked auto import'; end if;
  update public.booking_listing_photos set published='[{"asset":"on-site"}]',revision=gen_random_uuid(),gallery_revision=gen_random_uuid()
    where booking_id=shoot;
  r := pg_temp.release_photos(links);
  if r.ready_at is null or r.metadata ? 'pbm_photo_batch' then raise exception 'A sync hid a current gallery'; end if;

  -- A different linked job starts fresh, even if it reuses an alias.
  update public.bookings set iguide_portal_id='igCHOICE2' where id=shoot;
  r := pg_temp.release_photos('["https://youriguide.com/gallery_sample/doc/front.image"]','preview');
  if r.ready_at is not null or public.import_iguide_photos(org,actor,shoot,(r.metadata->>'pbm_photo_batch')::uuid)<>0
    then raise exception 'Cover released as a full gallery'; end if;
  r := pg_temp.release_photos(links);
  batch := (r.metadata->>'pbm_photo_batch')::uuid;
  if r.ready_at is not null or batch is null then raise exception 'Second set was not held'; end if;
  r := pg_temp.release_photos(links);
  if r.ready_at is not null or (r.metadata->>'pbm_photo_batch')::uuid is distinct from batch
    then raise exception 'Identical retry interrupted review'; end if;
  r := pg_temp.release_photos(jsonb_build_array(links->1,links->0));
  if public.import_iguide_photos(org,actor,shoot,batch)<>0 then raise exception 'Changed order accepted'; end if;
  batch := (r.metadata->>'pbm_photo_batch')::uuid;
  r := pg_temp.release_photos(links || '["https://youriguide.com/gallery_sample/f/third.jpg"]');
  if public.import_iguide_photos(org,actor,shoot,batch)<>0 then raise exception 'Stale selection accepted'; end if;
  batch := (r.metadata->>'pbm_photo_batch')::uuid;
  if public.import_iguide_photos(org,customer,shoot,batch)<>0 or
     public.import_iguide_photos(gen_random_uuid(),actor,shoot,batch)<>0 or
     public.import_iguide_photos(org,actor,gen_random_uuid(),batch)<>0 then raise exception 'Unauthorized release'; end if;
  update public.bookings set iguide_portal_id='igCHOICE3' where id=shoot;
  if public.import_iguide_photos(org,actor,shoot,batch)<>0 then raise exception 'Relink not detected'; end if;
  update public.bookings set iguide_portal_id='igCHOICE2' where id=shoot;
  if public.import_iguide_photos(org,actor,shoot,batch)<>3 then raise exception 'Import failed'; end if;
  if public.import_iguide_photos(org,actor,shoot,batch)<>0 then raise exception 'Duplicate import'; end if;
  r := pg_temp.release_photos('[]','preview');
  if r.ready_at is null or jsonb_array_length(r.metadata->'image_urls')<>3 or (r.metadata->>'pbm_photo_batch')::uuid is distinct from batch
    then raise exception 'Sparse retry lost approved photos'; end if;
  r := pg_temp.release_photos(links);
  if r.ready_at is null or (r.metadata->>'pbm_photo_batch')::uuid is distinct from batch then raise exception 'Repeat sync undid import'; end if;
  update public.bookings set iguide_portal_id=null where id=shoot;
  r := pg_temp.release_photos((select jsonb_agg(n) from generate_series(1,1000) n));
  if public.import_iguide_photos(org,actor,shoot,(r.metadata->>'pbm_photo_batch')::uuid)<>-1 then raise exception 'Gallery limit bypassed'; end if;
  update public.booking_listing_photos set published='[]',revision=gen_random_uuid(),gallery_revision=gen_random_uuid()
    where booking_id=shoot;
  r := pg_temp.release_photos(links);
  if r.ready_at is null or r.metadata ? 'pbm_photo_batch' then raise exception 'Empty listing stayed blocked'; end if;

  insert into public.booking_lightroom_jobs(organization_id,booking_id,property_id,owner_id,actor_id,account_id,catalog_id,revision,state)
    values (org,shoot,property,customer,actor,repeat('a',32),repeat('b',32),gen_random_uuid(),
      '{"studio":"uploads","listingPicks":[{"asset":"local"}]}');
  update public.bookings set iguide_id='other_sample',iguide_portal_id='igCHOICE4' where id=shoot;
  r := pg_temp.release_photos(links);
  if r.ready_at is not null then raise exception 'Published Lightroom set ignored'; end if;
  insert into public.deliverables(booking_id,property_id,type,source,external_id,url,ready_at,metadata)
    values (shoot,property,'virtual_tour','iguide',shoot::text||':iguide-tour','https://youriguide.com/other_sample/',now(),'{"living_area":1200}'),
      (shoot,property,'floor_plan','iguide',shoot::text||':iguide-floorplan','https://youriguide.com/other_sample/doc/floor.pdf',now(),'{}');
end $$;

-- A download-enabled owner sees tour, measurements and plan but no raw
-- unapproved gallery URLs, including a ZIP returned in the same response.
set local role authenticated;
set local request.jwt.claim.sub='55000000-0000-4000-8000-000000000101';
do $$ begin
  if (select count(*) from public.deliverables where booking_id='55000000-0000-4000-8000-000000000104')<>2
    or not exists(select 1 from public.deliverables where type='virtual_tour' and metadata->>'living_area'='1200')
    or not exists(select 1 from public.deliverables where type='floor_plan')
    or exists(select 1 from public.deliverables where type='photo_gallery')
    then raise exception 'Unexpected realtor media'; end if;
end $$;
select 'IGUIDE_PHOTO_CHOICE_PASSED';
rollback;
