import "server-only";

import { createHash } from "node:crypto";
import { getAssetUrls, getPublishedGallery, type IGuideMediaUrls } from "@/lib/integrations/iguide/portal-client";
import { parseIGuideAlias, parseIGuidePortalId } from "@/lib/integrations/iguide/parse-id";
import { withMediaDeadline } from "@/lib/integrations/iguide/bounded-media";
import { listingMedia } from "./listing-media";
import { readyMedia, type DeliveryBooking, type DeliveryRow } from "./realtor-media";

type Unit = "Feet" | "Metres";
export type ReportFile = {
  name: string;
  label: string;
  unit?: Unit;
  // Only for the server. The email is built from name, label, unit and archive.
  source: URL;
  archive?: "offline" | "spheres";
};

// A reference identifies this assignment, not a grant. Every click still needs
// an authenticated owner or studio user, download access and a current release.
export function reportReference(b: DeliveryBooking) {
  return createHash("sha256")
    .update(JSON.stringify([b.organization_id, b.owner_id, b.property_id, b.id, b.iguide_id, b.iguide_portal_id]))
    .digest("hex")
    .slice(0, 24);
}

export function reportPath(b: DeliveryBooking, name: string) {
  return "/portal/delivery/" + b.id + "/" + reportReference(b) + "-" + name;
}

const provider = "https://youriguide.com";
function documentUrl(value: unknown, alias: string) {
  if (typeof value !== "string" || value.length > 8192) return null;
  try {
    const url = new URL(value);
    if (url.origin !== provider || url.username || url.password || url.hash) return null;
    const name = url.pathname.slice(url.pathname.lastIndexOf("/") + 1);
    if (url.pathname !== "/" + alias + "/doc/" + name || !/^[\w-]{1,140}\.(pdf|jpe?g|zip)$/i.test(name))
      return null;
    return { name, source: url };
  } catch {
    return null;
  }
}

// The tour can be shared directly, without any private provider query string.
export function tourLink(value: string, alias: string | null) {
  const url = new URL(value);
  if (!/(^|\.)youriguide\.com$/i.test(url.hostname)) return value;
  if (!alias || (url.origin !== provider && url.origin !== "https://unbranded.youriguide.com") ||
      url.username || url.password || parseIGuideAlias(value) !== alias ||
      !/^\/[\w-]+(?:\/unbranded)?\/?$/i.test(url.pathname)) return null;
  return url.origin + url.pathname;
}

export function currentReport(b: DeliveryBooking, rows: DeliveryRow[]) {
  const alias = b.iguide_id;
  if (!alias || parseIGuideAlias(alias) !== alias) return null;
  const ready = readyMedia(rows, b).filter(row => row.source === "iguide");
  const media = listingMedia(ready, b);
  const tours = ready.filter(row => row.type === "virtual_tour");
  const tour = tours.length === 1 && media.tours.some(t => tourLink(t.url, alias)) ? tours[0] : null;
  const plans = ready.some(row => row.type === "floor_plan") &&
    !!(media.pdfs.length || media.floors.feet.length || media.floors.metres.length);
  if (!tour && !plans) return null;
  return { alias, tour, media, plans };
}

type Report = NonNullable<ReturnType<typeof currentReport>>;

async function latestAssets(b: DeliveryBooking, signal: AbortSignal): Promise<IGuideMediaUrls | null> {
  const id = b.iguide_portal_id;
  if (!id || parseIGuidePortalId(id) !== id) return null;
  try {
    const result = await getAssetUrls(id, { organizationId: b.organization_id }, signal);
    const languages = result.ok && result.data?.languages;
    if (!languages || typeof languages !== "object") return null;
    return languages.en ?? Object.values(languages).find(Boolean) ?? null;
  } catch {
    return null;
  }
}

// iGUIDE can generate a plan on demand. Only recognize a preparation screen
// for this exact file. Never fetch a URL taken from a Location header.
export function preparingDocument(response: Response, source: URL) {
  const location = response.headers.get("location");
  if (response.status !== 307 || !location) return false;
  try {
    const wait = new URL(location, source);
    if (wait.origin !== provider || wait.pathname !== "/wait/" || wait.username || wait.password) return false;
    const doc = wait.searchParams.get("docUrl");
    if (!doc || wait.searchParams.get("filename") !== source.pathname.split("/").pop()) return false;
    const target = new URL(doc, source);
    return target.origin === source.origin && target.pathname === source.pathname && !target.username && !target.password;
  } catch {
    return false;
  }
}

// Alias-only bookings can predate the Portal connection. Only include an
// additional public document after iGUIDE confirms its type for this exact tour.
async function publicCopy(url: string, signal: AbortSignal) {
  try {
    const response = await fetch(url, {
      method: "HEAD", redirect: "manual", credentials: "omit", cache: "no-store", signal,
      headers: { "Accept-Encoding": "identity" },
    });
    if (preparingDocument(response, new URL(url))) return true;
    const type = response.headers.get("content-type")?.split(";")[0].toLowerCase();
    return response.status === 200 && type === (url.endsWith(".zip") ? "application/zip" : "application/pdf");
  } catch {
    return false;
  }
}

// The booking proves which products were released. The Portal supplies
// formats for those products, including tours synced before this feature.
export async function reportFiles(b: DeliveryBooking, report: Report, signal: AbortSignal, checkOffline: boolean) {
  const { alias, media, plans, tour } = report;
  const assets = await latestAssets(b, signal);
  const files = new Map<string, ReportFile>();
  const add = (value: unknown, label: string, pattern: RegExp, unit?: Unit, archive?: ReportFile["archive"]) => {
    const file = documentUrl(value, alias);
    if (!file || !pattern.test(file.name) || files.has(file.name)) return;
    files.set(file.name, { ...file, label, unit, archive });
  };
  if (plans) {
    const extra: Promise<void>[] = [];
    const individual: ReportFile[] = [];
    const saved = media.pdfs.map(item => documentUrl(item.url, alias)).filter(item => item !== null);
    const units = [
      { unit: "Feet", code: "imperial", pdf: assets?.pdfImperial, floors: media.floors.feet,
        fresh: assets?.jpgImperial, custom: assets?.bpoPdfImperial, zip: assets?.bpoJpgZipImperial },
      { unit: "Metres", code: "metric", pdf: assets?.pdfMetric, floors: media.floors.metres,
        fresh: assets?.jpgMetric, custom: assets?.bpoPdfMetric, zip: assets?.bpoJpgZipMetric },
    ] as const;
    for (const { unit, code, pdf, floors, fresh, custom, zip } of units) {
      const pattern = new RegExp("^floor(?:plan)?_" + code + "(?:_[a-z]{2})?\\.pdf$", "i");
      const standard = saved.find(file => pattern.test(file.name));
      const label = "Floor plan & measurement report";
      add(pdf, label, pattern, unit);
      if (standard && ![...files.values()].some(f => f.label === label && f.unit === unit))
        add(standard.source.href, label, pattern, unit);

      // Match the fresh token to the exact approved floor, irrespective of
      // response order. Earlier releases can lack the per-floor metadata.
      const available = new Map<string, ReportFile>();
      const floorName = new RegExp("^floor_" + code + "[_-][\\w-]+\\.jpe?g$", "i");
      for (const floor of Array.isArray(fresh) ? fresh : []) {
        const file = documentUrl(floor?.url, alias);
        if (!file || !floorName.test(file.name)) continue;
        const title = typeof floor.floorName === "string" && floor.floorName.trim()
          ? floor.floorName.trim().replace(/\s+/g, " ").slice(0, 100) : "Floor " + (available.size + 1);
        available.set(file.name, { ...file, label: title + " JPG", unit });
      }
      for (const floor of floors) {
        const path = new URL(floor.url, provider).searchParams.get("url");
        const file = documentUrl(path, alias);
        if (!file || (!floorName.test(file.name) && !/^floor_\d+\.jpe?g$/i.test(file.name))) continue;
        const current = available.get(file.name) ?? file;
        individual.push({ ...current, label: floor.label.replace(/\s+/g, " ").slice(0, 100) + " JPG", unit });
        available.delete(file.name);
      }
      individual.push(...available.values());

      if (assets || standard || floors.length) {
        const prefix = "branded_property_overview_" + code;
        for (const [value, kind, title] of [
          [custom, "pdf", "Custom floor plan PDF"],
          [zip, "zip", "Custom floor plan JPGs (ZIP)"],
        ] as const) {
          const match = new RegExp("^" + prefix + "(?:_[a-z]{2})?\\." + kind + "$", "i");
          if (assets) add(value, title, match, unit);
          else {
            const url = provider + "/" + alias + "/doc/" + prefix + "_en." + kind;
            extra.push(publicCopy(url, signal).then(ok => { if (ok) add(url, title, match, unit); }));
          }
        }
      }
    }
    await Promise.all(extra);
    for (const file of saved) {
      if (!/^floor(?:plan)?_(imperial|metric)(?:_[a-z]{2})?\.pdf$/i.test(file.name))
        add(file.source.href, "Floor plan PDF", /\.pdf$/i);
    }
    for (const file of individual) if (!files.has(file.name)) files.set(file.name, file);
  }
  if (tour && assets) {
    if (checkOffline && documentUrl(assets.offlineZip, alias) && await sameGallery(b, report))
      add(assets.offlineZip, "Offline iGUIDE", /^offline(?:_[a-z]{2})?\.zip$/i, undefined, "offline");
    add(assets.sphereZip, "Photo spheres", /^spheres(?:_[a-z]{2})?\.zip$/i, undefined, "spheres");
  }
  // Present the two PDF types, custom ZIP and separate floor JPGs in order.
  const result = [...files.values()];
  const rank = (file: ReportFile) => file.archive ? 0
    : file.name.startsWith("branded_property_overview_") ? (file.name.endsWith(".zip") ? 3 : 2)
    : file.name.endsWith(".pdf") ? 1 : 4;
  return result.sort((a, b) => rank(a) - rank(b));
}

// An offline tour can contain original photos. Check the current default
// view both before offering the link and when the realtor uses it.
async function sameGallery(booking: DeliveryBooking, report: Report) {
  const { photos, previewOnly } = report.media;
  const id = booking.iguide_portal_id;
  if (previewOnly || !photos.length || !id) return false;
  const published = await withMediaDeadline(4500, () =>
    getPublishedGallery(id, report.alias, { organizationId: booking.organization_id }));
  const approved = new Set(photos.map(({ url }) => {
    const parsed = new URL(url);
    return parsed.origin + parsed.pathname;
  }));
  return published.length === approved.size && published.every(url => approved.has(url));
}
