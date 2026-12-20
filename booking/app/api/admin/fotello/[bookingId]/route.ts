import { after } from "next/server";
import { randomUUID } from "node:crypto";
import { AdminAccessError, requireAdmin } from "@/lib/auth/require-admin";
import { getCredentialStrict } from "@/lib/integrations/credentials";
import { fotelloMode } from "@/lib/integrations/fotello/access";
import { EditorError, fresh, listingId, type Session } from "@/lib/integrations/fotello/editor";
import { fotelloV1 } from "@/lib/integrations/fotello/v1";
import { conflict, runEditor } from "@/lib/integrations/fotello/workflow";
import { readBoundedJsonBody } from "@/lib/security/bounded-json-body";
import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";
import type { Json } from "@/lib/supabase/database.types";
import { getServiceSupabase } from "@/lib/supabase/server";

export const maxDuration = 60;
function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ bookingId: string }> },
) {
  try {
    if (!(await finalsRequestSameOrigin(request)))
      return json({ error: "Please reopen this booking." }, 403);
    const { organizationId, userId } = await requireAdmin("json");
    const { bookingId } = await params;
    const unavailable = () => json({ error: "Fotello is unavailable for this booking." }, 404);
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(bookingId)) return unavailable();
    const input = await readBoundedJsonBody(request, 160 * 1024);
    if (!input.ok)
      return json(
        { error: "Check the request and batch size." },
        input.kind === "too_large" ? 413 : 400,
      );
    const db = getServiceSupabase();
    const job = await db
      .from("bookings")
      .select("property_id,status,unit_number,fotello_listing_id")
      .eq("organization_id", organizationId)
      .eq("id", bookingId)
      .maybeSingle();
    if (job.error) throw job.error;
    const booking = job.data;
    if (!booking) return unavailable();
    const mode = fotelloMode(organizationId, booking.status);
    if (!mode) return unavailable();
    const scope = {
      organization_id: organizationId,
      booking_id: bookingId,
      property_id: booking.property_id,
    };
    const [address, journal, key] = await Promise.all([
      db
        .from("properties")
        .select("street_address,city")
        .eq("organization_id", organizationId)
        .eq("id", booking.property_id)
        .is("archived_at", null)
        .maybeSingle(),
      db
        .from("booking_fotello_sessions")
        .select("state,listing_id,revision")
        .match(scope)
        .maybeSingle(),
      getCredentialStrict("fotello", "api_key", "FOTELLO_API_KEY", organizationId),
    ]);
    if (address.error || journal.error) throw new Error("Studio unavailable");
    if (!address.data) return unavailable();
    if (!key) throw new EditorError("Your studio needs a Fotello API key before it can send photos.", 503);
    const name = [
      address.data.street_address,
      booking.unit_number ? "Unit " + booking.unit_number : "",
      address.data.city,
    ]
      .filter(Boolean)
      .join(", ");
    const legacy = booking.fotello_listing_id ? listingId(booking.fotello_listing_id) : null;
    const row = journal.data;
    if (row && legacy && row.listing_id !== legacy)
      throw new EditorError("Check this booking’s existing Fotello link before continuing.", 409);
    const current: Session = row
      ? {
          ...(row.state as Pick<Session, "batch" | "claim">),
          revision: row.revision,
          listingId: row.listing_id,
        }
      : { ...fresh, listingId: legacy };
    const result = await runEditor(
      {
        current,
        name,
        legacy: !!legacy,
        canEdit: mode === "edit" && !legacy,
        fotello: fotelloV1(key),
        async save(expected, { batch, claim, listingId }) {
          const values = {
            listing_id: listingId,
            revision: randomUUID(),
            state: { batch, claim } as Json,
          };
          const table = db.from("booking_fotello_sessions");
          const query = expected
            ? table.update(values).match(scope).eq("revision", expected)
            : table.insert({ ...scope, ...values });
          const saved = await query.select("revision").maybeSingle();
          if (saved.error?.code === "23505")
            throw new EditorError(
              "This booking or listing is already linked. Refresh and check the address.",
              409,
            );
          if (saved.error) throw saved.error;
          if (!saved.data) throw conflict();
          return saved.data.revision;
        },
      },
      input.value,
    );
    // Only this operator's final newly confirmed send can enqueue the batch.
    // Nothing here can retry an order or change the paid response.
    const { batch, listingId: listing, claim } = result.session;
    if ((process.env.LIGHTROOM_SYNC_ENABLED === "true" || process.env.LIGHTROOM_SYNC_ENABLED === "studio") &&
        userId === process.env.LIGHTROOM_OPERATOR_ID &&
        listing && batch && !claim && current.batch?.shots.some(s => s.status === "waiting") &&
        batch.shots.length > 0 && batch.shots.every(s => s.variantId && s.editId)) {
      after(async () => {
        try {
          const { onSubmission } = await import("@/lib/integrations/lightroom/jobs");
          await onSubmission({organizationId,userId}, bookingId, {kind: "fotello", listing, shots: batch.shots});
        } catch {
          // A failed queue write can be started manually from Photos without resending to Fotello.
          console.error("[lightroom] automatic import could not be queued");
        }
      });
    }
    return json(result);
  } catch (error) {
    if (error instanceof AdminAccessError)
      return json(
        { error: "Sign in again with studio access." },
        error.kind === "unauthenticated" ? 401 : error.kind === "unavailable" ? 503 : 403,
      );
    if (error instanceof EditorError) return json({ error: error.message }, error.status);
    return json(
      { error: "Couldn’t verify Fotello progress. Refresh this booking before continuing." },
      503,
    );
  }
}
