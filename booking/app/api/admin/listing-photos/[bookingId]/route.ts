import { AdminAccessError, requireAdmin } from "@/lib/auth/require-admin";
import { finishedPhotos } from "@/lib/booking/finished-photos";
import { EditorError } from "@/lib/integrations/fotello/editor";
import { SyncError } from "@/lib/integrations/lightroom/client";
import { localId } from "@/lib/integrations/lightroom/sync";
import { readBoundedJsonBody } from "@/lib/security/bounded-json-body";
import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";

export const maxDuration = 120;
export const runtime = "nodejs";

function reply(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}

export async function POST(request: Request, { params }: { params: Promise<{ bookingId: string }> }) {
  try {
    if (!(await finalsRequestSameOrigin(request))) return reply({ error: "Reopen this booking." }, 403);
    const admin = await requireAdmin("json");
    const { bookingId } = await params;
    if (!localId(bookingId)) return reply({ error: "Booking unavailable." }, 404);
    const input = await readBoundedJsonBody(request, 24 * 1024);
    if (!input.ok || !input.value || typeof input.value !== "object" || Array.isArray(input.value))
      return reply({ error: "Check the selected photos." }, 400);
    return reply(await finishedPhotos(admin, bookingId, input.value as Record<string, unknown>));
  } catch (error) {
    if (error instanceof AdminAccessError)
      return reply(
        { error: "Sign in with studio access." },
        error.kind === "unauthenticated" ? 401 : 403,
      );
    if (error instanceof EditorError) return reply({ error: error.message }, error.status);
    if (error instanceof SyncError)
      return reply(
        {
          error:
            error.kind === "size"
              ? "Check JPEG size and available gallery space. Each file must be at most 32 MB."
              : error.kind === "storage"
                ? "Private storage is unavailable. Check the upload and retry."
                : "Couldn’t verify the photo. Refresh this booking and try again.",
        },
        409,
      );
    return reply({ error: "Couldn’t confirm the result. Check the listing before retrying." }, 503);
  }
}
