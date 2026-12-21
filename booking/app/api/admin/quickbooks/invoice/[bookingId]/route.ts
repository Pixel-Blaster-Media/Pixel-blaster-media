import { AdminAccessError, requireAdmin } from "@/lib/auth/require-admin";
import { getQuickBooksConnectConfiguration } from "@/lib/integrations/quickbooks/connect-config";
import { openQuickBooks } from "@/lib/integrations/quickbooks/token-store";
import { getServiceSupabase } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};
const unavailable = (status: number) =>
  new Response("Open the booking as a studio administrator and check the QuickBooks connection.", { status, headers });

// The saved link contains only the booking ID. Resolve a verified staff deep
// link at click time without accepting a host, company or invoice from the URL.
export async function GET(_request: Request, { params }: { params: Promise<{ bookingId: string }> }) {
  try {
    const { organizationId } = await requireAdmin("json");
    const { bookingId } = await params;
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(bookingId)) return unavailable(404);
    const config = getQuickBooksConnectConfiguration(process.env, organizationId);
    if (!config.ok) return unavailable(409);
    const db = getServiceSupabase();
    const booking = await db.from("bookings")
      .select("quickbooks_invoice_id")
      .eq("organization_id", organizationId).eq("id", bookingId).maybeSingle();
    const invoice = booking.data?.quickbooks_invoice_id;
    if (booking.error || !invoice || !/^[0-9]{1,64}$/.test(invoice)) return unavailable(404);
    const intent = await db.from("quickbooks_invoice_intents")
      .select("realm_id")
      .eq("organization_id", organizationId).eq("booking_id", bookingId).eq("state", "confirmed")
      .eq("environment", config.environment).eq("invoice_id", invoice).maybeSingle<{ realm_id: string | null }>();
    if (intent.error || !intent.data?.realm_id) return unavailable(404);
    const connection = await db.from("quickbooks_connection")
      .select("organization_id,environment,realm_id,refresh_token")
      .eq("organization_id", organizationId).eq("environment", config.environment)
      .eq("realm_id", intent.data.realm_id).maybeSingle();
    if (connection.error || !connection.data) return unavailable(409);
    const { realmId } = openQuickBooks(config, connection.data);
    const host = config.environment === "production" ? "app.qbo.intuit.com" : "app.sandbox.qbo.intuit.com";
    const location = "https://" + host + "/app/invoice?txnId=" + invoice + "&realmId=" + realmId;
    return new Response(null, { status: 302, headers: { ...headers, Location: location } });
  } catch (error) {
    if (error instanceof AdminAccessError && error.kind !== "unavailable")
      return unavailable(error.kind === "unauthenticated" ? 401 : 403);
    return unavailable(503);
  }
}
