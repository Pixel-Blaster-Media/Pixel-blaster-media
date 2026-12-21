// An Accounting API deep link is never a client URL. Build the portal path
// from a trusted origin and the authorized booking, never from the saved host.
export function clientInvoiceLink(
  staffUrl: string | null | undefined,
  origin: string | null,
  bookingId: string,
) {
  if (
    !staffUrl ||
    !origin ||
    !/^[a-f0-9-]{36}$/i.test(bookingId) ||
    (staffUrl !== "/api/admin/quickbooks/invoice/" + bookingId &&
      !/^https:\/\/app\.qbo\.intuit\.com\/app\/invoice\?txnId=\d+&realmId=\d+$/.test(staffUrl))
  )
    return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return new URL("/portal/invoices/" + bookingId, url.origin).toString();
  } catch {
    return null;
  }
}

// Only use the share link returned by Intuit for this invoice on this read.
// Do not persist it, disclose security codes or derive it from an invoice ID.
export function trustedIntuitLink(value: unknown, expiry?: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    (expiry != null && !(typeof expiry === "string" && Date.parse(expiry) > Date.now()))
  )
    return null;
  try {
    const url = new URL(value);
    if (
      url.origin !== "https://connect.intuit.com" ||
      url.username ||
      url.password ||
      !/^\/(?:portal\/app\/CommerceNetwork\/view|t)\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}
