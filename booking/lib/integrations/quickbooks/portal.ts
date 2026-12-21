import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { UserContext } from "@/lib/auth/require-user";
import { getServiceSupabase } from "@/lib/supabase/server";
import { getQBClient, QBOError } from "./client";
import { verifyBalance } from "./sync";
import { trustedIntuitLink } from "./links";

async function authorizedInvoice(user: UserContext, bookingId: string) {
  if (user.role !== "realtor" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(bookingId)) return null;
  const db = getServiceSupabase() as SupabaseClient;
  const { data: booking, error } = await db
    .from("bookings")
    .select("property_id,quickbooks_invoice_id")
    .eq("organization_id", user.organizationId)
    .eq("owner_id", user.userId)
    .eq("id", bookingId)
    .neq("status", "cancelled")
    .maybeSingle();
  if (error || !booking || !/^[0-9]{1,64}$/.test(booking.quickbooks_invoice_id)) return null;
  const { data: intent, error: readError } = await db
    .from("quickbooks_invoice_intents")
    .select(
      "realm_id,invoice_id,customer:invoice_body->CustomerRef->>value,recipient:invoice_body->BillEmail->>Address,owner:snapshot->>ownerId",
    )
    .eq("organization_id", user.organizationId)
    .eq("booking_id", bookingId)
    .eq("state", "confirmed")
    .eq("environment", "production")
    .eq("invoice_id", booking.quickbooks_invoice_id)
    .maybeSingle();
  if (
    readError ||
    !intent ||
    intent.owner !== user.userId ||
    !intent.recipient ||
    intent.recipient.trim().toLowerCase() !== user.email.trim().toLowerCase()
  )
    return null;
  if (process.env.REALTOR_COMMUNICATION_PREFERENCES === "1") {
    const { bookingRoutes } = await import("@/lib/realtors/email-routes");
    const routing = await bookingRoutes(user.organizationId, bookingId);
    if (routing && routing.billing.toLowerCase() !== user.email.trim().toLowerCase()) return null;
  }
  return { intent, booking };
}

// This check is local. Showing a listing must never wait for Intuit.
export async function canShowInvoice(user: UserContext, bookingId: string) {
  return Boolean(await authorizedInvoice(user, bookingId));
}

export async function readClientInvoice(user: UserContext, bookingId: string) {
  const context = await authorizedInvoice(user, bookingId);
  if (!context) return null;
  const { intent, booking } = context;
  const qb = await getQBClient({ organizationId: user.organizationId });
  if (qb.environment !== "production" || qb.companyRef !== intent.realm_id) return null;
  type InvoiceResponse = {
    Invoice: {
      BillEmail?: { Address?: string };
      InvoiceLink?: string;
      InvoiceLinkExpiryDate?: string;
    };
  };
  const path = "/invoice/" + intent.invoice_id;
  // Some companies cannot issue a share link. Only retry the read without
  // the optional parameter, never an authorization error or an invoice POST.
  const { Invoice: inv } = await qb
    .request<InvoiceResponse>(path, { query: { include: "invoiceLink" } })
    .catch((error) => {
      if (!(error instanceof QBOError && error.status === 400)) throw error;
      return qb.request<InvoiceResponse>(path);
    });
  const { receipt } = verifyBalance(inv, intent.invoice_id, intent.customer);
  if (inv.BillEmail?.Address?.trim().toLowerCase() !== user.email.trim().toLowerCase()) return null;
  return {
    propertyId: booking.property_id as string,
    receipt,
    link: receipt.status === "void" ? null : trustedIntuitLink(inv.InvoiceLink, inv.InvoiceLinkExpiryDate),
  };
}
