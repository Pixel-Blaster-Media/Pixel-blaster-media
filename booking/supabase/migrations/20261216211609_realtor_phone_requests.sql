-- A request is never a credential. Only the review transaction can copy its
-- phone into the verified methods used by checkout and the realtor portal.
create table public.realtor_phone_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  profile_id uuid not null,
  phone text check (phone ~ '^[2-9][0-9]{2}[2-9][0-9]{6}$'),
  status text not null default 'pending' check (status in ('pending','declined','approved','cancelled')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  constraint phone_request_owner foreign key (organization_id,profile_id)
    references public.profiles(organization_id,id) on delete cascade,
  check ((status in ('pending','declined')) = (phone is not null)),
  check (status not in ('approved','declined') or reviewed_at is not null)
);
create unique index realtor_phone_request_open on public.realtor_phone_requests(organization_id,profile_id,phone)
  where status='pending';
create index realtor_phone_request_owner on public.realtor_phone_requests(organization_id,profile_id,created_at);
create index realtor_phone_request_inbox on public.realtor_phone_requests(organization_id,created_at) where status='pending';
create index realtor_phone_request_reviewer on public.realtor_phone_requests(reviewed_by);
alter table public.realtor_phone_requests enable row level security;
revoke all on public.realtor_phone_requests from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.realtor_phone_requests to service_role;

create function public.request_realtor_phone(p_org uuid,p_owner uuid,p_phone text)
returns text language plpgsql security invoker set search_path='' as $$
begin
  if p_phone is null or p_phone !~ '^[2-9][0-9]{2}[2-9][0-9]{6}$' then return 'invalid'; end if;
  perform 1 from public.profiles where organization_id=p_org and id=p_owner
    and role='realtor' and archived_at is null for update;
  if not found then return 'invalid'; end if;
  -- A pending request cannot reserve a phone or reveal another account's contacts.
  if exists(select 1 from public.realtor_phone_requests where organization_id=p_org
    and profile_id=p_owner and phone=p_phone and status='pending') then return 'pending'; end if;
  if exists(select 1 from public.profiles where id=p_owner
      and regexp_replace(phone,'[^0-9]','','g') in (p_phone,'1'||p_phone))
    or exists(select 1 from public.realtor_login_methods where profile_id=p_owner and kind='phone' and identifier=p_phone)
  then return 'existing'; end if;
  if (select count(*) from public.realtor_phone_requests where organization_id=p_org
    and profile_id=p_owner and created_at>now()-interval '1 hour')>=5 then return 'limited'; end if;
  if (select count(*) from public.realtor_login_methods where organization_id=p_org and profile_id=p_owner)
    + (select count(*) from public.realtor_phone_requests where organization_id=p_org
       and profile_id=p_owner and status='pending')>=8 then return 'full'; end if;

  -- Retrying a declined request creates a new ID, so an old review cannot act on it.
  update public.realtor_phone_requests set status='cancelled',phone=null
    where organization_id=p_org and profile_id=p_owner and phone=p_phone and status='declined';
  insert into public.realtor_phone_requests(organization_id,profile_id,phone)
    values(p_org,p_owner,p_phone);
  return 'requested';
end $$;

create function public.review_realtor_phone(p_org uuid,p_reviewer uuid,p_request uuid,p_approve boolean)
returns text language plpgsql security invoker set search_path='' as $$
declare
  req public.realtor_phone_requests%rowtype;
begin
  if p_approve is null then return 'invalid'; end if;
  perform 1 from public.organization_members m join public.profiles a
    on a.id=m.profile_id and a.organization_id=m.organization_id
    where m.organization_id=p_org and m.profile_id=p_reviewer and m.role in ('owner','admin')
      and a.archived_at is null for share of m,a;
  if not found then return 'invalid'; end if;

  -- Lock the active owner and the exact, immutable request. A cancellation or
  -- a second reviewer must never activate a stale number.
  perform 1 from public.profiles p join public.realtor_phone_requests r
    on p.organization_id=r.organization_id and p.id=r.profile_id
    where r.id=p_request and r.organization_id=p_org and r.status='pending'
      and p.id<>p_reviewer and p.role='realtor' and p.archived_at is null for update of p;
  if not found then return 'invalid'; end if;
  select * into req from public.realtor_phone_requests
    where id=p_request and organization_id=p_org and status='pending' for update;
  if not found then return 'invalid'; end if;
  if p_approve then
    perform pg_advisory_xact_lock(hashtextextended(req.phone,812));
    if exists(select 1 from public.profiles p where p.organization_id=p_org
          and regexp_replace(p.phone,'[^0-9]','','g') in (req.phone,'1'||req.phone))
      or (select count(*) from public.realtor_login_methods
          where organization_id=p_org and profile_id=req.profile_id)>=8
    then return 'unavailable'; end if;
    insert into public.realtor_login_methods(id,organization_id,profile_id,kind,identifier,can_login)
      values(req.id,p_org,req.profile_id,'phone',req.phone,true) on conflict do nothing;
    if not found then return 'unavailable'; end if;
  end if;
  update public.realtor_phone_requests
    set status=case when p_approve then 'approved' else 'declined' end,
        phone=case when p_approve then null else req.phone end, reviewed_by=p_reviewer, reviewed_at=now()
    where id=req.id;
  return case when p_approve then 'approved' else 'declined' end;
end $$;

revoke all on function public.request_realtor_phone(uuid,uuid,text),
  public.review_realtor_phone(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.request_realtor_phone(uuid,uuid,text),
  public.review_realtor_phone(uuid,uuid,uuid,boolean) to service_role;
