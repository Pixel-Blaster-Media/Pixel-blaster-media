import { requireAdmin, AdminAccessError } from "@/lib/auth/require-admin";
import { enabled, isId, Conflict } from "@/lib/floor-plans/access";
import { cancel, store, enqueue, image, review } from "@/lib/floor-plans/jobs";
import { configure } from "@/lib/floor-plans/device";
import { variant } from "@/lib/floor-plans/model";
import { readBoundedJsonBody } from "@/lib/security/bounded-json-body";
import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ bookingId: string }> };
const headers = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
const unavailable = (status = 404) => new Response(null, { status, headers });

async function handle(req: Request, context: Context) {
  try {
    const { bookingId: id } = await context.params;
    if (!isId(id)) return unavailable();
    const { organizationId, userId } = await requireAdmin("json");
    if (!enabled(organizationId, userId)) return unavailable();
    const query = new URL(req.url).searchParams;
    if (req.method === "POST") {
      if (query.size || !(await finalsRequestSameOrigin(req)))
        return unavailable(403);
      const input = await readBoundedJsonBody(req, 512);
      if (!input.ok || !input.value || typeof input.value !== "object")
        return unavailable(400);
      const { action, revision } = input.value as Record<string, unknown>;
      if (action === "queue" && (revision === null || isId(revision)))
        await enqueue(id, revision);
      else if (action === "cancel" && isId(revision))
        await cancel(id, revision);
      else if (
        (action === "pair" || action === "disconnect") &&
        (revision === null || isId(revision))
      ) {
        const panel = await review(id);
        if (!panel) return unavailable();
        if (panel.device.revision !== revision) throw new Conflict();
        if (action === "pair") await store(true);
        const pairing = await configure(action, revision);
        return Response.json(
          {
            job: panel.job,
            device: { state: "disconnected", revision: pairing.revision },
            pairing,
          },
          { headers },
        );
      } else return unavailable(400);
    } else if (query.size) {
      const revision = query.get("revision");
      const slot = query.get("image");
      if (!isId(revision) || !slot || !/^(?:[0-9]|1[0-5])$/.test(slot))
        return unavailable();
      const index = Number(slot);
      const data = await image(id, revision, index);
      const disposition =
        query.get("download") === "1" ? "attachment" : "inline";
      return new Response(data, {
        headers: {
          ...headers,
          "Content-Type": "image/jpeg",
          "Content-Disposition":
            disposition +
            '; filename="Floor-' +
            (Math.floor(index / 2) + 1) +
            "-" +
            variant(index) +
            '.jpg"',
        },
      });
    }
    const panel = await review(id);
    return panel ? Response.json(panel, { headers }) : unavailable();
  } catch (error) {
    if (error instanceof AdminAccessError)
      return unavailable(error.kind === "unavailable" ? 503 : 403);
    return unavailable(error instanceof Conflict ? 409 : 503);
  }
}
export { handle as GET, handle as POST };
