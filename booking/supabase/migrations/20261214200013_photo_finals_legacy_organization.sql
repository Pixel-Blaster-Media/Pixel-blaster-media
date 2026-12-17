-- Compatibility with the existing Pixel Blaster organization identifier.
-- Protected by the same runtime allowlists, current membership/ownership,
-- rights, and booking checks. All non-organization identifiers remain v4.
create function public.photo_finals_scoped_identifiers(p_org text, variadic ids text[])
returns void language plpgsql immutable set search_path='' as $$
begin
 if p_org is distinct from '00000000-0000-0000-0000-000000000001' then
  perform public.photo_finals_identifiers(p_org);
 end if;
 perform public.photo_finals_identifiers(variadic ids);
end $$;
revoke all on function public.photo_finals_scoped_identifiers(text,text[]) from public, anon, authenticated;
grant execute on function public.photo_finals_scoped_identifiers(text,text[]) to service_role;


create or replace function public.photo_finals_release_manifest(p_org uuid,p_booking uuid,p_property uuid,p_batch uuid,p_release uuid,p_revision integer,p_versions jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v public.media_versions; item jsonb; items jsonb:='[]'; n integer:=0; total bigint:=0; assets uuid[]:='{}';
begin
 perform public.photo_finals_scoped_identifiers(p_org::text,p_booking::text,p_property::text,p_batch::text,p_release::text);
 if jsonb_typeof(p_versions) is distinct from 'array' or jsonb_array_length(p_versions) not between 1 and 100 then raise exception 'finals_selection_invalid' using errcode='22023';end if;
 if not exists(select 1 from public.media_batches where organization_id=p_org and id=p_batch and property_id=p_property and booking_id=p_booking)
 or not exists(select 1 from public.bookings where organization_id=p_org and id=p_booking and property_id=p_property) then raise exception 'finals_booking_denied' using errcode='42501';end if;
 perform public.photo_finals_identifiers(variadic array(select value from jsonb_array_elements_text(p_versions)));
 -- Sorted locks avoid reversed-selection deadlocks; output uses submitted ordinality.
 perform 1 from public.media_versions where organization_id=p_org and id in(select value::uuid from jsonb_array_elements_text(p_versions)) order by id for share;
 for item in select value from jsonb_array_elements(p_versions) loop
  if jsonb_typeof(item) is distinct from 'string' then raise exception 'finals_selection_invalid' using errcode='22023';end if;
  select * into v from public.media_versions where organization_id=p_org and id=(item#>>'{}')::uuid and property_id=p_property and batch_id=p_batch;
  if not found or not coalesce(v.ingest_state in ('accepted','deriving','review_pending') and v.object_tier='master'
   and v.mime_type='image/jpeg' and v.accepted_at<=clock_timestamp() and v.byte_size between 1 and 33554432
   and v.width_px between 1 and 16384 and v.height_px between 1 and 16384 and v.width_px::bigint*v.height_px<=100000000
   and v.bucket_name is not null and octet_length(v.sha256)=32
   and v.object_key='masters/'||p_org||'/'||v.asset_id||'/'||v.id||'/'||encode(v.sha256,'hex')||'.jpg'
   and (v.rights_effective_at is null or v.rights_effective_at<=clock_timestamp())
   and (v.rights_expires_at is null or v.rights_expires_at>clock_timestamp()),false)
   or v.asset_id=any(assets) then raise exception 'finals_selection_invalid' using errcode='23514';end if;
  perform public.photo_finals_identifiers(v.id::text,v.asset_id::text);
  assets:=array_append(assets,v.asset_id);total:=total+v.byte_size;
  if total>1073741824 then raise exception 'finals_selection_bound' using errcode='54000';end if;
  items:=items||jsonb_build_array(jsonb_build_object('position',n,'media_version_id',v.id,'asset_id',v.asset_id,'version_number',v.version_number,
   'display_filename',lpad((n+1)::text,3,'0')||'.jpg','bucket_name',v.bucket_name,'object_key',v.object_key,'sha256',encode(v.sha256,'hex'),
   'byte_size',v.byte_size,'mime_type',v.mime_type,'width_px',v.width_px,'height_px',v.height_px,'edit_class',v.edit_class,'disclosure_class',v.disclosure_class,
   'rights_effective_at',v.rights_effective_at,'rights_expires_at',v.rights_expires_at));n:=n+1;
 end loop;
 return jsonb_build_object('kind','finished_jpeg_release.v2','manifest_version',2,'organization_id',p_org,'booking_id',p_booking,'property_id',p_property,
  'batch_id',p_batch,'release_id',p_release,'revision_number',p_revision,'transforms',public.photo_finals_transform_specs(),'items',items);
end $$;

create or replace function public.photo_finals_prepare_release(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_batch uuid,p_release uuid,p_expected_revision integer,p_versions jsonb)
returns public.gallery_releases language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare r public.gallery_releases; prev public.gallery_releases; m jsonb; item jsonb; d uuid; download_id uuid;
begin
 perform public.photo_finals_scoped_identifiers(p_org::text,p_actor::text,p_booking::text,p_property::text,p_batch::text,p_release::text);
 if jsonb_typeof(p_versions) is distinct from 'array' then raise exception 'finals_selection_invalid' using errcode='22023';end if;
 perform public.photo_finals_identifiers(variadic array(select value from jsonb_array_elements_text(p_versions)));
 perform public.photo_finals_release_actor(p_org,p_actor);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals-release:'||p_org||':'||p_batch,0));
 perform 1 from public.media_batches where organization_id=p_org and id=p_batch and booking_id=p_booking and property_id=p_property;
 if not found then raise exception 'finals_booking_denied' using errcode='42501';end if;
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release;
 if found then
  if r.batch_id is distinct from p_batch or r.property_id is distinct from p_property or r.revision_number is distinct from p_expected_revision+1
   or (select jsonb_agg(x->'media_version_id' order by ord) from jsonb_array_elements(r.manifest->'items') with ordinality as t(x,ord)) is distinct from p_versions
   then raise exception 'finals_release_replay_conflict' using errcode='23514';end if;return r;
 end if;
 select * into prev from public.gallery_releases where organization_id=p_org and property_id=p_property and batch_id=p_batch order by revision_number desc limit 1;
 if p_expected_revision is null or coalesce(prev.revision_number,0)<>p_expected_revision then raise exception 'finals_stale_revision' using errcode='40001';end if;
 m:=public.photo_finals_release_manifest(p_org,p_booking,p_property,p_batch,p_release,p_expected_revision+1,p_versions);
 insert into public.gallery_releases(id,organization_id,property_id,batch_id,revision_number,supersedes_release_id,manifest_version,manifest,manifest_sha256,created_by)
 values(p_release,p_org,p_property,p_batch,p_expected_revision+1,prev.id,2,m,pg_catalog.sha256(convert_to(m::text,'UTF8')),p_actor) returning * into r;
 for item in select value from jsonb_array_elements(m->'items') loop
  insert into public.media_derivatives(organization_id,property_id,batch_id,source_version_id,profile_id,profile_version,derivative_class,profile_status)
  values(p_org,p_property,p_batch,(item->>'media_version_id')::uuid,'web.listing.2048.v1',2,'web','defined') on conflict(organization_id,source_version_id,profile_id,profile_version) do nothing;
  select id into d from public.media_derivatives where organization_id=p_org and source_version_id=(item->>'media_version_id')::uuid and profile_id='web.listing.2048.v1' and profile_version=2;
  insert into public.media_derivatives(organization_id,property_id,batch_id,source_version_id,profile_id,profile_version,derivative_class,profile_status)
  values(p_org,p_property,p_batch,(item->>'media_version_id')::uuid,'ontario.proptx.provisional.2026-08-11.v1',2,'mls','provisional') on conflict(organization_id,source_version_id,profile_id,profile_version) do nothing;
  select id into download_id from public.media_derivatives where organization_id=p_org and source_version_id=(item->>'media_version_id')::uuid and profile_id='ontario.proptx.provisional.2026-08-11.v1' and profile_version=2;
  insert into public.gallery_release_items(organization_id,property_id,batch_id,release_id,media_version_id,display_derivative_id,download_derivative_id,position,display_filename)
  values(p_org,p_property,p_batch,r.id,(item->>'media_version_id')::uuid,d,download_id,(item->>'position')::integer,item->>'display_filename');
 end loop;
 update public.gallery_releases set state='review_pending' where organization_id=p_org and id=r.id returning * into r;return r;
end $$;

create or replace function public.photo_finals_approve_release(p_org uuid,p_actor uuid,p_booking uuid,p_property uuid,p_release uuid,p_revision integer,p_hash text)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='5s' as $$
declare r public.gallery_releases; m jsonb; b public.media_batches; ids jsonb; j uuid;
begin
 perform public.photo_finals_scoped_identifiers(p_org::text,p_actor::text,p_booking::text,p_property::text,p_release::text);
 perform public.photo_finals_release_actor(p_org,p_actor);
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release;
 if not found or r.property_id is distinct from p_property or not exists(select 1 from public.media_batches where organization_id=p_org and id=r.batch_id and booking_id=p_booking and property_id=p_property) then raise exception 'finals_release_denied' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finals-release:'||p_org||':'||r.batch_id,0));
 select * into b from public.media_batches where organization_id=p_org and id=r.batch_id;
 select * into r from public.gallery_releases where organization_id=p_org and id=p_release for update;
 if p_revision is distinct from r.revision_number or p_hash is distinct from encode(r.manifest_sha256,'hex') then raise exception 'finals_stale_selection' using errcode='40001';end if;
 if r.approved_at is not null then
  select id into j from public.media_ingest_jobs where organization_id=p_org and finals_release_id=r.id;
  if j is null then raise exception 'finals_job_missing' using errcode='23514';end if;
  return jsonb_build_object('id',r.id,'state',r.state,'job_id',j);
 end if;
 if r.state<>'review_pending' or exists(select 1 from public.gallery_releases where organization_id=p_org and batch_id=r.batch_id and revision_number>r.revision_number) then raise exception 'finals_stale_revision' using errcode='40001';end if;
 select jsonb_agg(to_jsonb(media_version_id) order by position) into ids from public.gallery_release_items where organization_id=p_org and release_id=r.id;
 m:=public.photo_finals_release_manifest(p_org,b.booking_id,r.property_id,r.batch_id,r.id,r.revision_number,ids);
 if m is distinct from r.manifest or pg_catalog.sha256(convert_to(m::text,'UTF8')) is distinct from r.manifest_sha256 or exists(select 1 from public.gallery_release_items i where i.organization_id=p_org and i.release_id=r.id and
  (i.position not between 0 and jsonb_array_length(ids)-1 or i.display_filename<>lpad((i.position+1)::text,3,'0')||'.jpg'
   or not exists(select 1 from public.media_derivatives d where d.organization_id=p_org and d.id=i.display_derivative_id and d.source_version_id=i.media_version_id and d.profile_id='web.listing.2048.v1' and d.profile_version=2)
   or not exists(select 1 from public.media_derivatives d where d.organization_id=p_org and d.id=i.download_derivative_id and d.source_version_id=i.media_version_id and d.profile_id='ontario.proptx.provisional.2026-08-11.v1' and d.profile_version=2))) then raise exception 'finals_stale_selection' using errcode='40001';end if;
 update public.gallery_release_items set approval_state='approved',approved_by=p_actor,approved_at=clock_timestamp() where organization_id=p_org and release_id=r.id;
 update public.gallery_releases set state='approved',approved_by=p_actor,approved_at=clock_timestamp() where organization_id=p_org and id=r.id;
 insert into public.media_packages(organization_id,property_id,batch_id,release_id,package_type,manifest_sha256)
 select p_org,r.property_id,r.batch_id,r.id,x,r.manifest_sha256 from unnest(array['full_res_zip','mls_zip']) x;
 insert into public.media_ingest_jobs(organization_id,property_id,batch_id,job_kind,idempotency_key,finals_release_id,finals_actor_id)
 values(p_org,r.property_id,r.batch_id,'package','finals_package:'||r.id,r.id,p_actor) returning id into j;
 update public.gallery_releases set state='packaging' where organization_id=p_org and id=r.id;
 return jsonb_build_object('id',r.id,'state','packaging','job_id',j);
end $$;

create or replace function public.photo_finals_index_hash(p_index jsonb) returns text language plpgsql immutable set search_path='' as $$
declare n bigint; c integer; b bytea;
begin
 if not coalesce(jsonb_typeof(p_index)='object' and p_index->'version'='1'::jsonb and p_index->'chunk_size'='131072'::jsonb
 and jsonb_typeof(p_index->'byte_size')='number' and (p_index->>'byte_size')::numeric=trunc((p_index->>'byte_size')::numeric)
 and (p_index->>'byte_size')::bigint between 1 and 1100000000
 and p_index->>'manifest_sha256' ~ '^[0-9a-f]{64}$' and p_index->>'package_sha256' ~ '^[0-9a-f]{64}$'
 and p_index->>'digests' ~ '^[0-9a-f]+$',false) then raise exception 'finals_index_invalid' using errcode='23514';end if;
 perform public.photo_finals_scoped_identifiers(p_index->>'organization_id',p_index->>'package_id',p_index->>'release_id');
 n:=(p_index->>'byte_size')::bigint;c:=((n+131071)/131072)::integer;
 if p_index->'chunk_count' is distinct from to_jsonb(c) or length(p_index->>'digests')<>c*64 then raise exception 'finals_index_geometry' using errcode='23514';end if;
 b:=convert_to('PFCHIDX1','UTF8')||uuid_send((p_index->>'organization_id')::uuid)||uuid_send((p_index->>'package_id')::uuid)||uuid_send((p_index->>'release_id')::uuid)
 ||decode(p_index->>'manifest_sha256','hex')||decode(p_index->>'package_sha256','hex')||int8send(n)||int4send(131072)||int4send(c)||decode(p_index->>'digests','hex');
 return encode(sha256(b),'hex');
end $$;
