import "server-only";

import { setTimeout as wait } from "node:timers/promises";
import { boundedMediaResponse, streamIGuideGallery } from "@/lib/integrations/iguide/bounded-media";
import { deliveryBookingReader, readDeliveryRows, type Viewer } from "./delivery-reader";
import { readDownloadLayout } from "./download-layout";
import { downloadIGuidePhotos } from "./iguide-download";
import { currentReport, preparingDocument, reportFiles, reportReference, type ReportFile } from "./iguide-report";
import { readListingEdits } from "./listing-edits";
import type { DeliveryBooking } from "./realtor-media";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};
function unavailable() {
  return new Response("This file is no longer available. Open your listing for the latest media.", {
    status: 404, headers,
  });
}

async function releasedReport(booking: DeliveryBooking) {
  const { data, error } = await readDeliveryRows(booking);
  if (error || !data) throw Error("Could not check this release.");
  return currentReport(booking, data);
}

async function protectedFile(file: ReportFile, requestSignal: AbortSignal) {
  const zip = /\.zip$/i.test(file.name);
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(zip ? 240_000 : 30_000)]);
  const request = () => fetch(file.source, {
    cache: "no-store", redirect: "manual", credentials: "omit", signal,
    headers: { "Accept-Encoding": "identity", "User-Agent": "PixelBlasterMedia-Booking/1.0" },
  });
  let upstream = await request();
  for (const delay of [1500, 4000]) {
    if (!preparingDocument(upstream, file.source)) break;
    await upstream.body?.cancel();
    await wait(delay, undefined, { signal });
    upstream = await request();
  }
  const checked = zip
    ? await streamIGuideGallery(upstream, signal)
    : await boundedMediaResponse(upstream, {
        signal, maxBytes: 64 * 1024 * 1024,
        allowedTypes: [/\.pdf$/i.test(file.name) ? "application/pdf" : "image/jpeg"],
      });
  for (const [key, value] of Object.entries(headers)) checked.headers.set(key, value);
  checked.headers.set("Content-Disposition", 'attachment; filename="' + file.name + '"');
  return checked;
}

export async function downloadReport(viewer: Viewer, bookingId: string, document: string, signal: AbortSignal) {
  try {
    const read = await deliveryBookingReader(viewer, bookingId);
    const booking = await read();
    if (!booking || booking.realtor_media_access !== "download") return unavailable();
    const prefix = reportReference(booking) + "-";
    if (!document.startsWith(prefix)) return unavailable();
    const name = document.slice(prefix.length);
    if (name === "photos-full.zip" || name === "photos-mls.zip") {
      const size = name === "photos-mls.zip" ? "mls" : "gallery";
      return await downloadIGuidePhotos(viewer, bookingId, new URLSearchParams({ size }), signal) ?? unavailable();
    }

    const report = await releasedReport(booking);
    if (!report) return unavailable();
    const lookup = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
    const files = await reportFiles(booking, report, lookup, name.startsWith("offline"));
    const file = files.find(item => item.name === name);
    if (!file) return unavailable();
    const authorized = async () => {
      const latest = await read();
      if (!latest || latest.realtor_media_access !== "download" || reportReference(latest) + "-" !== prefix ||
          JSON.stringify(await releasedReport(latest)) !== JSON.stringify(report)) return false;
      if (file.archive !== "offline") return true;
      const [edits, layout] = await Promise.all([
        readListingEdits(latest), readDownloadLayout(latest, "iguide", signal),
      ]);
      return !edits.length && !layout.hidden.length;
    };
    if (!await authorized()) return unavailable();
    // Only a public, credential-free plan may use iGUIDE's document generation
    // screen. Private provider links are refreshed and streamed server-side.
    if (!file.archive && !file.source.search) {
      return new Response(null, { status: 307, headers: { ...headers, Location: file.source.href } });
    }
    // Generating private media can take time. Recheck before sending the first
    // byte and release the upstream stream if access changed in the meantime.
    const response = await protectedFile(file, signal);
    let allowed = false;
    try {
      allowed = await authorized();
      return allowed ? response : unavailable();
    } finally {
      if (!allowed) await response.body?.cancel();
    }
  } catch {
    return new Response("iGUIDE could not prepare this file. Please try again in a few minutes.", {
      status: 503, headers,
    });
  }
}
