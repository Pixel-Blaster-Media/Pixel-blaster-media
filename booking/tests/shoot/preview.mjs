// Run from booking/. Only loopback, synthetic roles and generated images.
// The server has no app credentials, real Supabase transport or email provider.
import http from "node:http";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import sharp from "sharp";
import { samples, plan } from "./samples.mjs";
import { batch, mockImport } from "./ingest.mjs";
import { arrow, tipRadius } from "./arrow.ts";
import { galleryResponse, galleryFiles } from "../../lib/media/gallery-download.ts";
import { transformFinalJpeg } from "../../lib/media/finals/transforms.ts";
import { loadSource } from "../helpers/source-module.mjs";

const root = process.cwd();
const require = createRequire(import.meta.url);
require("tsx/cjs");
const { workflowFixture } = await import(path.resolve("tests/helpers/listing-workflow.mjs"));
const org = randomUUID();
const files = await samples();
const fixturesJpeg = await batch(files);
function shoot(unit, street, name) {
  const f = workflowFixture({ organizationId: org, bookingId: randomUUID(), propertyId: randomUUID() });
  Object.assign(f.booking, {
    unit_number: unit,
    iguide_id: "sample_unit_" + unit,
    iguide_portal_id: "igTest00" + unit,
    services: ["blue_print"],
    allow_staging_requests: false,
  });
  f.booking.properties.street_address = street;
  f.booking.profiles.full_name = name;
  f.booking.profiles.delivery_cc_emails = ["office@example.invalid"];
  const tour = "https://youriguide.com/" + f.booking.iguide_id + "/";
  for (const type of ["virtual_tour", "floor_plan"])
    f.tables.deliverables.push({
      ...f.scopeKeys,
      id: randomUUID(),
      type,
      source: "iguide",
      url: tour,
      ready_at: "2026-01-01",
      metadata: {
        alias: f.booking.iguide_id,
        portal_id: f.booking.iguide_portal_id,
        asset_manifest: "1",
        unbranded_url: tour + "unbranded",
        pdf_imperial: tour + "doc/floorplan_imperial.pdf",
      },
    });
  f.state.items = files.map(() => ({ id: randomUUID() }));
  f.readBooking = loadSource("lib/booking/delivery-reader.ts", {
    "@/lib/supabase/server": { getServerSupabase: async () => f.db },
    "@/lib/media/finals/manifest": require("../../lib/media/finals/manifest.ts"),
  }).deliveryBooking;
  f.marked = new Map();
  f.ingest = mockImport(fixturesJpeg, f.booking.id);
  return f;
}
const [a, b] = [shoot("3", "44 Sample Road", "Alex Morgan"), shoot("30", "44 Sample Road", "Taylor Park")];
const viewOnly = shoot("31", "44 Sample Road", "Sam Lee");
viewOnly.booking.realtor_media_access = "view";
const proofs = await Promise.all(
  files.map((file) => sharp(file).autoOrient().resize({ width: 600 }).jpeg().toBuffer()),
);
const fixtures = [a, b, viewOnly];
const port = Number(process.env.SHOOT_PORT || 8767);
const origin = "http://127.0.0.1:" + port;
const config = require(path.resolve("tailwind.config.ts")).default;
config.content.push(import.meta.dirname + "/**/*.{jsx,tsx}");
const css = (
  await require("postcss")([require("tailwindcss")(config), require("autoprefixer")]).process(
    ["globals.css", "precision-skin.css", "admin/studio-workspace.css"]
      .map((file) => fs.readFileSync("app/" + file, "utf8"))
      .join("\n"),
    { from: root + "/app/globals.css" },
  )
).css;
const bundle = await build({
  entryPoints: [import.meta.dirname + "/client.jsx"],
  bundle: true,
  write: false,
  platform: "browser",
  format: "esm",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  alias: { "@": root },
  plugins: [
    {
      name: "fixture-actions",
      setup(builder) {
        builder.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "local-navigation" }));
        builder.onLoad({ filter: /.*/, namespace: "local-navigation" }, () => ({
          contents: "export default 'a'",
        }));
        builder.onResolve({ filter: /^\.\/actions$|^next\/navigation$|iguide-photo-keys$/ }, (args) => ({
          path: args.path,
          namespace: "fixture",
        }));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: `
      export const useRouter=()=>({refresh(){}});
      export function keyedPhotos(items){
        if(items.length) throw Error("The test gallery only uses synthetic Pixel finals");
        return [];
      }
      export function listingPhotos(_bookingId, media, edits=[]){
        if(edits.length) throw Error("Use the Lightroom workflow fixture for edits");
        return {photos:keyedPhotos(media.photos), previewOnly:media.previewOnly};
      }
      function send(action,args){return fetch("/test-action",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action,args})}).then(r=>r.json())}
      export const sendDeliveryReadyEmail=(...args)=>send("sendDeliveryReadyEmail",args);
      export const sendTestDeliveryEmail=(...args)=>send("sendTestDeliveryEmail",args);
      export const manageScheduledDelivery=()=>{throw Error("No real scheduler")};
      export const importIGuidePhotos=()=>{throw Error("No iGUIDE gallery in this fixture")};
    `,
        }));
      },
    },
  ],
});
const client = bundle.outputFiles[0].contents;
function asViewer(f, role) {
  if (role === "studio" || role === "preview") return { ...f.admin, role: "admin" };
  if (role === "view") return { userId: viewOnly.owner, organizationId: org, role: "realtor" };
  if (role === "realtor" || role === "other")
    return { userId: role === "other" ? b.owner : a.owner, organizationId: org, role: "realtor" };
}
async function body(req) {
  if (
    req.method !== "POST" ||
    req.headers.origin !== origin ||
    req.headers["content-type"] !== "application/json"
  )
    throw Error();
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 4096) throw Error();
  }
  return JSON.parse(data);
}
const server = http.createServer(async (req, res) => {
  const end = (status, type, data) => {
    res.setHeader("Content-Type", type);
    res.statusCode = status;
    res.end(data);
  };
  const json = (value, status = 200) => end(status, "application/json", JSON.stringify(value));
  const deny = () => json({ error: "Listing unavailable." }, 403);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'",
  );
  if (req.headers.host !== "127.0.0.1:" + port) return deny();
  try {
    const url = new URL(req.url, origin),
      q = url.searchParams,
      p = url.pathname;
    if (p === "/bundle.js") return end(200, "text/javascript", client);
    if (p === "/styles.css") return end(200, "text/css", css);
    // The comparison checkout still uses the standard worker.
    if (p === "/pdfjs-dist/build/pdf.worker.min.mjs" || p === "/pdfjs-dist/legacy/build/pdf.worker.min.mjs")
      return end(
        200,
        "text/javascript",
        fs.readFileSync(require.resolve(p.slice(1))),
      );
    if (p === "/favicon.ico") return end(204, "image/png", "");
    let role = req.headers.cookie?.match(/(?:^|; )sample=(\w+)/)?.[1];
    const home = {
      "/": "studio",
      "/studio": "studio",
      "/realtor": "realtor",
      "/other": "other",
      "/view": "view",
    }[p];
    if (home && req.method === "GET") {
      role = home;
      res.setHeader("Set-Cookie", "sample=" + role + "; Path=/; HttpOnly; SameSite=Strict");
    }
    const f =
      fixtures.find(
        (x) =>
          p.includes("/" + x.booking.id + "/") ||
          p.endsWith("/" + x.booking.id) ||
          q.get("booking") === x.booking.id,
      ) ?? (role === "other" ? b : role === "view" ? viewOnly : a);
    const id = f.booking.id,
      property = f.booking.property_id;
    const viewer = asViewer(f, role);
    if (!viewer || !(await f.readBooking(viewer, id))) return deny();
    const studio = role === "studio";
    if (studio && /^\/fixture\/\d+$/.test(p)) {
      const image = fixturesJpeg[Number(p.split("/").pop())];
      return image ? end(200, "image/jpeg", image) : deny();
    }
    if (studio && p.startsWith("/put/") && req.method === "PUT" && req.headers.origin === origin) {
      return (await f.ingest.put(p.slice(5), req)) ? json({ ok: true }) : deny();
    }
    const index = f.state.items.findIndex((item) => item.id === q.get("image"));
    if (p === "/api/photo-finals/" + id) {
      if (index >= 0) return end(200, "image/jpeg", (f === viewOnly ? proofs : files)[index]);
      const pkg = f.state.packages.find((x) => x.id === q.get("download"));
      if (pkg && f.booking.realtor_media_access === "download") {
        const mls = pkg.package_type === "mls_zip";
        const source = f.state.items.map(({ id }, i) => ({
          id,
          load: async (signal) =>
            mls ? (await transformFinalJpeg(files[i], "mls", { signal })).bytes : files[i],
        }));
        const result = await galleryResponse({
          files: galleryFiles(source, { order: [], hidden: [], revision: null }),
          archive: mls ? "photos-mls-provisional.zip" : "photos-full-resolution.zip",
          single: false,
          signal: new AbortController().signal,
          verify: async () => {
            if (!(await f.readBooking(viewer, id))) throw Error();
          },
        });
        res.setHeader("Content-Disposition", result.headers.get("content-disposition"));
        return end(result.status, "application/zip", Buffer.from(await result.arrayBuffer()));
      }
      if (studio && req.method === "GET") return json(f.ingest.status());
      if (studio && req.headers["x-finals-identity"] === id) {
        const response = await f.ingest.post(await body(req));
        return response ? json(response) : deny();
      }
      return deny();
    }
    if (p === "/api/bookings/" + id + "/photo-layout") return json({ order: [], hidden: [], revision: null });
    if (p === "/api/bookings/" + id + "/workspace") {
      const input = req.method === "GET" ? undefined : await body(req);
      if (input?.action === "event") return json({ ok: true });
      if (q.get("gallery") !== f.release) return deny();
      // The fixture has a single mutable auth double. Serialize its role
      // changes so two tabs cannot change an in-flight request's actor.
      const previous = f.feedbackQueue ?? Promise.resolve();
      const action = previous.then(async () => {
        const profile = f.auth.profile;
        try {
          f.auth.profile = viewer;
          return await f.route(url.search, input);
        } finally {
          f.auth.profile = profile;
        }
      });
      f.feedbackQueue = action.then(
        () => {},
        () => {},
      );
      const response = await action;
      return json(await response.json(), response.status);
    }
    if (p === "/api/portal/photo-studio/" + property + "/copies") return json({ copies: [] });
    if (p === "/api/portal/photo-studio/" + property + "/requests") return json({ requests: [] });
    if (
      f !== viewOnly &&
      p === "/api/iguide/download" &&
      q.get("url") === "https://youriguide.com/" + f.booking.iguide_id + "/doc/floorplan_imperial.pdf"
    )
      return end(200, "application/pdf", plan());
    if (p === "/provider/tour/" + id)
      return end(
        q.has("locked") ? 403 : 200,
        "text/plain",
        q.has("locked")
          ? "Mock tour locked. Other files remain available."
          : "Mock iGUIDE tour for unit " + f.booking.unit_number,
      );
    if (p === "/test-action" && studio) {
      const { action, args } = await body(req);
      if (!["sendTestDeliveryEmail", "sendDeliveryReadyEmail"].includes(action) || args[0] !== id)
        return deny();
      await new Promise((resolve) => setTimeout(resolve, 250));
      const result = await f.api[action](...args);
      return json({
        ...result,
        message: result.ok ? "Mock mail accepted. No external email sent." : result.message,
      });
    }
    if (p.startsWith("/markup/" + id + "/") && studio) {
      const source = p.split("/").pop();
      const i = f.state.items.findIndex((item) => item.id === source);
      const { action, x, y } = await body(req);
      if (i < 0 || !f.state.complete || !["save", "add"].includes(action)) return deny();
      const { width, height } = (await sharp(files[i]).metadata()).autoOrient;
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= width || y < 0 || y >= height)
        return deny();
      const key = source + "-" + x + "-" + y;
      const link = "/marked/" + id + "/" + key + ".jpg";
      if (action === "save" && !f.marked.has(link)) {
        if (f.marked.size >= 12) return json({ error: "Preview full" }, 409);
        const v = arrow({ x, y }, width, height);
        const svg = Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><polygon points="${v.points}" fill="${v.stroke}" stroke="${v.stroke}" stroke-width="${v.strokeWidth}" stroke-linejoin="round"/><polygon points="${v.points}" fill="${v.fill}"/><circle cx="${x}" cy="${y}" r="${tipRadius}" fill="${v.fill}"/></svg>`,
        );
        const jpg = await sharp(files[i], { limitInputPixels: 24e6 })
          .autoOrient()
          .composite([{ input: svg }])
          .jpeg({ quality: 98, chromaSubsampling: "4:4:4" })
          .toBuffer();
        if (!f.marked.has(link)) f.marked.set(link, { jpg, shared: false });
      }
      const copy = f.marked.get(link);
      if (!copy) return deny();
      if (action === "add") copy.shared = true;
      return json({ url: link, shared: copy.shared });
    }
    if (p.startsWith("/marked/")) {
      const copy = f.marked.get(p);
      if (
        !copy ||
        !f.state.complete ||
        (!studio && (!copy.shared || f.booking.realtor_media_access !== "download"))
      )
        return deny();
      return end(200, "image/jpeg", copy.jpg);
    }
    const preview = p === "/admin/bookings/" + id + "/preview" && studio;
    if (
      !home &&
      !preview &&
      !(p === "/admin/bookings/" + id && studio) &&
      !(p === "/portal/" + property && q.get("booking") === id)
    )
      return deny();
    const { review, assets, photos, job } = await f.read();
    if (f === viewOnly)
      Object.assign(
        assets,
        require("../../lib/booking/realtor-media.ts").realtorMedia(f.tables.deliverables, f.booking, [], null),
      );
    const screen = q.get("tab"),
      scenario = q.get("case");
    assets.embed = null;
    assets.tours = assets.tours.map((t) => ({
      ...t,
      url: "/provider/tour/" + id + (scenario === "locked" ? "?locked" : ""),
    }));
    const items = photos.items;
    if (scenario === "expired") {
      items[0].url = "/expired.jpg";
      if (review.galleries?.[0]) review.galleries[0].items[0].url = "/expired.jpg";
    }
    if (scenario === "partial") assets.tours = [];
    if (scenario === "empty") {
      assets.tours = [];
      assets.pdfs = [];
      items.length = 0;
      assets.downloads = [];
    }
    const data = {
      bookingId: id,
      propertyId: property,
      releaseId: f.release,
      items,
      address: "Unit " + f.booking.unit_number + " · " + f.booking.properties.street_address,
      location: "Burlington ON",
      media: assets,
      role: preview ? "preview" : role,
      screen,
      tab: screen,
      copies: [...f.marked].filter(([, v]) => v.shared).map(([url]) => url),
      ...(studio && !preview ? { review, job } : {}),
    };
    return end(
      200,
      "text/html",
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Booking · Synthetic review</title><link rel="stylesheet" href="/styles.css"></head>
      <body><div data-pixel-default-palette="true" class="pixel-app-skin realtor-theme ${studio && !preview ? "studio-workspace admin-earth" : "portal-layout"}">
      <div style="max-width:960px;margin:auto;padding:16px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
      <strong>Pixel Blaster Media</strong><span style="font-size:12px">Local test · ${data.role}</span></div>
      <div id="root"></div></div></div>
      <script>window.sample=${JSON.stringify(data).replaceAll("<", "\\u003c")}</script><script type="module" src="/bundle.js"></script></body></html>`,
    );
  } catch (error) {
    console.error(error.name, error.message.slice(0, 140));
    json({ error: "Test data unavailable" }, 500);
  }
});
server.listen(port, "127.0.0.1", () => console.log("Synthetic Booking review " + origin));
