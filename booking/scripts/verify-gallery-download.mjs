import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import sharp from "sharp";

const digest = (data) => createHash("sha256").update(data).digest("hex");

// Supabase returns a mixed gallery with a saved order and one hidden photo.
// Exercise the built HTTP stream, including its last permission check, which
// happens after the route handler has already returned the response.
export async function galleryProbe({ org, actor, bookingId, propertyId, session, json }) {
  const bucket = "pbm-lightroom-private-v1";
  const operator = "00000000-0000-4000-8000-000000000022";
  const photos = await Promise.all(["red", "green", "blue"].map(async (background, i) => {
    const bytes = await sharp({ create: { width: 64, height: 44, channels: 3, background } }).jpeg().toBuffer();
    const asset = digest(background).slice(0, 32);
    const h = digest(asset + "/" + digest(bytes));
    const version = [h.slice(0, 8), h.slice(8, 12), "4" + h.slice(13, 16), "8" + h.slice(17, 20), h.slice(20, 32)].join("-");
    const source = i ? "device" : "fotello";
    const entry = { asset, version, source, receipt: i ? null : digest("mock-receipt") };
    const key = [bucket, "studio", org, operator, propertyId, bookingId, actor, "picks", version + ".jpg"].join("/");
    return { bytes, entry, key };
  }));
  let active = false;
  let viewerChecks = 0;
  const reads = [];
  return {
    respond(request, response, url) {
      if (!active || request.method !== "GET") return false;
      const table = url.pathname.split("/").pop();
      const send = (data) => { json(response, 200, data); return true; };
      if (table === "bookings") {
        assert.equal(url.searchParams.get("id"), "eq." + bookingId);
        assert.equal(url.searchParams.get("organization_id"), "eq." + org);
        if (url.searchParams.get("select") === "id") {
          assert.equal(url.searchParams.get("realtor_media_access"), "eq.download");
          return send({ id: bookingId });
        }
        assert.ok(request.headers.authorization === "Bearer " + session.access_token, "Expected the viewer's own session");
        if (++viewerChecks === 2) assert.deepEqual(reads, [2, 0]);
        return false; // Use the booking fixture shared with the portal checks.
      }
      if (table === "booking_listing_photos")
        return send([{ actor_id: operator, published: photos.map((p) => p.entry) }]);
      if (table === "listing_gallery_layouts")
        return send([{
          photo_order: [2, 1, 0].map((i) => photos[i].entry.asset),
          hidden: [photos[1].entry.asset],
          revision: "00000000-0000-4000-8000-000000000044",
        }]);
      if (url.pathname === "/storage/v1/bucket/" + bucket)
        return send({ id: bucket, public: false, file_size_limit: 33554432, allowed_mime_types: ["image/jpeg"] });
      const i = photos.findIndex((photo) => url.pathname === "/storage/v1/object/" + photo.key);
      if (i < 0) return false;
      reads.push(i);
      response.writeHead(200, { "Content-Type": "image/jpeg" });
      response.end(photos[i].bytes);
      return true;
    },
    async check(context, origin) {
      active = true;
      try {
        const res = await context.request.get(origin + "/api/bookings/" + bookingId + "/iguide-photos?size=gallery");
        assert.equal(res.status(), 200);
        assert.match(res.headers()["content-type"], /application\/zip/);
        const zip = unzipSync(await res.body());
        assert.deepEqual(Object.keys(zip), ["001.jpg", "002.jpg"]);
        assert.deepEqual(Buffer.from(zip["001.jpg"]), photos[2].bytes);
        assert.deepEqual(Buffer.from(zip["002.jpg"]), photos[0].bytes);
        assert.equal(viewerChecks, 2, "Recheck booking access before closing the ZIP");
        assert.deepEqual(reads, [2, 0], "Do not read hidden photos");
      } finally {
        active = false;
      }
    },
  };
}
