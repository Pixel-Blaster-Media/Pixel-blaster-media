-- Only verified, explicitly enrolled identifiers belong here. Legacy contact
-- numbers and delivery CCs never become login credentials by migration.
create table public.realtor_login_methods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  profile_id uuid not null,
  kind text not null check (kind in ('email','phone')),
  can_login boolean not null check (kind='email' or can_login),
  identifier text not null check (length(identifier) between 3 and 254 and identifier=lower(trim(identifier))),
  verified_at timestamptz not null default now(),
  unique (profile_id,kind,identifier),
  unique (organization_id,profile_id,id),
  foreign key (organization_id,profile_id) references public.profiles(organization_id,id) on delete cascade
);

create unique index realtor_unique_login on public.realtor_login_methods(kind,identifier) where can_login;

-- Only the latest challenge for an owner can succeed. Retain a short send
-- history without keeping expired codes or contact details indefinitely.
create table public.realtor_method_challenges (
  id uuid primary key,
  organization_id uuid not null,
  profile_id uuid not null,
  kind text not null check (kind in ('email','phone')),
  can_login boolean not null check (kind='email' or can_login),
  identifier text not null,
  proof text not null check (proof ~ '^[0-9a-f]{64}$'),
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  consumed boolean not null default false,
  foreign key (organization_id,profile_id) references public.profiles(organization_id,id) on delete cascade
);
create index realtor_challenges_owner on public.realtor_method_challenges(organization_id,profile_id,created_at);
create index realtor_challenges_destination on public.realtor_method_challenges(identifier,created_at);
create index realtor_challenges_expiry on public.realtor_method_challenges(created_at);

alter table public.realtor_login_methods enable row level security;
alter table public.realtor_method_challenges enable row level security;
revoke all on public.realtor_login_methods, public.realtor_method_challenges from public, anon, authenticated;
grant select, insert, delete on public.realtor_login_methods to service_role;
grant select, insert, update, delete on public.realtor_method_challenges to service_role;

-- Return no account for a shared number, including a later primary-number
-- change that collides with an existing alias. Never change Auth passwords.
create function public.resolve_realtor_login(p_org uuid, p_kind text, p_identifier text)
returns table(id uuid, email text)
language sql stable security invoker set search_path = '' as $$
  with matches as (
    select p.id, p.email
    from public.profiles p
    where p.organization_id=p_org and p.role='realtor' and p.archived_at is null
      and ((p_kind='email' and lower(trim(p.email))=p_identifier)
        or (p_kind='phone' and p_identifier ~ '^[0-9]{10}$' and
          regexp_replace(p.phone,'[^0-9]','','g') in (p_identifier,'1'||p_identifier)))
    union
    select p.id,p.email
    from public.realtor_login_methods m join public.profiles p
      on p.id=m.profile_id and p.organization_id=m.organization_id
    where m.organization_id=p_org and p.role='realtor' and p.archived_at is null
      and m.can_login and m.kind=p_kind and m.identifier=p_identifier
      and (p_kind <> 'email' or not exists (
        select 1 from public.profiles owner where lower(trim(owner.email))=p_identifier and owner.id<>m.profile_id
      ))
  )
  select * from matches where (select count(*) from matches)=1
$$;

create function public.begin_realtor_method(p_org uuid,p_owner uuid,p_id uuid,p_kind text,p_identifier text,p_login boolean,p_proof text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if (p_kind='phone' and not p_login) or p_kind not in ('email','phone') or p_identifier is null or length(p_identifier)>254
    or p_identifier<>lower(trim(p_identifier))
    or (p_kind='phone' and p_identifier !~ '^[0-9]{10}$')
    or (p_kind='email' and p_identifier !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') then
    return false;
  end if;
  perform 1 from public.profiles where id=p_owner and organization_id=p_org
    and role='realtor' and archived_at is null for update;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_identifier, 812));
  delete from public.realtor_method_challenges where created_at < now()-interval '1 day';
  if exists (select 1 from public.realtor_method_challenges where
    (profile_id=p_owner or identifier=p_identifier) and created_at>now()-interval '60 seconds')
    or (select count(*) from public.realtor_method_challenges where
      (profile_id=p_owner or identifier=p_identifier) and created_at>now()-interval '1 hour')>=5
    or (select count(*) from public.realtor_login_methods where organization_id=p_org and profile_id=p_owner)>=8
  then return false; end if;
  update public.realtor_method_challenges set consumed=true where profile_id=p_owner and not consumed;
  insert into public.realtor_method_challenges(id,organization_id,profile_id,kind,identifier,can_login,proof)
    values(p_id,p_org,p_owner,p_kind,p_identifier,p_login,p_proof);
  return true;
end $$;

create function public.finish_realtor_method(p_org uuid,p_owner uuid,p_id uuid,p_proof text)
returns text language plpgsql security invoker set search_path='' as $$
declare c public.realtor_method_challenges%rowtype;
begin
  perform 1 from public.profiles where id=p_owner and organization_id=p_org and role='realtor'
    and archived_at is null for update;
  if not found then return 'invalid'; end if;
  select * into c from public.realtor_method_challenges
    where id=p_id and organization_id=p_org and profile_id=p_owner and not consumed
    and attempts<5 and created_at>now()-interval '10 minutes' for update;
  if not found then return 'invalid'; end if;
  if c.proof is distinct from p_proof then
    update public.realtor_method_challenges set attempts=attempts+1 where id=p_id;
    return 'invalid';
  end if;
  update public.realtor_method_challenges set consumed=true where id=p_id;
  if c.can_login and exists(select 1 from public.profiles p where
    (c.kind='email' and lower(trim(p.email))=c.identifier)
    or (c.kind='phone' and p.organization_id=p_org and
        regexp_replace(p.phone,'[^0-9]','','g') in (c.identifier,'1'||c.identifier)))
  then return 'unavailable'; end if;
  insert into public.realtor_login_methods(organization_id,profile_id,kind,identifier,can_login)
    values (p_org,p_owner,c.kind,c.identifier,c.can_login) on conflict do nothing;
  if not found then return 'unavailable'; end if;
  return 'verified';
end $$;

revoke all on function public.resolve_realtor_login(uuid,text,text),
  public.begin_realtor_method(uuid,uuid,uuid,text,text,boolean,text),
  public.finish_realtor_method(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.resolve_realtor_login(uuid,text,text),
  public.begin_realtor_method(uuid,uuid,uuid,text,text,boolean,text),
  public.finish_realtor_method(uuid,uuid,uuid,text) to service_role;
