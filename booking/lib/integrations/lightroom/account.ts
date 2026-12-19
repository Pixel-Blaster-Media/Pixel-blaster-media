import "server-only";
import { randomUUID } from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase/server";
import { check, identify, lightroom, SyncError } from "./client";
import { exchange, seal, unseal, type Config, type Tokens } from "./oauth";

export const accountScope = (c: Config) => ({ organization_id: c.org, actor_id: c.actor });
const table = () => getServiceSupabase().from("lightroom_accounts");
export async function account(c: Config) {
  const r = await table()
    .select("account_id,catalog_id,revision,auto_fotello,sample")
    .match(accountScope(c))
    .maybeSingle();
  check(!r.error);
  return r.data;
}
export async function connect(c: Config, grant: { code: string; verifier: string }) {
  const previous = await account(c);
  const tokens = await exchange(c, grant);
  const ids = await identify({ clientId: c.clientId, access: tokens.access });
  if (previous) check(previous.account_id === ids.account && previous.catalog_id === ids.catalog, "changed");
  const record = {
    ...accountScope(c),
    account_id: ids.account,
    catalog_id: ids.catalog,
    sealed: seal(c, ids.account, ids.catalog, tokens),
    refresh_until: new Date(0).toISOString(),
    revision: randomUUID(),
  };
  const write = previous
    ? table().update(record).match(accountScope(c)).eq("revision", previous.revision)
    : table().insert(record);
  const r = await write.select("revision").single();
  check(!r.error && r.data?.revision === record.revision);
}
export async function setAutomatic(c: Config, enabled: boolean) {
  check(!c.testOnly, "access");
  const prior = await account(c);
  check(prior, "access");
  const r = await table()
    .update({ auto_fotello: enabled })
    .match(accountScope(c))
    .eq("revision", prior.revision)
    .select("auto_fotello")
    .single();
  check(!r.error && r.data?.auto_fotello === enabled);
}
export async function disconnect(c: Config) {
  const remove = await table().delete().match(accountScope(c));
  check(!remove.error);
  const stop = await getServiceSupabase()
    .from("booking_lightroom_jobs")
    .update({ paused: true, revision: randomUUID() })
    .match(accountScope(c));
  check(!stop.error);
}
export async function client(c: Config, ids: { account_id: string; catalog_id: string }) {
  const scope = { ...accountScope(c), account_id: ids.account_id, catalog_id: ids.catalog_id };
  const { data, error } = await table().select("revision,sealed").match(scope).maybeSingle();
  check(!error);
  check(data, "access");
  let tokens: Tokens;
  try {
    tokens = unseal(c, ids.account_id, ids.catalog_id, data.sealed);
  } catch {
    throw new SyncError("access");
  }
  let revision = data.revision;
  if (tokens.until < Date.now() + 120000) {
    // Lock before exchanging a potentially single-use refresh token.
    revision = randomUUID();
    const claim = await table()
      .update({ revision, refresh_until: new Date(Date.now() + 45000).toISOString() })
      .match(scope)
      .eq("revision", data.revision)
      .lte("refresh_until", new Date().toISOString())
      .select("revision")
      .maybeSingle();
    check(!claim.error && claim.data);
    tokens = await exchange(c, { refresh: tokens.refresh });
    const write = await table()
      .update({
        sealed: seal(c, ids.account_id, ids.catalog_id, tokens),
        refresh_until: new Date(0).toISOString(),
      })
      .match(scope)
      .eq("revision", revision)
      .select("revision")
      .single();
    check(!write.error && write.data);
  }
  return {
    revision,
    adobe: lightroom(
      { clientId: c.clientId, access: tokens.access },
      { account: ids.account_id, catalog: ids.catalog_id },
    ),
  };
}
