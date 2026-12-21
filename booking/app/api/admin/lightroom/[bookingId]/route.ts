import { after } from "next/server";
import { AdminAccessError, requireAdmin } from "@/lib/auth/require-admin";
import { allowed, config } from "@/lib/integrations/lightroom/oauth";
import { check, SyncError, reasons } from "@/lib/integrations/lightroom/client";
import { localId } from "@/lib/integrations/lightroom/sync";
import { changeListing, signUpload, start, status, tick, toggle } from "@/lib/integrations/lightroom/jobs";
import { readBoundedJsonBody } from "@/lib/security/bounded-json-body";
import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";

export const maxDuration = 60;
function reply(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}
export async function POST(request: Request, { params }: { params: Promise<{ bookingId: string }> }) {
  const c = config();
  try {
    if (!c) return reply({ disabled: true }, 404);
    if (!(await finalsRequestSameOrigin(request))) return reply({ disabled: true }, 403);
    const admin = await requireAdmin("json");
    const { bookingId } = await params;
    if (!allowed(c, admin) || !localId(bookingId)) return reply({ disabled: true }, 404);
    const data = await readBoundedJsonBody(request, 8192);
    if (!data.ok || typeof data.value !== "object" || !data.value || Array.isArray(data.value))
      return reply({ error: "Invalid request." }, 400);
    const body = data.value as Record<string, unknown>;
    if (body.op === "upload" && c.studio) return reply(await signUpload(c, bookingId));
    if (body.op === "start") await start(c, bookingId, body);
    else if (body.op === "listing") await changeListing(c, bookingId, body);
    else if (body.op === "pause" || body.op === "resume")
      await toggle(c, bookingId, body.revision, body.op === "pause");
    else if (body.op !== "status" && body.op !== "check") return reply({ error: "Unknown request." }, 400);
    const view = await status(c, bookingId);
    if (["start", "resume", "check"].includes(String(body.op))) {
      check(view.connected, "access");
      after(async () => {
        await tick(bookingId).catch(() => {});
      });
    }
    return reply(view);
  } catch (e) {
    if (e instanceof AdminAccessError)
      return reply({ disabled: true }, e.kind === "unauthenticated" ? 401 : 403);
    if (e instanceof SyncError) return reply({ error: reasons[e.kind] }, 409);
    return reply({ error: "Could not check this booking. Please refresh." }, 503);
  }
}
