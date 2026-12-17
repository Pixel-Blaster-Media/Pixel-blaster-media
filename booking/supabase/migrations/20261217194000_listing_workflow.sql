-- Private studio workflow. The caller first verifies session, tenant and booking
-- ownership. No PostgREST access for a browser, including a signed-in realtor.
create table public.listing_delivery_jobs (
  booking_id uuid primary key, organization_id uuid not null, property_id uuid not null, owner_id uuid not null,
  id uuid not null unique, approved_by uuid not null,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  extras text[] not null default '{}' check (cardinality(extras) <= 10),
  due_at timestamptz not null, updated_at timestamptz not null default now(),
  state text not null check (state in ('scheduled','sending','paused','sent','cancelled','check')),
  detail text check (length(detail) <= 350),
  foreign key (booking_id,property_id,owner_id,organization_id) references public.bookings(id,property_id,owner_id,organization_id) on delete cascade,
  foreign key (approved_by,organization_id) references public.profiles(id,organization_id)
);
create index listing_due on public.listing_delivery_jobs(due_at) where state='scheduled';

create table public.listing_photo_feedback (
  booking_id uuid not null, organization_id uuid not null, property_id uuid not null, owner_id uuid not null,
  gallery text not null, photo_id text not null, favourite boolean not null default false,
  note text check (length(btrim(note)) between 1 and 600),
  status text check (status in ('open','completed','declined')),
  updated_at timestamptz not null default now(), revision uuid not null default gen_random_uuid(),
  primary key (booking_id,gallery,photo_id),
  check ((status is null) = (note is null)),
  check ((gallery='iguide' and photo_id ~ '^[a-f0-9]{32}$') or
    (gallery ~ '^[a-f0-9-]{36}$' and photo_id ~ '^[a-f0-9-]{36}(:stage|:declutter)?$')),
  foreign key (booking_id,property_id,owner_id,organization_id) references public.bookings(id,property_id,owner_id,organization_id) on delete cascade
);
create index listing_feedback_open on public.listing_photo_feedback(organization_id,booking_id) where status='open';

create table public.listing_preferences (
  organization_id uuid not null, owner_id uuid not null,
  colour text check (colour ~ '^#[a-fA-F0-9]{6}$'),
  style text check (length(style) between 1 and 60),
  primary key(organization_id,owner_id),
  foreign key (owner_id,organization_id) references public.profiles(id,organization_id) on delete cascade
);

create table public.listing_activity (
  id uuid primary key default gen_random_uuid(), booking_id uuid not null, organization_id uuid not null,
  property_id uuid not null, owner_id uuid not null,
  actor text not null check(actor in ('studio','realtor','system')),
  message text not null check (length(message) between 1 and 200),
  dedupe text check(length(dedupe) <= 100), created_at timestamptz not null default now(),
  unique(booking_id,dedupe),
  foreign key (booking_id,property_id,owner_id,organization_id) references public.bookings(id,property_id,owner_id,organization_id) on delete cascade
);
create index listing_activity_recent on public.listing_activity(organization_id, booking_id, created_at desc);

create table public.listing_delivery_checks (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  checked_at timestamptz not null
);

alter table public.listing_delivery_jobs enable row level security;
alter table public.listing_photo_feedback enable row level security;
alter table public.listing_preferences enable row level security;
alter table public.listing_activity enable row level security;
alter table public.listing_delivery_checks enable row level security;
revoke all on public.listing_delivery_jobs, public.listing_photo_feedback, public.listing_preferences,
 public.listing_activity, public.listing_delivery_checks from public, anon, authenticated, service_role;
grant select,insert on public.listing_delivery_jobs, public.listing_photo_feedback, public.listing_preferences,
 public.listing_activity, public.listing_delivery_checks to service_role;
grant update(id,approved_by,fingerprint,extras,due_at,updated_at,state,detail) on public.listing_delivery_jobs to service_role;
grant update(favourite,note,status,updated_at,revision) on public.listing_photo_feedback to service_role;
grant update on public.listing_preferences,public.listing_delivery_checks to service_role;

-- One live approval per booking. A stale review cannot replace a newer one, or
-- retry a send with an unknown outcome. Every state change leaves a receipt.
create function public.listing_job_transition() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' or new.id<>old.id then
   if new.state not in ('scheduled','sending') or
      (tg_op='UPDATE' and old.state not in ('sent','paused','cancelled')) then
     raise exception 'delivery already in progress' using errcode='23514';
   end if;
   perform 1 from public.bookings where id=new.booking_id and owner_id=new.owner_id
     and property_id=new.property_id and organization_id=new.organization_id and status<>'cancelled'
     and realtor_media_access='download' for share;
   if not found then raise exception 'delivery unavailable' using errcode='42501'; end if;
 elsif not ((old.state='scheduled' and new.state in ('sending','cancelled','paused')) or
            (old.state='sending' and new.state in ('sent','paused','check')) or
            (old.state='check' and new.state in ('sent','cancelled'))) or
       (new.approved_by,new.fingerprint,new.due_at) is distinct from (old.approved_by,old.fingerprint,old.due_at) or
       (new.state='sending' and (new.due_at>now() or new.extras<>old.extras)) then
   raise exception 'invalid delivery transition' using errcode='23514';
 end if;
 new.updated_at:=clock_timestamp();
 if new.state not in ('scheduled','sending') then new.extras:='{}'; end if;
 insert into public.listing_activity(booking_id,organization_id,property_id,owner_id,actor,message)
 values (new.booking_id,new.organization_id,new.property_id,new.owner_id,
   case when new.state in ('scheduled','cancelled') then 'studio' else 'system' end,
   case new.state when 'scheduled' then 'Delivery scheduled for '||to_char(new.due_at at time zone 'America/Toronto','Mon DD, YYYY HH24:MI')||' Toronto'
     when 'sending' then 'Checking approved delivery' when 'paused' then 'Delivery paused for review'
     when 'cancelled' then 'Delivery cancelled' when 'check' then 'Check email outcome before retrying'
     when 'sent' then 'Delivery email sent' end);
 return new;
end $$;
revoke all on function public.listing_job_transition() from public,anon,authenticated;
create trigger listing_job_transition before insert or update on public.listing_delivery_jobs
 for each row execute function public.listing_job_transition();

-- Bounded round-robin for studio alerts. Never authorize a send from this list.
create function public.listing_watch_batch() returns table(booking_id uuid,organization_id uuid,admin_id uuid)
language sql security invoker set search_path='' as $$
 with candidates as (
   select b.id,b.organization_id,staff.profile_id from public.bookings b
   cross join lateral (
     select m.profile_id from public.organization_members m join public.profiles p
       on p.id=m.profile_id and p.organization_id=m.organization_id
     where m.organization_id=b.organization_id and m.role in ('admin','owner') and p.archived_at is null
     order by m.profile_id limit 1
   ) staff
   left join public.listing_delivery_checks c on c.booking_id=b.id
   where b.owner_id is not null and b.status in ('shot','editing','confirmed')
     and (b.status<>'confirmed' or b.scheduled_at between now()-interval '21 days' and now())
     and (c.checked_at is null or c.checked_at<now()-interval '5 minutes')
     and not exists(select 1 from public.listing_delivery_jobs j where j.booking_id=b.id and j.state in ('sent','sending','scheduled','check'))
     and not exists(select 1 from public.booking_notifications n where n.booking_id=b.id and n.kind='delivery_ready')
   order by c.checked_at nulls first,b.created_at desc,b.id limit 8
 ), checked as (
   insert into public.listing_delivery_checks as old(booking_id,checked_at)
   select id,now() from candidates on conflict (booking_id) do update set checked_at=now()
     where old.checked_at<now()-interval '5 minutes' returning booking_id
 )
 select c.id,c.organization_id,c.profile_id from candidates c join checked k on k.booking_id=c.id
$$;
revoke all on function public.listing_watch_batch() from public,anon,authenticated;
grant execute on function public.listing_watch_batch() to service_role;
notify pgrst, 'reload schema';
