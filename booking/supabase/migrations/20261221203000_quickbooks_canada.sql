-- Canadian QuickBooks setup is read-only until an administrator confirms the
-- company, service and tax mappings. Never replay work from before opt-in.
alter table public.quickbooks_connection
  add column company_name text,
  add column invoice_mode text not null default 'paused'
    check (invoice_mode in ('paused','manual','automatic')),
  add column auto_enabled_at timestamptz,
  add column taxable_code text,
  add column untaxed_code text,
  add column tax_percent numeric(7,4),
  add column settings_version uuid not null default gen_random_uuid(),
  add column token_version uuid not null default gen_random_uuid(),
  add column refresh_until timestamptz,
  add constraint quickbooks_mapping_ready check (
    invoice_mode='paused' or (
      company_name is not null and btrim(company_name)<>''
      and default_item_id is not null and default_item_id ~ '^[0-9]{1,64}$'
      and taxable_code is not null and taxable_code ~ '^[0-9]{1,64}$'
      and tax_percent is not null and tax_percent > 0 and tax_percent <= 100
      and (untaxed_code is null or (untaxed_code ~ '^[0-9]{1,64}$' and untaxed_code<>taxable_code))
    )
  );
revoke all on public.quickbooks_connection from public, anon, authenticated;

-- A realm is one set of books. A reconnect must not repoint a studio's invoices
-- at an unrelated company, even when the numeric invoice IDs happen to match.
create unique index quickbooks_connection_company on public.quickbooks_connection(environment,realm_id);
create function public.guard_quickbooks_mapping() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.realm_id !~ '^[0-9]{1,64}$' then raise exception 'Invalid company'; end if;
  if tg_op='UPDATE' and (new.realm_id,new.environment,new.organization_id) is distinct from
     (old.realm_id,old.environment,old.organization_id) then
    raise exception 'Disconnect before changing accounting company';
  end if;
  if tg_op='INSERT' and exists (
    select 1 from public.quickbooks_invoice_intents i
    where i.realm_id is not null and i.environment is not null
      and ((i.organization_id=new.organization_id and (i.realm_id,i.environment)<>(new.realm_id,new.environment))
        or (i.organization_id<>new.organization_id and (i.realm_id,i.environment)=(new.realm_id,new.environment)))
  ) then raise exception 'Accounting history belongs to another company'; end if;
  new.settings_version:=gen_random_uuid();
  if new.invoice_mode<>'automatic' then new.auto_enabled_at:=null;
  elsif tg_op='INSERT' or old.invoice_mode<>'automatic' then new.auto_enabled_at:=clock_timestamp();
  else new.auto_enabled_at:=old.auto_enabled_at;
  end if;
  return new;
end $$;
revoke all on function public.guard_quickbooks_mapping() from public,anon,authenticated;
create trigger guard_quickbooks_mapping before insert or update of
  organization_id,realm_id,environment,company_name,default_item_id,taxable_code,untaxed_code,tax_percent,invoice_mode,auto_enabled_at
on public.quickbooks_connection for each row execute function public.guard_quickbooks_mapping();

-- Snapshot taxability alongside the immutable price. Never silently guess the
-- historical flag for older lines. Manual review can use the current catalogue.
alter table public.booking_line_items add column invoice_taxable boolean;
create function public.snapshot_quickbooks_taxability() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' or new.catalog_item_id is distinct from old.catalog_item_id
      or new.booking_id is distinct from old.booking_id then
    select c.taxable into new.invoice_taxable from public.catalog_items c
    join public.bookings b on b.organization_id=c.organization_id
    where b.id=new.booking_id and c.id=new.catalog_item_id;
  else new.invoice_taxable:=old.invoice_taxable;
  end if;
  return new;
end $$;
revoke all on function public.snapshot_quickbooks_taxability() from public,anon,authenticated,service_role;
create trigger snapshot_quickbooks_taxability before insert or update on public.booking_line_items
for each row execute function public.snapshot_quickbooks_taxability();

-- Lock the current mapping at both acquisition and staging, before either POST.
-- Receipt completion and investigation of old attempts must stay possible.
create function public.guard_quickbooks_creation() returns trigger
language plpgsql set search_path='' as $$
declare c public.quickbooks_connection%rowtype;
begin
  if new.state<>'processing' or (new.snapshot is not distinct from old.snapshot
       and new.invoice_body is not distinct from old.invoice_body) then return new; end if;
  select * into c from public.quickbooks_connection where organization_id=new.organization_id
    and environment=new.environment and realm_id=new.realm_id for share;
  if not found or c.invoice_mode='paused'
    or (new.snapshot->>'settingsVersion') is distinct from c.settings_version::text
    or (new.snapshot->>'defaultItemId') is distinct from c.default_item_id
    or (new.snapshot->>'taxPercent')::numeric is distinct from c.tax_percent
    or (new.snapshot->>'trigger') is null or (new.snapshot->>'trigger') not in ('manual','delivery','booking')
    or ((new.snapshot->>'trigger')<>'manual' and (c.invoice_mode<>'automatic' or not exists (
      select 1 from public.bookings b join public.organizations o on o.id=b.organization_id
      where b.id=new.booking_id and b.organization_id=new.organization_id and b.created_at>=c.auto_enabled_at
      and c.tax_percent=13 and upper(btrim(new.snapshot#>>'{property,province}')) in ('ON','ONTARIO')
      and (new.snapshot->>'hasBookedPrices')::boolean
      and o.invoice_timing=case new.snapshot->>'trigger' when 'booking' then 'at_booking' else 'on_delivery' end
    ))) then raise exception 'QuickBooks setup changed or invoice is not approved'; end if;
  -- Re-check the saved booking after the provider lookups and at staging.
  -- A cancellation, edit or recipient change must invalidate the approval.
  if not exists (
    select 1 from public.bookings b
    join public.profiles p on p.id=b.owner_id and p.organization_id=b.organization_id
    join public.properties a on a.id=b.property_id and a.organization_id=b.organization_id and a.owner_id=b.owner_id
    where b.id=new.booking_id and b.organization_id=new.organization_id
      and b.status in ('confirmed','shot','editing','delivered') and b.quickbooks_invoice_id is null
      and p.archived_at is null and p.role='realtor' and b.owner_id::text=new.snapshot->>'ownerId'
      and p.email=new.snapshot#>>'{realtor,email}'
      and a.street_address=new.snapshot#>>'{property,street_address}'
      and a.city is not distinct from new.snapshot#>>'{property,city}'
      and a.postal_code is not distinct from new.snapshot#>>'{property,postal_code}'
      and a.province is not distinct from new.snapshot#>>'{property,province}'
      and b.unit_number is not distinct from new.snapshot#>>'{property,unit_number}'
      and new.snapshot->>'billTo'=case when new.snapshot->>'usesPreferences'='true'
        then coalesce(public.booking_email_routes(b.organization_id,b.id)->>'billing',p.email) else p.email end
  ) then raise exception 'Booking or billing contact changed'; end if;
  if (new.snapshot->>'hasBookedPrices')::boolean is distinct from
      exists (select 1 from public.booking_line_items l where l.booking_id=new.booking_id)
     or (new.snapshot->>'hasBookedPrices'='true' and new.snapshot->'lineItems' is distinct from (
       select jsonb_agg(jsonb_build_object('description',l.item_name,
         'amountCents',l.unit_price_cents::bigint*l.quantity,
         'taxable',coalesce(l.invoice_taxable,case when new.snapshot->>'trigger'='manual' then cat.taxable end)
       ) order by l.id) from public.booking_line_items l
       left join public.catalog_items cat on cat.id=l.catalog_item_id and cat.organization_id=new.organization_id
       where l.booking_id=new.booking_id
     )) then raise exception 'Booked prices changed'; end if;
  if new.invoice_body is not null and (
    new.invoice_body#>>'{BillEmail,Address}' is distinct from new.snapshot->>'billTo'
    or (new.snapshot->>'customerId' is not null and
        new.invoice_body#>>'{CustomerRef,value}' is distinct from new.snapshot->>'customerId')
    or new.invoice_body->>'GlobalTaxCalculation' is distinct from 'TaxExcluded'
    or new.invoice_body#>>'{CurrencyRef,value}' is distinct from 'CAD'
    or jsonb_array_length(new.invoice_body->'Line')<>jsonb_array_length(new.snapshot->'lineItems')
    or exists (
      select 1 from jsonb_array_elements(new.invoice_body->'Line') with ordinality as lines(l,n)
      where l#>>'{SalesItemLineDetail,ItemRef,value}' is distinct from c.default_item_id
        or l#>>'{SalesItemLineDetail,TaxCodeRef,value}' is null
        or l#>>'{SalesItemLineDetail,TaxCodeRef,value}' is distinct from
        case new.snapshot->'lineItems'->(n::int-1)->>'taxable'
          when 'true' then c.taxable_code when 'false' then c.untaxed_code end
        or ((l->>'Amount')::numeric*100) is distinct from
          (new.snapshot->'lineItems'->(n::int-1)->>'amountCents')::numeric
    )
  ) then raise exception 'Invoice lines changed'; end if;
  return new;
end $$;
revoke all on function public.guard_quickbooks_creation() from public,anon,authenticated;
create trigger guard_quickbooks_creation before update of state,invoice_body on public.quickbooks_invoice_intents
for each row execute function public.guard_quickbooks_creation();

-- Poll only confirmed invoices. Regular checks update this private table, not
-- the booking's lifecycle version, unless something client-visible changes.
alter table public.quickbooks_invoice_intents
  add column balance_cents integer check (balance_cents>=0),
  add column checked_at timestamptz,
  add column check_after timestamptz not null default now(),
  add column check_failed boolean not null default false,
  add column check_version uuid not null default gen_random_uuid(),
  add column provider_version bigint;
create index quickbooks_next_check on public.quickbooks_invoice_intents(check_after,id) where state='confirmed';

-- The original create/adopt transaction now records the balance with its receipt.
create or replace function public.finish_quickbooks_invoice(p_organization_id uuid,p_intent_id uuid,p_lease_token uuid,p_state text,p_invoice_id text default null,p_number text default null,p_total integer default null,p_balance integer default null)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare i public.quickbooks_invoice_intents%rowtype; b public.bookings%rowtype; u text;
begin
 select * into i from public.quickbooks_invoice_intents where id=p_intent_id and organization_id=p_organization_id;
 if not found then return false; end if;
 select * into b from public.bookings where id=i.booking_id and organization_id=p_organization_id for update;
 select * into i from public.quickbooks_invoice_intents where id=p_intent_id and organization_id=p_organization_id for update;
 if i.state <> 'processing' or p_lease_token is null or i.lease_token is distinct from p_lease_token or i.lease_expires_at <= clock_timestamp() then return false; end if;
 if p_state is null or p_state not in ('confirmed','rejected','unknown') then raise exception 'invalid invoice outcome'; end if;
 if p_state='confirmed' then
  if i.invoice_body is null then raise exception 'invoice request evidence missing'; end if;
  if exists(select 1 from public.bookings other join public.quickbooks_connection conn on conn.organization_id=other.organization_id where other.id<>b.id and other.quickbooks_invoice_id=p_invoice_id and conn.realm_id=i.realm_id and conn.environment=i.environment) then raise exception 'invoice already linked'; end if;
  if p_invoice_id is null or p_invoice_id !~ '^[0-9]{1,64}$' or p_total is null or p_balance is null or p_total<0 or p_balance<0 or p_balance>p_total or length(p_number)>128 then raise exception 'invalid invoice receipt'; end if;
  if b.quickbooks_invoice_id is not null and b.quickbooks_invoice_id<>p_invoice_id then raise exception 'invoice already linked'; end if;
  -- Staff links resolve the encrypted company ID on access, never in a
  -- booking column. A sandbox receipt must not generate a client email link.
  u := '/api/admin/quickbooks/invoice/' || b.id::text || case when i.environment='sandbox' then '?sandbox=1' else '' end;
  update public.bookings set quickbooks_invoice_id=p_invoice_id,quickbooks_invoice_number=p_number,quickbooks_invoice_url=u,quickbooks_invoice_total_cents=p_total,quickbooks_invoice_status=case when p_balance=p_total then 'open' when p_balance>0 then 'partial' else 'paid' end,quickbooks_invoice_synced_at=now() where id=b.id and organization_id=p_organization_id;
 else
  update public.bookings set quickbooks_invoice_status='reconciliation_required' where id=b.id and organization_id=p_organization_id;
 end if;
 update public.quickbooks_invoice_intents set state=p_state,balance_cents=p_balance,checked_at=case when p_state='confirmed' then now() end,invoice_id=case when p_state='confirmed' then p_invoice_id else null end,error_code=case when p_state='confirmed' then null else p_state end,lease_token=null,lease_expires_at=null,updated_at=now() where id=i.id;
 return true;
end $$;
revoke all on function public.finish_quickbooks_invoice(uuid,uuid,uuid,text,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.finish_quickbooks_invoice(uuid,uuid,uuid,text,text,text,integer,integer) to service_role;

-- Manual checks specify both IDs. Cron uses the same path with a bounded batch.
-- Rotation of the check version rejects a slow worker after a newer check.
create function public.claim_quickbooks_checks(p_environment text, p_org uuid default null, p_booking uuid default null)
returns table (org uuid, booking uuid, realm text, invoice text, customer text, version uuid)
language sql security definer set search_path='' as $$
  with due as (
    select i.id from public.quickbooks_invoice_intents i
    join public.quickbooks_connection c on c.organization_id=i.organization_id
      and c.environment=i.environment and c.realm_id=i.realm_id
    join public.bookings b on b.id=i.booking_id and b.organization_id=i.organization_id
      and b.quickbooks_invoice_id=i.invoice_id
    where i.state='confirmed' and i.environment=p_environment
      and ((p_booking is null and (p_org is null or i.organization_id=p_org) and i.check_after<=now()) or
           (i.organization_id=p_org and i.booking_id=p_booking))
    order by i.check_after,i.id limit 8 for update of i skip locked
  )
  update public.quickbooks_invoice_intents i set check_after=now()+interval '5 minutes', check_version=gen_random_uuid()
    from due where due.id=i.id
    returning i.organization_id,i.booking_id,i.realm_id,i.invoice_id,i.invoice_body#>>'{CustomerRef,value}',i.check_version;
$$;

create function public.save_quickbooks_check(p_org uuid,p_booking uuid,p_version uuid,
 p_environment text,p_realm text,p_invoice text,p_balance integer default null,p_total integer default null,
 p_number text default null,p_provider_version bigint default null,p_void boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare b public.bookings%rowtype; i public.quickbooks_invoice_intents%rowtype; s text;
begin
  select * into b from public.bookings where id=p_booking and organization_id=p_org and quickbooks_invoice_id=p_invoice for update;
  if not found then return false; end if;
  select * into i from public.quickbooks_invoice_intents where booking_id=p_booking and organization_id=p_org
    and state='confirmed' and check_version=p_version and environment=p_environment and realm_id=p_realm and invoice_id=p_invoice for update;
  if not found or not exists (select 1 from public.quickbooks_connection c where c.organization_id=p_org
    and c.realm_id=p_realm and c.environment=p_environment) then return false; end if;
  if p_balance is null or p_total is null or p_balance<0 or p_total<0 or p_balance>p_total
     or length(p_number)>128 or p_provider_version is null or p_provider_version<0
     or p_provider_version<i.provider_version or p_void is distinct from (p_total=0) then
    update public.quickbooks_invoice_intents set check_after=now()+interval '30 minutes',
      check_failed=true,check_version=gen_random_uuid() where id=i.id;
    return false;
  end if;
  s:=case when p_void then 'void' when p_balance=0 then 'paid' when p_balance<p_total then 'partial' else 'open' end;
  if (b.quickbooks_invoice_status,b.quickbooks_invoice_total_cents,b.quickbooks_invoice_number,i.balance_cents)
     is distinct from (s,p_total,p_number,p_balance) then
    update public.bookings set quickbooks_invoice_status=s,quickbooks_invoice_total_cents=p_total,
      quickbooks_invoice_number=p_number,quickbooks_invoice_synced_at=now()
      where id=b.id and organization_id=p_org;
  end if;
  update public.quickbooks_invoice_intents set balance_cents=p_balance,checked_at=now(),
    check_after=now()+case when s in ('paid','void') then interval '1 day' else interval '30 minutes' end,
    check_failed=false,check_version=gen_random_uuid(),provider_version=p_provider_version where id=i.id;
  return true;
end $$;
revoke all on function public.claim_quickbooks_checks(text,uuid,uuid),
 public.save_quickbooks_check(uuid,uuid,uuid,text,text,text,integer,integer,text,bigint,boolean)
 from public,anon,authenticated;
-- The ledger stays read-only outside the service-only functions.
grant execute on function public.claim_quickbooks_checks(text,uuid,uuid),
 public.save_quickbooks_check(uuid,uuid,uuid,text,text,text,integer,integer,text,bigint,boolean)
 to service_role;
