-- A scheduled release uses the same proof-only access enforced by every
-- gallery, download, ZIP and marketing endpoint. Only the due worker unlocks it.
alter table public.listing_delivery_jobs
 add column release_downloads boolean not null default false,
 add column photos_confirmed boolean not null default false,
 add column booking_version bigint check (booking_version>0);
grant update(release_downloads,photos_confirmed,booking_version) on public.listing_delivery_jobs to service_role;

create or replace function public.listing_job_transition() returns trigger
language plpgsql security invoker set search_path='' as $$
declare access_mode text;
begin
 if tg_op='INSERT' or new.id<>old.id then
   if new.state not in ('scheduled','sending') or
      (tg_op='UPDATE' and old.state not in ('sent','paused','cancelled')) then
     raise exception 'delivery already in progress' using errcode='23514';
   end if;
   select b.realtor_media_access into access_mode from public.bookings b
     where b.id=new.booking_id and b.owner_id=new.owner_id
     and b.property_id=new.property_id and b.organization_id=new.organization_id
     and b.status<>'cancelled' and not b.suppress_realtor_notifications
     and b.lifecycle_version=new.booking_version for update;
   if not found or (not new.release_downloads and access_mode<>'download')
      or (new.release_downloads and (new.state<>'scheduled' or new.due_at<=now())) then
     raise exception 'delivery unavailable' using errcode='42501';
   end if;
   if new.release_downloads and access_mode='download' then
     update public.bookings set realtor_media_access='view'
      where id=new.booking_id and organization_id=new.organization_id
      returning lifecycle_version into new.booking_version;
   end if;
 elsif not ((old.state='scheduled' and new.state in ('sending','cancelled','paused')) or
            (old.state='sending' and new.state in ('sent','paused','check')) or
            (old.state='check' and new.state in ('sent','cancelled'))) or
       (new.approved_by,new.fingerprint,new.due_at,new.release_downloads,new.photos_confirmed,new.booking_version)
         is distinct from
       (old.approved_by,old.fingerprint,old.due_at,old.release_downloads,old.photos_confirmed,old.booking_version) or
       (new.state='sending' and (new.due_at>now() or new.extras<>old.extras)) then
   raise exception 'invalid delivery transition' using errcode='23514';
 end if;
 new.updated_at:=clock_timestamp();
 if new.state not in ('scheduled','sending') then new.extras:='{}'; end if;
 insert into public.listing_activity(booking_id,organization_id,property_id,owner_id,actor,message)
 values (new.booking_id,new.organization_id,new.property_id,new.owner_id,
   case when new.state in ('scheduled','cancelled') then 'studio' else 'system' end,
   case new.state when 'scheduled' then
      (case when new.release_downloads then 'Downloads and email scheduled for ' else 'Email scheduled for ' end)
      ||to_char(new.due_at at time zone 'America/Toronto','Mon DD, YYYY HH24:MI')||' Toronto'
     when 'sending' then 'Checking approved delivery' when 'paused' then 'Delivery paused for review'
     when 'cancelled' then 'Delivery cancelled' when 'check' then 'Check email outcome before retrying'
     when 'sent' then 'Delivery email sent' end);
 return new;
end $$;
revoke all on function public.listing_job_transition() from public,anon,authenticated;

-- A stale access form cannot undo a hold. The definer only checks the private
-- job for this row and exposes no table, recipients or credentials to clients.
create function public.guard_held_listing_access() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if old.realtor_media_access='view' and new.realtor_media_access='download' and exists (
   select 1 from public.listing_delivery_jobs j
    where j.booking_id=old.id and j.organization_id=old.organization_id and j.release_downloads
      and (j.state='scheduled' or (j.state='sending' and current_setting('role',true) is distinct from 'service_role'))
 ) then
   raise exception 'cancel the scheduled release before changing access' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function public.guard_held_listing_access() from public,anon,authenticated;
create trigger guard_held_listing_access before update of realtor_media_access on public.bookings
 for each row execute function public.guard_held_listing_access();

create function public.release_listing_downloads(p_job uuid,p_org uuid,p_version bigint,p_fingerprint text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare j public.listing_delivery_jobs%rowtype;
begin
 select * into j from public.listing_delivery_jobs
  where id=p_job and organization_id=p_org and fingerprint=p_fingerprint
    and release_downloads and state='sending' and due_at<=now()
    and p_version between booking_version and booking_version+1 for update;
 if not found then return false; end if;
 perform 1 from public.organization_members m join public.profiles a
    on a.organization_id=m.organization_id and a.id=m.profile_id
    where m.organization_id=p_org and m.profile_id=j.approved_by
      and m.role in ('admin','owner') and a.archived_at is null for share;
 if not found then return false; end if;
 update public.bookings set realtor_media_access='download'
   where id=j.booking_id and owner_id=j.owner_id and property_id=j.property_id and organization_id=p_org
     and status<>'cancelled' and not suppress_realtor_notifications
     and lifecycle_version=p_version and realtor_media_access='view';
 if not found then return false; end if;
 insert into public.listing_activity(booking_id,organization_id,property_id,owner_id,actor,message)
 values (j.booking_id,p_org,j.property_id,j.owner_id,'system','Scheduled downloads opened');
 return true;
end $$;
revoke all on function public.release_listing_downloads(uuid,uuid,bigint,text) from public,anon,authenticated;
grant execute on function public.release_listing_downloads(uuid,uuid,bigint,text) to service_role;
notify pgrst,'reload schema';
