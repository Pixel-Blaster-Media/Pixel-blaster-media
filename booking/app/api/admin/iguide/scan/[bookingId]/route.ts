import { requireAdmin, AdminAccessError } from "@/lib/auth/require-admin";
import { readBoundedJsonBody } from "@/lib/security/bounded-json-body";
import { publicRedirectOrigin } from "@/lib/security/canonical-app-origin";
import { scanEnabled, scanOperation } from "@/lib/integrations/iguide/stitch";

export const runtime = "nodejs";
export const maxDuration = 90;
const reply = (body: unknown, status: number) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "no-referrer",
    },
  });

export async function POST(
  request: Request,
  { params }: { params: Promise<{ bookingId: string }> },
) {
  if (!scanEnabled()) return reply({ error: "Scan uploads are disabled." }, 404);
  if (
    request.headers.get("origin") !== publicRedirectOrigin(request.url).origin ||
    !["same-origin", ""].includes(request.headers.get("sec-fetch-site") ?? "")
  )
    return reply({ error: "Open the booking directly." }, 403);
  try {
    const { bookingId } = await params;
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(bookingId))
      return reply({ error: "Booking unavailable." }, 404);
    const admin = await requireAdmin("json");
    const input = await readBoundedJsonBody(request, 2048);
    if (!input.ok) return reply({ error: "Invalid upload request." }, 400);
    const result = await scanOperation(admin, bookingId, input.value);
    return reply(result, result.ok ? 200 : 409);
  } catch (e) {
    if (e instanceof AdminAccessError) return reply({ error: "Admin access required." }, 403);
    return reply(
      { error: "Could not confirm the upload. Check the linked iGUIDE job before trying again." },
      503,
    );
  }
}
