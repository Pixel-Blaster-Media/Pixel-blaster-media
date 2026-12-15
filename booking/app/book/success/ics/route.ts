import { NextRequest, NextResponse } from "next/server";

import { verifiedReceipt } from "../receipt";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  // Older confirmation emails are opened on other devices. Their calendar
  // export contains only the fields already supplied in the link. Never mix
  // them with a browser receipt, or accept them as proof on the success page.
  const fromDraft = params.has("draft");
  const completed = fromDraft ? await verifiedReceipt(params.get("draft"), params.get("org")) : null;
  if (fromDraft && (!completed?.start || !completed.end)) {
    return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  const start = new Date(completed?.start ?? params.get("start") ?? "");
  const end = new Date(completed?.end ?? params.get("end") ?? "");
  if (!(end > start)) return NextResponse.json({ error: "Invalid times" }, { status: 400 });
  const address = clean(completed?.receipt.address ?? params.get("address"), 200);
  const services = clean(completed?.receipt.services.join(", ") ?? params.get("services"), 300);
  const org = clean(completed?.receipt.organizationName ?? params.get("org"), 100) || "Pixel Blaster Media";

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Pixel Blaster Media//Booking//EN",
    "BEGIN:VEVENT",
    `UID:${start.getTime()}-${end.getTime()}@pixelblastermedia.com`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsText(`${org} — media shoot`)}`,
    address ? `LOCATION:${icsText(address)}` : null,
    services ? `DESCRIPTION:${icsText(`Services: ${services}`)}` : null,
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter((line): line is string => line !== null);

  return new NextResponse(lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="shoot.ics"',
      "Cache-Control": "private, no-store",
    },
  });
}

/** Strip control chars (incl. CR/LF injection vectors) and cap length. */
function clean(value: string | null, maxLength: number): string {
  // eslint-disable-next-line no-control-regex
  return (value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .slice(0, maxLength)
    .trim();
}

/** RFC 5545 escaping for text values. */
function icsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}
