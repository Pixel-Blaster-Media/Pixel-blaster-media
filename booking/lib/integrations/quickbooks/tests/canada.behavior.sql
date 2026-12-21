-- Synthetic studio. Exercises the generated schema and its actual booking
-- triggers. Nothing outside this transaction may be read or updated.
begin;
insert into auth.users(id,email,email_confirmed_at) values
  ('31000000-0000-4000-8000-000000000001','buyer@example.test',now());
insert into public.profiles(id,email,full_name,organization_id)
values ('31000000-0000-4000-8000-000000000001','buyer@example.test','Sample Realtor','00000000-0000-0000-0000-000000000001')
on conflict(id) do nothing;
insert into public.properties(id,owner_id,street_address,province)
values ('31000000-0000-4000-8000-000000000002','31000000-0000-4000-8000-000000000001','10 Sample Street','ON');
insert into public.bookings(id,property_id,owner_id,status)
values ('31000000-0000-4000-8000-000000000003','31000000-0000-4000-8000-000000000002','31000000-0000-4000-8000-000000000001','confirmed');

set local role service_role;
do $$
declare
  org uuid:='00000000-0000-0000-0000-000000000001';
  bid uuid:='31000000-0000-4000-8000-000000000003';
  cat uuid; c jsonb; snap jsonb; body jsonb; v uuid; previous uuid; a record; b public.bookings%rowtype;
begin
  if has_table_privilege('authenticated','public.quickbooks_connection','select')
     or has_table_privilege('anon','public.quickbooks_invoice_intents','select')
     or has_function_privilege('authenticated','public.claim_quickbooks_checks(text,uuid,uuid)','execute')
     or has_function_privilege('anon','public.save_quickbooks_check(uuid,uuid,uuid,text,text,text,integer,integer,text,bigint,boolean)','execute')
     then raise exception 'QuickBooks data exposed'; end if;
  select id into strict cat from public.catalog_items where organization_id=org and slug='residential_photography';
  update public.catalog_items set taxable=true where id=cat;
  insert into public.booking_line_items(booking_id,catalog_item_id,unit_price_cents,unit_duration_minutes,invoice_taxable)
    values(bid,cat,35000,30,false);
  update public.catalog_items set taxable=false where id=cat;
  update public.booking_line_items set invoice_taxable=false where booking_id=bid;
  if not (select invoice_taxable from public.booking_line_items where booking_id=bid) then raise exception 'Tax snapshot changed'; end if;
  insert into public.quickbooks_connection(organization_id,realm_id,environment,refresh_token,company_name)
    values(org,'123','sandbox','unit-test','Sample Studio') returning settings_version into v;
  if (select invoice_mode from public.quickbooks_connection where organization_id=org)<>'paused' then raise exception 'New company not paused'; end if;
  perform public.request_quickbooks_invoice(org,bid);
  snap := jsonb_build_object('realtor',jsonb_build_object('email','buyer@example.test'),
    'property',jsonb_build_object('street_address','10 Sample Street','province','ON'),'defaultItemId','1',
    'ownerId','31000000-0000-4000-8000-000000000001','hasBookedPrices',true,'taxPercent',13,
    'billTo','buyer@example.test','customerId','15',
    'lineItems','[{"description":"Residential Photography","taxable":true,"amountCents":35000}]'::jsonb,
    'settingsVersion',v,'trigger','manual');
  begin
    perform public.begin_quickbooks_invoice(org,bid,'123','sandbox',snap);
    raise exception 'Paused studio accepted a request' using errcode='P9999';
  exception when others then if sqlerrm not like 'QuickBooks setup changed%' then raise; end if; end;
  update public.quickbooks_connection set default_item_id='1',taxable_code='6',tax_percent=13,invoice_mode='automatic'
    where organization_id=org returning settings_version into v;
  begin
    perform public.begin_quickbooks_invoice(org,bid,'123','sandbox',snap);
    raise exception 'Stale revision accepted' using errcode='P9999';
  exception when others then if sqlerrm not like 'QuickBooks setup changed%' then raise; end if; end;
  snap:=snap || jsonb_build_object('settingsVersion',v);
  begin
    perform public.begin_quickbooks_invoice(org,bid,'123','sandbox',snap||'{"trigger":"delivery"}');
    raise exception 'Old booking auto-issued' using errcode='P9999';
  exception when others then if sqlerrm not like 'QuickBooks setup changed%' then raise; end if; end;
  begin
    perform public.begin_quickbooks_invoice(org,bid,'123','sandbox',snap||'{"billTo":"changed@example.test"}');
    raise exception 'Changed recipient accepted' using errcode='P9999';
  exception when others then if sqlerrm<>'Booking or billing contact changed' then raise; end if; end;
  begin
    perform public.begin_quickbooks_invoice(org,bid,'123','sandbox',jsonb_set(snap,'{lineItems,0,amountCents}','123'));
    raise exception 'Changed price accepted' using errcode='P9999';
  exception when others then if sqlerrm<>'Booked prices changed' then raise; end if; end;
  c:=public.begin_quickbooks_invoice(org,bid,'123','sandbox',snap);
  if c->>'state' is distinct from 'processing' or
    public.begin_quickbooks_invoice(org,bid,'123','sandbox',snap) ? 'lease_token' then raise exception 'Duplicate lease'; end if;
  body := jsonb_build_object('PrivateNote','pixel-invoice-intent:'||(c->>'id'),'GlobalTaxCalculation','TaxExcluded',
    'BillEmail',jsonb_build_object('Address','buyer@example.test'),
    'CurrencyRef',jsonb_build_object('value','CAD'),'CustomerRef',jsonb_build_object('value','15'),
    'Line','[{"Amount":350,"SalesItemLineDetail":{"ItemRef":{"value":"1"},"TaxCodeRef":{"value":"6"}}}]'::jsonb);
  begin
    perform public.stage_quickbooks_invoice(org,(c->>'id')::uuid,(c->>'lease_token')::uuid,
      jsonb_set(body,'{Line,0,SalesItemLineDetail,TaxCodeRef,value}','"9"'::jsonb));
    raise exception 'Mismatched sales tax staged' using errcode='P9999';
  exception when others then if sqlerrm<>'Invoice lines changed' then raise; end if; end;
  if not public.stage_quickbooks_invoice(org,(c->>'id')::uuid,(c->>'lease_token')::uuid,body)
    or not public.finish_quickbooks_invoice(org,(c->>'id')::uuid,(c->>'lease_token')::uuid,'confirmed','42','TEST-42',39550,39550)
    then raise exception 'Receipt failed'; end if;
  if (select quickbooks_invoice_url from public.bookings where id=bid) is distinct from
    ('/api/admin/quickbooks/invoice/' || bid::text || '?sandbox=1')
    then raise exception 'Staff URL must use only the booking reference'; end if;
  if exists(select 1 from public.claim_quickbooks_checks('production',org,bid))
     or exists(select 1 from public.claim_quickbooks_checks('sandbox',gen_random_uuid(),bid)) then raise exception 'Wrong company'; end if;
  select * into strict a from public.claim_quickbooks_checks('sandbox');
  if a.customer<>'15' or a.invoice<>'42' or a.org<>org or a.realm<>'123' then raise exception 'Wrong check'; end if;
  previous:=a.version;
  if exists(select 1 from public.claim_quickbooks_checks('sandbox')) then raise exception 'Double cron claim'; end if;
  select version into strict v from public.claim_quickbooks_checks('sandbox',org,bid);
  if public.save_quickbooks_check(org,bid,previous,'sandbox','123','42',0,39550,'TEST-42',1,false)
    or public.save_quickbooks_check(org,bid,v,'sandbox','456','42',0,39550,'TEST-42',1,false)
    or public.save_quickbooks_check(org,bid,v,'production','123','42',0,39550,'TEST-42',1,false)
    or public.save_quickbooks_check(org,bid,v,'sandbox','123','43',0,39550,'TEST-42',1,false)
    then raise exception 'Foreign or stale check accepted'; end if;
  select * into strict b from public.bookings where id=bid;
  if not public.save_quickbooks_check(org,bid,v,'sandbox','123','42',39550,39550,'TEST-42',0,false)
     or (select lifecycle_version from public.bookings where id=bid)<>b.lifecycle_version then raise exception 'Unchanged check disturbed delivery'; end if;
  select version into strict v from public.claim_quickbooks_checks('sandbox',org,bid);
  if not public.save_quickbooks_check(org,bid,v,'sandbox','123','42',10000,39550,'TEST-42',1,false)
    then raise exception 'Failed partial'; end if;
  if (select quickbooks_invoice_status from public.bookings where id=bid)<>'partial' then raise exception 'Partial status'; end if;
  select version into strict v from public.claim_quickbooks_checks('sandbox',org,bid);
  if not public.save_quickbooks_check(org,bid,v,'sandbox','123','42',0,39550,'TEST-42',2,false) then raise exception 'Failed payment'; end if;
  select version into strict v from public.claim_quickbooks_checks('sandbox',org,bid);
  if public.save_quickbooks_check(org,bid,v,'sandbox','123','42',39550,39550,'TEST-42',1,false) then raise exception 'Old version accepted'; end if;
  if (select quickbooks_invoice_status from public.bookings where id=bid)<>'paid'
    or not (select check_failed and balance_cents=0 from public.quickbooks_invoice_intents where booking_id=bid)
    then raise exception 'Balance lost on a failed check'; end if;
  select version into strict v from public.claim_quickbooks_checks('sandbox',org,bid);
  if not public.save_quickbooks_check(org,bid,v,'sandbox','123','42',39550,39550,'TEST-42',3,false) then raise exception 'Payment reversal failed'; end if;
  select version into strict v from public.claim_quickbooks_checks('sandbox',org,bid);
  if not public.save_quickbooks_check(org,bid,v,'sandbox','123','42',0,0,'TEST-42',4,true) then raise exception 'Void failed'; end if;
  if (select quickbooks_invoice_status from public.bookings where id=bid)<>'void' then raise exception 'Void marked paid'; end if;
  -- A new booking can use only the selected trigger. A pause while looking
  -- up its customer still blocks staging before the provider invoice POST.
  declare
    fresh uuid:=gen_random_uuid();
  begin
    update public.organizations set invoice_timing='at_booking' where id=org;
    update public.catalog_items set taxable=true where id=cat;
    insert into public.bookings(id,property_id,owner_id,status,created_at)
      values(fresh,b.property_id,b.owner_id,'confirmed',clock_timestamp());
    insert into public.booking_line_items(booking_id,catalog_item_id,unit_price_cents,unit_duration_minutes)
      values(fresh,cat,35000,30);
    perform public.request_quickbooks_invoice(org,fresh);
    begin
      perform public.begin_quickbooks_invoice(org,fresh,'123','sandbox',snap||'{"trigger":"delivery"}');
      raise exception 'Wrong timing accepted' using errcode='P9999';
    exception when others then if sqlerrm not like 'QuickBooks setup changed%' then raise; end if; end;
    c:=public.begin_quickbooks_invoice(org,fresh,'123','sandbox',snap||'{"trigger":"booking"}');
    if c->>'state' is distinct from 'processing' or c->>'lease_token' is null then
      raise exception 'New automatic booking rejected';
    end if;
    body:=body||jsonb_build_object('PrivateNote','pixel-invoice-intent:'||(c->>'id'));
    update public.quickbooks_connection set invoice_mode='paused' where organization_id=org;
    begin
      perform public.stage_quickbooks_invoice(org,(c->>'id')::uuid,(c->>'lease_token')::uuid,body);
      raise exception 'Invoice staged after pause' using errcode='P9999';
    exception when others then if sqlerrm not like 'QuickBooks setup changed%' then raise; end if; end;
  end;
  delete from public.quickbooks_connection where organization_id=org;
  if exists(select 1 from public.claim_quickbooks_checks('sandbox',org,bid)) then raise exception 'Disconnected company checked'; end if;
  begin
    insert into public.quickbooks_connection(organization_id,realm_id,environment,refresh_token) values(org,'999','sandbox','test');
    raise exception 'Reassigned books to a different company' using errcode='P9999';
  exception when others then if sqlerrm<>'Accounting history belongs to another company' then raise; end if; end;
end $$;
rollback;
