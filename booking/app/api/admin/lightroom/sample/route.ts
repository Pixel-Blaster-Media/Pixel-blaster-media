import { randomUUID } from "node:crypto";
import { requireAdmin } from "@/lib/auth/require-admin";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { allowed, connectionConfig } from "@/lib/integrations/lightroom/oauth";
import { account, accountScope, client } from "@/lib/integrations/lightroom/account";
import { check, SyncError } from "@/lib/integrations/lightroom/client";
import { checkSample, samplePlan } from "@/lib/integrations/lightroom/sample";
import type { Plan } from "@/lib/integrations/lightroom/sync";
import { readBoundedJsonBody } from "@/lib/security/bounded-json-body";
import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";

export const maxDuration = 60;
function reply(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}

export async function POST(request: Request) {
  const deadline = Date.now() + 30000;
  const c = connectionConfig();
  if (!c?.testOnly) return reply({}, 404);
  try {
    if (!(await finalsRequestSameOrigin(request)) || !allowed(c, await requireAdmin("json")))
      return reply({}, 403);
  } catch {
    return reply({}, 403);
  }
  try {
    const body = await readBoundedJsonBody(request, 256);
    const data = body.ok ? body.value : null;
    if (
      !data ||
      typeof data !== "object" ||
      !("op" in data) ||
      Object.keys(data).length !== 1 ||
      (data.op !== "start" && data.op !== "check")
    )
      return reply({}, 400);
    const linked = await account(c);
    check(linked, "access");
    if (!linked.sample && data.op !== "start") return reply({ error: "Send the test images first." }, 409);
    const { adobe, revision } = await client(c, linked);
    const scope = accountScope(c);
    const table = () => getServiceSupabase().from("lightroom_accounts");
    // Read after token refresh. A reconnect, disconnect or second tab must not fork the album.
    const row = await table().select("sample").match(scope).eq("revision", revision).single();
    check(!row.error && row.data);
    const saved = row.data.sample as { job: Plan; busyUntil: number } | null;
    if (saved && saved.busyUntil > Date.now())
      return reply({ error: "Another check is running. Try again in a minute." }, 409);
    if (!saved && data.op !== "start") return reply({}, 409);
    const job = saved ? saved.job : samplePlan();
    let current = revision;
    async function save(busyUntil: number) {
      const next = randomUUID();
      const write = await table()
        .update({ revision: next, sample: { job, busyUntil } as Json })
        .match(scope)
        .eq("revision", current)
        .select("revision")
        .single();
      check(!write.error && write.data?.revision === next);
      current = next;
    }
    // Reserve the same IDs before the first Adobe request, including after a timed-out upload.
    const checkpoint = () => save(Date.now() + 75000);
    await checkpoint();
    try {
      return reply(await checkSample(job, adobe, checkpoint, () => Date.now() < deadline));
    } finally {
      await save(0);
    }
  } catch (e) {
    return reply(
      { error: e instanceof SyncError ? e.message : "Could not check the sample album. Please try again." },
      409,
    );
  }
}
