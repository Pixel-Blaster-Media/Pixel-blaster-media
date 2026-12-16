-- A choice refers to an owned verified contact, never a submitted address.
-- Removing a contact resets just its channels to the primary inbox.
create table public.realtor_email_preferences (
  organization_id uuid not null,
  profile_id uuid not null,
  channel text not null check (channel in ('booking','delivery','billing','delivery_cc')),
  method_id uuid not null,
  primary key(organization_id,profile_id,channel,method_id),
  foreign key(organization_id,profile_id,method_id)
    references public.realtor_login_methods(organization_id,profile_id,id) on delete cascade
);
create unique index realtor_email_primary_route on public.realtor_email_preferences(organization_id,profile_id,channel)
 where channel<>'delivery_cc';
create index realtor_email_contact on public.realtor_email_preferences(organization_id,profile_id,method_id);
alter table public.realtor_email_preferences enable row level security;
revoke all on public.realtor_email_preferences from public,anon,authenticated;
grant select,insert,delete on public.realtor_email_preferences to service_role;

create function public.save_realtor_preferences(p_org uuid,p_owner uuid,p_choices jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.profiles where organization_id=p_org and id=p_owner
    and role='realtor' and archived_at is null for update;
  if not found or jsonb_typeof(p_choices) is distinct from 'array' or jsonb_array_length(p_choices)>11 then
    return false;
  end if;
  if exists(
    select 1 from jsonb_to_recordset(p_choices) c(channel text,method_id uuid)
    left join public.realtor_login_methods m on m.organization_id=p_org and m.profile_id=p_owner
      and m.id=c.method_id and m.kind='email'
    where m.id is null or c.channel is null or c.channel not in ('booking','billing','delivery','delivery_cc')
  ) then return false; end if;
  delete from public.realtor_email_preferences where organization_id=p_org and profile_id=p_owner;
  insert into public.realtor_email_preferences(organization_id,profile_id,channel,method_id)
    select p_org,p_owner,c.channel,c.method_id from jsonb_to_recordset(p_choices) c(channel text,method_id uuid);
  return true;
end $$;

create function public.booking_email_routes(p_org uuid,p_booking uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select case when count(*)>0 then jsonb_build_object(
    'booking',coalesce(max(m.identifier) filter(where c.channel='booking'),max(p.email)),
    'delivery',coalesce(max(m.identifier) filter(where c.channel='delivery'),max(p.email)),
    'billing',coalesce(max(m.identifier) filter(where c.channel='billing'),max(p.email)),
    'copies',coalesce(jsonb_agg(m.identifier order by m.identifier) filter(where c.channel='delivery_cc'),'[]'::jsonb)
  ) end
  from public.bookings b
  join public.profiles p on p.organization_id=b.organization_id and p.id=b.owner_id
    and p.role='realtor' and p.archived_at is null
  join public.realtor_email_preferences c on c.organization_id=p.organization_id and c.profile_id=p.id
  join public.realtor_login_methods m on m.organization_id=c.organization_id and m.profile_id=c.profile_id
    and m.id=c.method_id and m.kind='email'
  where b.organization_id=p_org and b.id=p_booking
$$;

-- Capture the selected address at enqueue, not during provider retries. Keep
-- the original primary address for calendar, account and customer matching.
alter table public.booking_reminder_jobs add column preferred_recipient text;
create function public.snapshot_realtor_recipients()
returns trigger language plpgsql security invoker set search_path='' as $$
declare routes jsonb;
begin
  routes:=public.booking_email_routes(new.organization_id,new.booking_id);
  if routes is null then return new; end if;
  if tg_table_name='integration_jobs' then
    new.payload:=jsonb_set(new.payload,'{realtor,booking_email}',routes->'booking');
    new.payload:=jsonb_set(new.payload,'{realtor,delivery_cc_emails}','[]'::jsonb);
  elsif tg_table_name='booking_lifecycle_notices' then
    new.payload:=jsonb_set(new.payload,'{to}',routes->'booking');
  elsif tg_table_name='booking_reminder_jobs' then
    new.preferred_recipient:=routes->>'booking';
  end if;
  return new;
end $$;
create trigger capture_customer_inbox before insert on public.integration_jobs
  for each row when (new.job_type='email.booking.confirmation') execute function public.snapshot_realtor_recipients();
create trigger capture_change_inbox before insert on public.booking_lifecycle_notices
  for each row when (new.recipient='realtor') execute function public.snapshot_realtor_recipients();
create trigger capture_reminder_inbox before insert on public.booking_reminder_jobs
  for each row execute function public.snapshot_realtor_recipients();

revoke all on function public.save_realtor_preferences(uuid,uuid,jsonb),
  public.booking_email_routes(uuid,uuid), public.snapshot_realtor_recipients() from public,anon,authenticated;
grant execute on function public.save_realtor_preferences(uuid,uuid,jsonb),
  public.booking_email_routes(uuid,uuid), public.snapshot_realtor_recipients() to service_role;
