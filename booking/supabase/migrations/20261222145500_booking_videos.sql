-- Upload capabilities and Stream identifiers are never copied to client-readable links.
create table public.booking_video_uploads (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  property_id uuid not null,
  owner_id uuid not null,
  actor_id uuid not null,
  title text not null check (length(btrim(title)) between 1 and 100),
  size_bytes bigint not null check (size_bytes between 1 and 5000000000),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  state text not null default 'reserved' check (state in ('reserved','uploading','ready','removing')),
  stream_uid text unique check (stream_uid ~ '^[0-9a-f]{32}$'),
  upload_url text check (length(upload_url) <= 4096),
  share_id uuid unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check (organization_id = '00000000-0000-0000-0000-000000000001'),
  check (state not in ('uploading','ready') or stream_uid is not null),
  check ((state = 'uploading') = (upload_url is not null)),
  check (state = 'ready' or share_id is null)
);
create index booking_video_booking_idx on public.booking_video_uploads(organization_id,booking_id);
create unique index booking_video_same_file_idx on public.booking_video_uploads(booking_id,fingerprint)
  where state <> 'removing';
alter table public.booking_video_uploads enable row level security;
revoke all on public.booking_video_uploads from public, anon, authenticated;
grant select, insert, update, delete on public.booking_video_uploads to service_role;

-- Serialize mutations with the booking. Only a verified studio operator can
-- change which video leads, release a processed upload or issue a share link.
create function public.manage_booking_video(
  p_org uuid, p_actor uuid, p_booking uuid, p_id uuid, p_action text, p_input jsonb
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  b public.bookings%rowtype;
  v public.booking_video_uploads%rowtype;
  d public.deliverables%rowtype;
  share uuid;
  existing uuid;
begin
  if p_id is null or not exists (
    select 1 from public.organization_members m join public.profiles p on p.id=m.profile_id
    where m.organization_id=p_org and p.organization_id=p_org and m.profile_id=p_actor
      and m.role in ('owner','admin') and p.archived_at is null
  ) then raise exception 'Video access denied'; end if;
  select * into b from public.bookings where id=p_booking and organization_id=p_org for update;
  if not found or (b.status='cancelled' and p_action not in ('remove','unshare')) or not exists (
    select 1 from public.properties where id=b.property_id and owner_id=b.owner_id and organization_id=p_org
  ) then raise exception 'Video booking unavailable'; end if;

  if p_action in ('share','website') and b.realtor_media_access is distinct from 'download' then
    raise exception 'Booking is view only';
  end if;

  if p_action='add' then
    if coalesce(length(btrim(p_input->>'title')),0) not between 1 and 100
      or coalesce(length(p_input->>'url'),0) not between 9 and 2048
      or p_input->>'url' not like 'https://%'
      or coalesce(p_input->>'source','') not in ('youtube','vimeo','dropbox','link')
      or coalesce(p_input->>'kind','') not in ('streaming','download') then
      raise exception 'Invalid video link';
    end if;
    if exists (select 1 from public.deliverables where organization_id=p_org and booking_id=p_booking
        and type in ('video','aerial') and url=p_input->>'url' and ready_at is not null) then
      return 'duplicate';
    end if;
    insert into public.deliverables(id,booking_id,property_id,organization_id,type,source,url,ready_at,metadata)
      values (p_id,p_booking,b.property_id,p_org,'video','manual',p_input->>'url',now(),
        jsonb_build_object('delivery_label',btrim(p_input->>'title'),'delivery_kind',p_input->>'kind',
        'video_source',p_input->>'source','video_download',coalesce((p_input->>'download')::boolean,false),
        'video_website',false));
    return 'ok';
  end if;

  if p_action='reserve' then
    if p_org <> '00000000-0000-0000-0000-000000000001' then raise exception 'Studio only'; end if;
    -- Concurrent preparations cannot reserve the same file or exhaust the account.
    perform pg_advisory_xact_lock(12488162, 1);
    select id into existing from public.booking_video_uploads
      where booking_id=p_booking and organization_id=p_org and property_id=b.property_id
        and owner_id=b.owner_id and fingerprint=p_input->>'fingerprint' and state<>'removing';
    if found then return existing::text; end if;
    if (select count(*) from public.booking_video_uploads where organization_id=p_org
          and state in ('reserved','uploading') and expires_at>now()) >= 6 then
      return 'busy';
    end if;
    insert into public.booking_video_uploads
      (id,organization_id,booking_id,property_id,owner_id,actor_id,title,size_bytes,fingerprint,expires_at)
      values (p_id,p_org,p_booking,b.property_id,b.owner_id,p_actor,btrim(p_input->>'title'),
              (p_input->>'size')::bigint,p_input->>'fingerprint',date_trunc('second',now())+interval '6 hours');
    return p_id::text;
  end if;

  select * into v from public.booking_video_uploads
    where id=p_id and booking_id=p_booking and property_id=b.property_id
      and organization_id=p_org and owner_id=b.owner_id for update;
  if p_action='finish' then
    if v.state='ready' then return 'ready'; end if;
    if v.state is distinct from 'uploading' or v.stream_uid is distinct from p_input->>'uid'
      or coalesce((p_input->>'width')::int,0) not between 1 and 32768
      or coalesce((p_input->>'height')::int,0) not between 1 and 32768
      or coalesce((p_input->>'seconds')::int,0) not between 1 and 1200
      or (p_input->>'url') is distinct from
        'https://pixelblastermedia.com/portal/videos/'||p_booking::text||'/'||p_id::text then
      raise exception 'Upload changed';
    end if;
    insert into public.deliverables(id,booking_id,property_id,organization_id,type,source,external_id,url,ready_at,metadata)
      values (p_id,p_booking,b.property_id,p_org,'video','manual','booking-video:'||p_id::text,
        p_input->>'url',now(),jsonb_build_object('delivery_label',v.title,'delivery_kind','streaming',
          'video_source','stream','video_width',(p_input->>'width')::int,'video_height',(p_input->>'height')::int,
          'video_seconds',(p_input->>'seconds')::int,'video_website',false));
    update public.booking_video_uploads set state='ready',upload_url=null where id=p_id;
    return 'ready';
  end if;
  select * into d from public.deliverables where id=p_id and booking_id=p_booking
    and organization_id=p_org and property_id=b.property_id and source='manual'
    and type in ('video','aerial') and ready_at is not null for update;
  if p_action='remove' then
    if v.id is not null then
      -- Revoke first. Provider cleanup is retriable, including after network failure.
      update public.booking_video_uploads set state='removing',upload_url=null,share_id=null where id=p_id;
    elsif d.id is null then return 'gone';
    end if;
    delete from public.deliverables where id=d.id and booking_id=p_booking and organization_id=p_org;
    return case when v.id is null then 'gone' else 'removing' end;
  end if;
  if d.id is null then raise exception 'Missing video'; end if;
  if p_action='main' then
    update public.deliverables set metadata=metadata-'video_main'
      where booking_id=p_booking and organization_id=p_org and property_id=b.property_id
        and type in ('video','aerial') and source='manual' and metadata ? 'video_main' and id<>p_id;
    update public.deliverables set metadata=coalesce(metadata,'{}'::jsonb)||'{"video_main":true}'::jsonb where id=p_id;
  elsif p_action in ('share','unshare') then
    if v.state is distinct from 'ready' or d.external_id is distinct from 'booking-video:'||p_id::text then
      raise exception 'Missing upload';
    end if;
    if p_action='share' then share:=coalesce(v.share_id,gen_random_uuid()); end if;
    update public.booking_video_uploads set share_id=share where id=p_id;
    update public.deliverables set metadata=case when share is null
        then (metadata-'video_share')||'{"video_website":false}'::jsonb
        else metadata||jsonb_build_object('video_share',share) end where id=p_id;
  elsif p_action in ('website','hide') then
    if p_action='website' and (
      (d.metadata->>'video_source'='stream' and v.share_id is null)
      or d.metadata->>'video_source'='dropbox' or d.metadata->>'delivery_kind'='download'
    ) then raise exception 'No public player'; end if;
    update public.deliverables set metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('video_website',p_action='website') where id=p_id;
  elsif p_action='rename' and length(btrim(p_input->>'title')) between 1 and 100 then
    update public.deliverables set metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('delivery_label',btrim(p_input->>'title')) where id=p_id;
    update public.booking_video_uploads set title=btrim(p_input->>'title') where id=v.id;
  else raise exception 'Unsupported video action';
  end if;
  return 'ok';
end $$;
revoke all on function public.manage_booking_video(uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.manage_booking_video(uuid,uuid,uuid,uuid,text,jsonb) to service_role;
