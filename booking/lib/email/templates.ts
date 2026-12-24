import "server-only";

import { BUSINESS_TZ } from "@/lib/booking/availability";
import { labelForService } from "@/lib/booking/services";

import type { DeliveryLinkCategory } from "@/lib/booking/delivery-links";

const BRAND_TEAL = "#22a4b5";
const INK = "#0b0f10";

const baseStyles = `
  body { background:${INK}; color:#e8eef0; font-family: -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif; margin:0; padding:0; }
  .wrap { max-width:560px; margin:0 auto; padding:32px 24px; }
  h1,h2,h3 { color:#fff; margin:0 0 12px; }
  h1 { font-size:22px; }
  h2 { font-size:16px; margin-top:24px; }
  p  { color:#cfd6d8; line-height:1.55; margin:0 0 12px; font-size:15px; }
  .pill { display:inline-block; padding:2px 8px; border-radius:999px; background:rgba(34,164,181,0.18); color:${BRAND_TEAL}; font-size:12px; }
  ul { padding-left:18px; color:#cfd6d8; line-height:1.55; font-size:15px; }
  .meta { color:#8a979c; font-size:12px; margin-top:24px; border-top:1px solid rgba(255,255,255,0.08); padding-top:16px; }
`;

export function bookingGoogleCalendarLink(args: {
  title: string;
  start: Date;
  end: Date;
  location: string;
  details: string;
}): string {
  const format = (date: Date) =>
    date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: args.title,
    dates: `${format(args.start)}/${format(args.end)}`,
    location: args.location,
    details: args.details,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function bookingIcsCalendarLink(
  appUrl: string,
  args: {
    start: Date;
    end: Date;
    address: string;
    services: string;
    organizationName: string;
  },
): string {
  const url = new URL("/book/success/ics", appUrl);
  url.searchParams.set("start", args.start.toISOString());
  url.searchParams.set("end", args.end.toISOString());
  url.searchParams.set("address", args.address);
  url.searchParams.set("services", args.services);
  url.searchParams.set("org", args.organizationName);
  return url.toString();
}

/**
 * Sent to the realtor when an admin accepts their booking request.
 *
 * The `portalLink` is a Supabase-generated magic link so the realtor
 * signs in with a single click — no need to type their email or
 * wait for a separate sign-in email. Link typically lands them at
 * `/portal` already authenticated.
 */
export function shootConfirmedEmail({
  contactName,
  streetAddress,
  city,
  scheduledAt,
  scheduledEndsAt,
  services,
  addOns = [],
  portalLink,
  manageLink,
  googleCalendarLink,
  calendarDownloadLink,
  invoiceLink,
  companyName = "Pixel Blaster Media",
}: {
  contactName: string;
  streetAddress: string;
  city?: string | null;
  scheduledAt: string | null;
  scheduledEndsAt?: string | null;
  services: string[];
  addOns?: string[];
  portalLink: string;
  manageLink?: string | null;
  googleCalendarLink?: string | null;
  calendarDownloadLink?: string | null;
  invoiceLink?: string | null;
  companyName?: string;
}) {
  const firstName = contactName.split(" ")[0] || contactName;
  const when = scheduledAt
    ? new Date(scheduledAt).toLocaleString(undefined, {
      dateStyle: "full",
      timeStyle: "short",
      timeZone: BUSINESS_TZ,
      })
    : null;
  const endTime = scheduledEndsAt
    ? new Date(scheduledEndsAt).toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
        timeZone: BUSINESS_TZ,
      })
    : null;
  const serviceList = services.length ? services.map(labelForService) : ["—"];
  const addOnList = addOns.map(labelForService);
  const address = [streetAddress, city].filter(Boolean).join(", ");
  const secondaryActions = [
    googleCalendarLink
      ? { label: "Add to Google Calendar", url: googleCalendarLink }
      : null,
    calendarDownloadLink
      ? { label: "Add to iCal / Outlook", url: calendarDownloadLink }
      : null,
    portalLink ? { label: "Open client portal", url: portalLink } : null,
  ].filter((action): action is { label: string; url: string } => Boolean(action));

  const html = `
    <!doctype html>
    <html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>
      body { background:#f3f5f6; color:#25292b; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif; margin:0; padding:0; }
      .wrap { max-width:620px; margin:0 auto; padding:28px 14px; }
      .card { background:#fff; border:1px solid #dde2e4; border-radius:12px; overflow:hidden; }
      .header { padding:30px 28px 20px; text-align:center; }
      .eyebrow { color:#758084; font-size:12px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; }
      h1 { color:#202426; font-size:28px; line-height:1.2; margin:8px 0 6px; }
      .intro { color:#5f686b; font-size:15px; line-height:1.55; margin:0; }
      .summary { border-top:1px solid #e7ebec; border-bottom:1px solid #e7ebec; padding:22px 28px; }
      .row { padding:7px 0; }
      .label { color:#8a9295; display:inline-block; font-size:13px; font-weight:700; width:82px; vertical-align:top; }
      .value { color:#292e30; display:inline-block; font-size:15px; line-height:1.45; max-width:430px; }
      .actions { padding:24px 28px 10px; text-align:center; }
      .primary { background:${BRAND_TEAL}; border-radius:7px; color:#fff !important; display:block; font-size:15px; font-weight:700; margin:0 auto 12px; padding:13px 18px; text-decoration:none; }
      .secondary { background:#36383a; border-radius:7px; color:#fff !important; display:block; font-size:14px; font-weight:600; margin:0 auto 10px; padding:12px 18px; text-decoration:none; }
      .note { color:#758084; font-size:12px; line-height:1.55; margin:8px 28px 28px; text-align:center; }
    </style></head>
    <body><div class="wrap"><div class="card">
      <div class="header">
        <div class="eyebrow">Appointment scheduled</div>
        <h1>You're all set, ${escape(firstName)}.</h1>
        <p class="intro">Your ${escape(companyName)} media shoot is confirmed.</p>
      </div>
      <div class="summary">
        <div class="row"><span class="label">What</span><span class="value">${serviceList.map(escape).join(", ")}${addOnList.length ? `<br><span style="color:#667175">Add-ons: ${addOnList.map(escape).join(", ")}</span>` : ""}</span></div>
        <div class="row"><span class="label">When</span><span class="value">${escape(when ?? "Time to be confirmed")}${endTime ? ` – ${escape(endTime)}` : ""}</span></div>
        <div class="row"><span class="label">Where</span><span class="value">${escape(address)}</span></div>
      </div>
      <div class="actions">
        ${manageLink ? `<a href="${escape(manageLink)}" class="primary">Change or cancel booking</a>` : ""}
        ${secondaryActions.map((action) => `<a href="${escape(action.url)}" class="secondary">${escape(action.label)}</a>`).join("")}
        ${invoiceLink ? `<a href="${escape(invoiceLink)}" class="secondary">View invoice and balance</a>` : ""}
      </div>
      <p class="note">Reply to this email if you would like to add something to the package or if any property details change.</p>
    </div></div></body></html>
  `;

  return {
    subject: `Your ${companyName} shoot is confirmed — ${streetAddress}`,
    html,
  };
}

export function newBookingStaffEmail({
  realtorName,
  realtorEmail,
  realtorPhone,
  brokerage,
  streetAddress,
  city,
  scheduledAt,
  services,
  addOns,
  squareFootage,
  occupancy,
  includeBasement,
  bookingLink,
  calendarLink,
  directionsLink,
  companyName = "Pixel Blaster Media",
}: {
  realtorName: string;
  realtorEmail: string;
  realtorPhone?: string | null;
  brokerage?: string | null;
  streetAddress: string;
  city?: string | null;
  scheduledAt: string;
  services: string[];
  addOns: string[];
  squareFootage?: number | null;
  occupancy?: string | null;
  includeBasement?: boolean | null;
  bookingLink?: string | null;
  calendarLink?: string | null;
  directionsLink?: string | null;
  companyName?: string;
}) {
  const when = new Date(scheduledAt).toLocaleString(undefined, {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: BUSINESS_TZ,
  });
  const address = [streetAddress, city].filter(Boolean).join(", ");
  const propertyDetails = [
    squareFootage ? `${squareFootage.toLocaleString()} sq ft` : null,
    occupancy ? occupancyLabel(occupancy) : null,
    includeBasement === null || includeBasement === undefined
      ? null
      : includeBasement
        ? "Include basement"
        : "Skip basement",
  ].filter((value): value is string => Boolean(value));

  const html = `
    <!doctype html>
    <html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>
      body { background:#f3f5f6; color:#25292b; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif; margin:0; padding:0; }
      .wrap { max-width:620px; margin:0 auto; padding:28px 14px; }
      .card { background:#fff; border:1px solid #dde2e4; border-radius:12px; overflow:hidden; }
      .header { padding:26px 28px 18px; }
      .eyebrow { color:${BRAND_TEAL}; font-size:12px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; }
      h1 { color:#202426; font-size:25px; line-height:1.2; margin:8px 0 4px; }
      .sub { color:#687174; font-size:14px; margin:0; }
      .summary { border-top:1px solid #e7ebec; padding:18px 28px; }
      .section { border-top:1px solid #e7ebec; padding:18px 28px; }
      .label { color:#8a9295; font-size:11px; font-weight:700; letter-spacing:.07em; margin:0 0 5px; text-transform:uppercase; }
      .value { color:#292e30; font-size:15px; line-height:1.5; margin:0 0 14px; }
      .actions { padding:4px 28px 18px; }
      .primary { background:${BRAND_TEAL}; border-radius:7px; color:#fff !important; display:block; font-size:15px; font-weight:700; margin:0 0 10px; padding:13px 18px; text-align:center; text-decoration:none; }
      .secondary { background:#36383a; border-radius:7px; color:#fff !important; display:block; font-size:14px; font-weight:600; margin:0 0 10px; padding:12px 18px; text-align:center; text-decoration:none; }
      .contact a { color:#147d8a; }
    </style></head>
    <body><div class="wrap"><div class="card">
      <div class="header"><div class="eyebrow">New booking</div><h1>${escape(address)}</h1><p class="sub">${escape(when)}</p></div>
      <div class="summary">
        <p class="label">Package</p><p class="value">${services.map(escape).join(", ") || "—"}${addOns.length ? `<br>Add-ons: ${addOns.map(escape).join(", ")}` : ""}</p>
        ${propertyDetails.length ? `<p class="label">Property</p><p class="value">${propertyDetails.map(escape).join(" · ")}</p>` : ""}
        ${bookingLink ? `<p class="value">Open the booking to review shot requests and realtor notes.</p>` : ""}
      </div>
      <div class="section contact">
        <p class="label">Realtor</p><p class="value"><strong>${escape(realtorName)}</strong>${brokerage ? ` · ${escape(brokerage)}` : ""}<br><a href="mailto:${escape(realtorEmail)}">${escape(realtorEmail)}</a>${realtorPhone ? ` · <a href="tel:${escape(realtorPhone)}">${escape(realtorPhone)}</a>` : ""}</p>
      </div>
      <div class="actions">
        ${bookingLink ? `<a href="${escape(bookingLink)}" class="primary">Open booking</a>` : ""}
        ${directionsLink ? `<a href="${escape(directionsLink)}" class="secondary">Get directions</a>` : ""}
        ${calendarLink ? `<a href="${escape(calendarLink)}" class="secondary">Open booking calendar</a>` : ""}
      </div>
    </div></div></body></html>`;

  return {
    subject: `New booking — ${streetAddress} — ${companyName}`,
    html,
  };
}

/**
 * Day-before reminder sent by the /api/cron/reminders job the evening
 * before a shoot. The goal is purely practical: make sure the property
 * is photo-ready and someone can let the photographer in.
 *
 * `manageLink` is a signed self-serve link (/book/manage/[token]) so the
 * realtor can reschedule without emailing back and forth.
 */
export function shootReminderEmail({
  contactName,
  streetAddress,
  city,
  timeLabel,
  manageLink,
  companyName = "Pixel Blaster Media",
}: {
  contactName: string;
  streetAddress: string;
  city?: string | null;
  /** Already formatted in the business timezone, e.g. "10:30 a.m." */
  timeLabel: string;
  manageLink: string | null;
  companyName?: string;
}) {
  const firstName = contactName.split(" ")[0] || contactName;
  const address = [streetAddress, city].filter(Boolean).join(", ");

  const html = `
    <!doctype html>
    <html><head><meta charset="utf-8"><style>${baseStyles}
      .cta {
        display: inline-block;
        padding: 12px 20px;
        margin: 8px 0 20px;
        background: ${BRAND_TEAL};
        color: #fff !important;
        text-decoration: none;
        border-radius: 6px;
        font-weight: 600;
      }
    </style></head>
    <body><div class="wrap">
      <p><span class="pill">Upcoming shoot</span></p>
      <h1>See you soon, ${escape(firstName)}.</h1>
      <p>Your shoot at <strong>${escape(address)}</strong> is scheduled for <strong>${escape(timeLabel)}</strong>.</p>

      <h2>Before we arrive</h2>
      <ul>
        <li>Make sure the property is photo-ready — lights on, blinds open, clutter and personal items tucked away.</li>
        <li>Arrange access: a lockbox code, someone on site, or an unlocked door.</li>
        <li>Clear vehicles from the driveway and street frontage if possible.</li>
      </ul>

      ${manageLink ? `<h2>Need to change the time?</h2><p><a href="${escape(manageLink)}" class="cta">Reschedule your shoot →</a></p>` : ""}

      <p class="meta">Reply to this email if anything else comes up. — ${escape(companyName)}</p>
    </div></body></html>
  `;

  return {
    subject: `Reminder: your shoot ${timeLabel} — ${streetAddress}`,
    html,
  };
}

function iGuidePublicTourAlias(tourUrl: string): string | null {
  try {
    const tour = new URL(tourUrl);
    const allowedHost = tour.hostname === "youriguide.com" || tour.hostname === "unbranded.youriguide.com";
    if (!allowedHost || tour.protocol !== "https:" || tour.username || tour.password || tour.port) return null;
    return /^\/([a-z0-9_-]{1,200})\/?$/i.exec(tour.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Use only the public front photo of the specific tour in this booking. */
export function iGuideDeliveryCoverUrl(tourUrl: string, coverUrl: string | null): string | null {
  const alias = iGuidePublicTourAlias(tourUrl);
  if (!alias || !coverUrl) return null;
  try {
    const cover = new URL(coverUrl);
    if (
      cover.origin !== "https://youriguide.com" || cover.username || cover.password || cover.search || cover.hash ||
      cover.pathname !== `/${alias}/doc/front.image`
    ) return null;
    return cover.href;
  } catch {
    return null;
  }
}

/** Resolve an email-only cover for alias-linked tours without a saved image. */
export async function resolveIGuideDeliveryCoverUrl(tourUrl: string, savedCoverUrl: string | null): Promise<string | null> {
  const saved = iGuideDeliveryCoverUrl(tourUrl, savedCoverUrl);
  if (saved) return saved;
  const alias = iGuidePublicTourAlias(tourUrl);
  if (!alias) return null;
  const candidate = `https://youriguide.com/${alias}/doc/front.image`;
  try {
    const options = { method: "HEAD", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8000) } as const;
    const first = await fetch(candidate, options);
    const isImage = (response: Response) =>
      response.status === 200 && /^image\/(jpeg|png)(?:;|$)/i.test(response.headers.get("content-type") ?? "");
    if (isImage(first)) return candidate;
    if (![301, 302, 303, 307, 308].includes(first.status)) return null;
    const location = first.headers.get("location");
    if (!location) return null;
    const next = new URL(location, candidate);
    if (next.origin !== "https://youriguide.com" || next.username || next.password || next.search || next.hash) return null;
    const p = next.pathname.split("/");
    if (p[0] !== "" || p[1] !== alias || !/^(?:\/)?f\/[a-z0-9_-]+\.(?:jpe?g|png)$/i.test(p.slice(2).join("/"))) return null;
    return isImage(await fetch(next.href, options)) ? next.href : null;
  } catch {
    // A slow or unavailable third-party image must not block delivery.
    return null;
  }
}


type MeasurementGroup = { label: string; rows: Array<[string, string, string?]> };
type IGuideDeliveryMeasurements = { buildings: MeasurementGroup[][]; standard?: string };

const objectRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
const measurementLabel = (value: unknown) =>
  typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 100) : "";
const finiteMeasurement = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const sqFeet = (mm2: number, digits: number) =>
  `${(mm2 / 92_903.04).toLocaleString("en-CA", { minimumFractionDigits: digits, maximumFractionDigits: digits })} sq ft`;
const feetAndInches = (mm: number) => {
  const inches = Math.round(mm / 25.4);
  return `${Math.floor(inches / 12)}′ ${inches % 12}″`;
};

/** Map documented View API units (mm and mm²); never infer room area from dimensions. */
export function parseIGuideDeliveryMeasurements(payload: unknown): IGuideDeliveryMeasurements | null {
  const response = objectRecord(payload);
  const buildings = objectRecord(response?.summary)?.buildings;
  if (response?.status !== "ready" || !Array.isArray(buildings) || !buildings.length || buildings.length > 12) return null;
  const output: MeasurementGroup[][] = [];
  let rowCount = 0;
  const areaRows = (fields: Array<[string, unknown]>): Array<[string, string]> =>
    fields.flatMap(([label, value]): Array<[string, string]> =>
      finiteMeasurement(value) ? [[label, sqFeet(value, 2)]] : []);
  for (const rawBuilding of buildings) {
    const building = objectRecord(rawBuilding);
    if (!building || !Array.isArray(building.floors) || building.floors.length > 24) return null;
    const name = measurementLabel(building.name) || "Building";
    const groups: MeasurementGroup[] = [];
    const aboveGrade = areaRows([
      ["Interior area", building.intAreaAboveGrade],
      ["Exterior area", building.extAreaAboveGrade],
      ["Excluded area", building.excludedAreaAboveGrade],
      ["Finished area", building.finishedAreaAboveGrade],
    ]);
    if (aboveGrade.length) groups.push({ label: name + " · Above-grade totals", rows: aboveGrade });
    const belowGrade = areaRows([
      ["Interior area", building.intAreaBelowGrade],
      ["Exterior area", building.extAreaBelowGrade],
      ["Excluded area", building.excludedAreaBelowGrade],
      ["Finished area", building.finishedAreaBelowGrade],
    ]);
    if (belowGrade.length) groups.push({ label: name + " · Below-grade totals", rows: belowGrade });
    const totals = areaRows([
      ["Interior area", building.intAreaTotal],
      ["Exterior area", building.extAreaTotal],
      ["Excluded area", building.excludedAreaTotal],
      ["Finished area", building.finishedAreaTotal],
    ]);
    if (totals.length) groups.push({ label: name + " · All floors", rows: totals });
    rowCount += aboveGrade.length + belowGrade.length + totals.length;
    const floorPrefix = buildings.length > 1 || !groups.length ? name + " · " : "";
    for (const rawFloor of building.floors) {
      const floor = objectRecord(rawFloor);
      if (!floor || floor.notComputed === true) continue;
      const floorName = measurementLabel(floor.name) || "Floor";
      const title = floorPrefix + floorName + (floor.isBelowGrade === true ? " (below grade)" : "");
      const areas = areaRows([
        ["Interior area", floor.interiorArea],
        ["Exterior area", floor.exteriorArea],
        ["Excluded area", floor.excludedArea],
        ["Finished area", floor.finishedArea],
      ]);
      if (finiteMeasurement(floor.wallThickness)) {
        areas.push(["Perimeter wall thickness", `${(floor.wallThickness / 25.4).toFixed(1)} in`]);
      }
      if (areas.length) groups.push({ label: title + " · Floor area", rows: areas });
      const rooms: MeasurementGroup["rows"] = [];
      if (Array.isArray(floor.rooms)) {
        if (floor.rooms.length > 100) return null;
        for (const rawRoom of floor.rooms) {
          const room = objectRecord(rawRoom);
          const label = measurementLabel(room?.name);
          const dims = room?.dims;
          const dimensions = Array.isArray(dims) && dims.length === 2 &&
            dims.every((value) => finiteMeasurement(value) && value > 0)
            ? dims.map(feetAndInches).join(" × ") : "";
          const value = [dimensions, finiteMeasurement(room?.area) ? sqFeet(room.area, 0) : ""].filter(Boolean).join(" · ");
          const decimal = dimensions && Array.isArray(dims)
            ? dims.map(mm => (mm / 304.8).toFixed(2) + " ft").join(" × ") : undefined;
          if (label && value) rooms.push([label, value, decimal]);
        }
      }
      if (rooms.length) groups.push({ label: title + " · Rooms", rows: rooms });
      rowCount += areas.length + rooms.length;
      if (rowCount > 140) return null;
    }
    if (groups.length) output.push(groups);
  }
  const standard = measurementLabel(objectRecord(response.summary)?.measurementStandard).toUpperCase();
  return output.length ? { buildings: output, ...(["RMS", "ANSI"].includes(standard) && { standard }) } : null;
}

/** Best-effort measurements from the exact, already-linked public view. */
export async function resolveIGuideDeliveryMeasurements(tourUrl: string): Promise<IGuideDeliveryMeasurements | null> {
  const alias = iGuidePublicTourAlias(tourUrl);
  if (!alias) return null;
  try {
    const res = await fetch(`https://youriguide.com/${alias}/data/summary`, {
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok || !/^application\/json\b/i.test(res.headers.get("content-type") ?? "") || !res.body) return null;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let raw = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 1024 * 1024) {
          void reader.cancel().catch(() => {});
          return null;
        }
        raw += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
    return parseIGuideDeliveryMeasurements(JSON.parse(raw + decoder.decode()));
  } catch {
    // A locked, unavailable or malformed view must not stop a media delivery.
    return null;
  }
}

function renderIGuideDeliveryMeasurements(measurements: IGuideDeliveryMeasurements | null | undefined): string {
  if (!measurements) return "";
  const groups = measurements.buildings.flat().map(({ label, rows }) =>
    `<h3 style="margin:15px 0 4px;color:#126e73;font-size:14px;line-height:20px;overflow-wrap:anywhere;">${escape(label)}</h3><table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;overflow-wrap:anywhere;">${rows.map(([name, value, decimal]) =>
      `<tr><th scope="row" align="left" style="padding:5px 8px 5px 0;border-bottom:1px solid #e3edeb;color:#152c2d;font-size:13px;">${escape(name)}</th><td align="right" style="padding:5px 0;border-bottom:1px solid #e3edeb;color:#445b5b;font-size:13px;">${escape(value)}${decimal ? `<br><span style="font-size:12px;color:#526868;">${escape(decimal)}</span>` : ""}</td></tr>`).join("")}</table>`).join("");
  return `<tr><td style="padding:0 26px 24px;"><h2 style="margin:0;color:#152c2d;font-size:18px;line-height:24px;">Property details</h2><p style="margin:6px 0;color:#526868;font-size:13px;">Measurements supplied by iGUIDE${measurements.standard ? " · " + escape(measurements.standard) : ""}.</p>${groups}<p style="margin:12px 0 0;color:#526868;font-size:12px;line-height:18px;">Room dimensions are the maximum length and width. iGUIDE reports room area separately. Some rooms may be excluded from interior floor area. Totals are calculated before rounding. See <a href="https://youriguide.com/measure/" style="color:#126e73;">iGUIDE’s measurement method</a>.</p></td></tr>`;
}

export type DeliveryEmailLink = {
  label: string;
  url: string;
  category?: DeliveryLinkCategory;
  unit?: "Feet" | "Metres";
  download?: boolean;
};

export function deliveryReadyEmail({
  contactName,
  streetAddress,
  portalLink,
  deliverables,
  pending = [],
  update = false,
  invoiceUrl,
  coverUrl,
  measurements,
}: {
  contactName: string;
  streetAddress: string;
  portalLink: string;
  deliverables: DeliveryEmailLink[];
  pending?: string[];
  update?: boolean;
  /** Optional verified public iGUIDE cover for this booking. */
  coverUrl?: string | null;
  measurements?: IGuideDeliveryMeasurements | null;
  /** Optional QuickBooks payment link — renders a "Pay your invoice" button. */
  invoiceUrl?: string | null;
}) {
  const firstName = contactName.split(" ")[0] || contactName;
  const { html: groupedLinks, text: textLinks } = renderDeliveryLinkGroups(deliverables);
  const instructions = deliverables.some(link => link.url.includes("/portal/delivery/"))
    ? "Sign in with your realtor account to download files." : "";
  const title = pending.length || update ? "Listing media update" : "Listing media ready";
  const greeting = pending.length
    ? "here’s what’s ready so far for your listing."
    : update
      ? "here are the latest links for your listing."
      : "your listing media is ready to view and download.";

  const html = `
    <!doctype html>
    <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <meta name="color-scheme" content="light">
      <meta name="supported-color-schemes" content="light">
      <title>${title}</title>
    </head>
    <body style="margin:0;padding:0;background-color:#f3f6f5;color:#152c2d;font-family:Arial,Helvetica,sans-serif;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f3f6f5">
        <tr><td align="center" style="padding:28px 12px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff" style="max-width:600px;background-color:#ffffff;border:1px solid #dce8e6;border-radius:16px;">
            <tr><td style="padding:28px 26px 20px;border-top:4px solid #126e73;border-radius:16px 16px 0 0;">
              <p style="margin:0 0 12px;color:#126e73;font-size:11px;font-weight:bold;letter-spacing:2px;line-height:16px;">${title.toUpperCase()}</p>
              <h1 style="margin:0 0 12px;color:#152c2d;font-size:30px;line-height:36px;letter-spacing:-.4px;">${escape(streetAddress)}</h1>
              <p style="margin:0;color:#445b5b;font-size:15px;line-height:23px;">Hi ${escape(firstName)}, ${greeting}</p>
              ${pending.length ? `<p style="margin:8px 0 0;color:#445b5b;font-size:14px;line-height:21px;"><strong>Still to come</strong> · ${escape(pending.join(" · "))}</p>` : ""}
            </td></tr>
            ${coverUrl
              ? `<tr><td style="padding:0 26px 18px;"><img src="${escape(coverUrl)}" alt="Cover photo for ${escape(streetAddress)}" width="546" style="display:block;width:100%;max-width:546px;height:auto;border:0;border-radius:10px;" /></td></tr>`
              : ""}
            ${!groupedLinks ? `<tr><td style="padding:0 26px 20px;">
              <a href="${escape(portalLink)}" style="color:#126e73;font-size:14px;text-decoration:underline;">Sign in to view your media →</a>
            </td></tr>` : ""}
            ${groupedLinks ? `<tr><td style="padding:0 26px 20px;">
              <h2 style="margin:0 0 10px;color:#152c2d;font-size:18px;line-height:24px;">Included media</h2>
              ${instructions ? `<p style="margin:0 0 12px;color:#445b5b;font-size:14px;line-height:20px;">${instructions}</p>` : ""}
              ${groupedLinks}
            </td></tr>` : ""}
            ${renderIGuideDeliveryMeasurements(measurements)}
            ${invoiceUrl ? `<tr><td style="padding:0 26px 24px;">
              <h2 style="margin:0 0 6px;color:#152c2d;font-size:16px;line-height:22px;">Billing</h2>
              <a href="${escape(invoiceUrl)}" style="color:#126e73;font-size:14px;line-height:22px;font-weight:bold;text-decoration:underline;">View your invoice →</a>
            </td></tr>` : ""}
            <tr><td style="padding:17px 26px;border-top:1px solid #e3edeb;color:#526868;font-size:13px;line-height:20px;">Need a change or have a question? Just reply to this email.</td></tr>
          </table>
        </td></tr>
      </table>
    </body></html>
  `;
  const text = [
    title + " — " + streetAddress,
    "Hi " + firstName + ", " + greeting,
    pending.length ? "Still to come · " + pending.join(" · ") : "",
    instructions,
    textLinks || portalLink,
    ...(measurements?.buildings.flat().map(group =>
      group.label + "\n" + group.rows.map(row => row.filter(Boolean).join(" · ")).join("\n")) ?? []),
    measurements ? "Measurements supplied by iGUIDE" + (measurements.standard ? " · " + measurements.standard : "") +
      ". Totals are calculated before rounding. See https://youriguide.com/measure/" : "",
    invoiceUrl ? "View your invoice\n" + invoiceUrl : "",
    "Need a change or have a question? Just reply to this email.",
  ].filter(Boolean).join("\n\n");
  return {
    subject: `${pending.length || update ? "Listing media update" : "Your listing media is ready"} — ${streetAddress}`,
    html,
    text,
  };
}

function renderPlanLinks(links: DeliveryEmailLink[]) {
  // Keep the two unit choices together without discarding repeated floor names.
  const rows: Array<{ title: string; Feet?: string; Metres?: string }> = [];
  for (const { label, unit, url } of links) {
    if (!unit) continue;
    let row = rows.find(r => r.title === label && !r[unit]);
    if (!row) {
      row = { title: label };
      rows.push(row);
    }
    row[unit] = url;
  }
  if (!rows.length) return "";
  const unitLink = (row: (typeof rows)[number], unit: "Feet" | "Metres") => row[unit]
    ? `<a href="${escape(row[unit])}" aria-label="${escape(row.title)} in ${unit.toLowerCase()}" style="display:inline-block;color:#126e73;text-decoration:underline;font-size:14px;line-height:26px;">${unit}</a>` : "";
  return `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${rows.map(row =>
    `<tr><th scope="row" align="left" style="padding:7px 8px 7px 0;font-size:14px;line-height:19px;font-weight:400;color:#152c2d;border-top:1px solid #dce8e6;overflow-wrap:anywhere;">${escape(row.title)}</th><td align="right" style="white-space:nowrap;border-top:1px solid #dce8e6;">${unitLink(row, "Feet")}${row.Feet && row.Metres ? "&nbsp;&nbsp;&nbsp;" : ""}${unitLink(row, "Metres")}</td></tr>`).join("")}</table>`;
}

function renderDeliveryLinkGroups(deliverables: DeliveryEmailLink[]) {
  const order: DeliveryLinkCategory[] = [
    "photos",
    "video",
    "tour",
    "floor_plans",
    "tools",
    "other",
  ];
  const titles: Record<DeliveryLinkCategory, string> = {
    photos: "Photos",
    video: "Video",
    tour: "Virtual tour",
    floor_plans: "Floor plans and PDFs",
    tools: "iGUIDE tools",
    other: "Other links",
  };

  const groups = order
    .map(category => ({
      category,
      links: deliverables.filter(link => (link.category ?? "other") === category),
    }))
    .filter(group => group.links.length > 0);
  const text = groups
    .flatMap(group => group.links)
    .map(link => [link.label, link.unit].filter(Boolean).join(" · ") + "\n" + link.url)
    .join("\n\n");
  const html = groups
    .map(({ category, links }) => {
      const plans = category === "floor_plans" ? renderPlanLinks(links) : "";
      const videos = category === "video";
      const videoDownloads = videos && links.every(link => link.download);
      let heading = titles[category];
      if (videoDownloads) heading = links.length === 1 ? "Video download" : "Video downloads";
      else if (videos && links.length > 1) heading = "Videos";
      const itemStyle = videos ? "line-height:29px;overflow-wrap:anywhere;" : "line-height:21px;";
      const items = links.filter(link => !link.unit)
        .map(
          (deliverable) =>
            `<li style="margin:0 0 5px;${itemStyle}"><a href="${escape(deliverable.url)}" style="color:#126e73;font-size:14px;text-decoration:underline;">${escape(
              deliverable.label,
            )}</a>${deliverable.download && !videoDownloads ? " · Download" : ""}</li>`,
        )
        .join("");
      return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 8px;"><tr><td bgcolor="#f4f8f7" style="padding:11px 14px;border:1px solid #e0ebe8;border-radius:8px;"><h3 style="margin:0 0 5px;color:#152c2d;font-size:14px;line-height:20px;">${escape(heading)}</h3>${plans}${items ? `<ul style="margin:0;padding-left:19px;color:#445b5b;">${items}</ul>` : ""}</td></tr></table>`;
    })
    .join("");
  return { html, text };
}

function occupancyLabel(value: string): string {
  if (value === "vacant") return "Vacant";
  if (value === "partial") return "Partially occupied";
  if (value === "occupied") return "Occupied";
  return value;
}

function escape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
