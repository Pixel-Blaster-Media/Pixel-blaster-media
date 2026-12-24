import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createRequire } from "node:module";
import { loadSource } from "./helpers/source-module.mjs";
import { bundledShoot } from "./helpers/listing-workflow.mjs";
import * as models from "../lib/booking/videos.ts";

const require = createRequire(import.meta.url);
require("tsx/cjs");
const {
  videoItems,
  videoProvider,
  videoEmbedCode,
  dropboxFileTitle,
  dropboxLink,
  publicVideoEmbed,
  publishedVideos,
  privateVideo,
  sharedVideo,
} = models;
const booking = randomUUID(),
  owner = randomUUID(),
  property = randomUUID(),
  operator = randomUUID(),
  movie = randomUUID(),
  key = randomUUID();
const org = "00000000-0000-0000-0000-000000000001";
const uid = "a".repeat(32);
const clip = (url, metadata = {}) => ({
  id: randomUUID(),
  type: "video",
  source: "manual",
  url,
  metadata,
});
const hosted = {
  ...clip(privateVideo(booking, movie), {
    delivery_label: "Twilight",
    video_source: "stream",
    video_main: true,
    video_width: 1080,
    video_height: 1920,
    video_seconds: 125,
    video_share: key,
    video_website: true,
  }),
  id: movie,
};
const drop = "https://www.dropbox.com/scl/fi/abc/house.MP4?rlkey=abc&dl=0";
const directDrop =
  "https://dl.dropboxusercontent.com/scl/fi/abc/house.MP4?rlkey=abc&dl=1";
const yt = "https://youtu.be/AbCd-12345_?si=42";
const folder = "https://www.dropbox.com/scl/fo/abc/def?rlkey=123";

test("Dropbox downloads preserve sharing keys and use one download flag, separate from playback", () => {
  const file = "https://dropbox.com/scl/fi/a/Walkthrough_v2%20HD.mov";
  const url = file + "?rlkey=abc%2Bdef&st=xyz&raw=1&dl=0&dl=1#preview";
  const direct =
    "https://dl.dropboxusercontent.com/scl/fi/a/Walkthrough_v2%20HD.mov?rlkey=abc%2Bdef&st=xyz&dl=1";
  assert.equal(dropboxLink(url).downloadUrl, direct);
  assert.equal(dropboxLink(direct).downloadUrl, direct);
  assert.equal(dropboxLink(direct).preview, undefined);
  assert.equal(dropboxFileTitle(url), "Walkthrough v2 HD");
  assert.equal(dropboxFileTitle(folder), "");
  assert.equal(dropboxFileTitle("https://dropbox.com/s/id/%bad.mp4"), "");
  assert.equal(dropboxLink(folder).downloadUrl, folder + "&dl=1");
  assert.equal(
    dropboxLink("https://www.dropbox.com/s/abc/film.mp4").downloadUrl,
    "https://dl.dropboxusercontent.com/s/abc/film.mp4?dl=1",
  );
  const legacyFolder = "https://www.dropbox.com/sh/abc/def";
  assert.equal(dropboxLink(legacyFolder).downloadUrl, legacyFolder + "?dl=1");
  for (const bad of [
    "https://www.dropbox.com/home/Videos",
    "https://www.dropbox.com.invalid/scl/fi/a/film.mp4",
    "https://dl.dropboxusercontent.com.invalid/scl/fi/a/film.mp4",
    "https://dl.dropboxusercontent.com/scl/fo/a/folder",
    "https://dl.dropboxusercontent.com/private/file.mp4",
    "https://user@dropbox.com/s/abc/film.mp4",
    "http://dropbox.com/s/abc/film.mp4",
  ]) {
    assert.equal(dropboxLink(bad), undefined);
    assert.equal(dropboxFileTitle(bad), "");
  }
});

test("derive player URLs only from exact providers, keep unlisted Vimeo privacy codes and escape the embed title", () => {
  for (const url of [
    yt,
    "https://m.youtube.com/watch?v=AbCd-12345_",
    "https://www.youtube.com/shorts/AbCd-12345_",
    "https://youtube.com/live/AbCd-12345_",
  ]) {
    assert.equal(
      videoProvider(url).embed,
      "https://www.youtube-nocookie.com/embed/AbCd-12345_",
    );
  }
  for (const url of [
    "https://vimeo.com/123456789/123456aa",
    "https://player.vimeo.com/video/123456789?h=123456aa",
  ]) {
    assert.equal(
      videoProvider(url).embed,
      "https://player.vimeo.com/video/123456789?h=123456aa",
    );
  }
  for (const url of [
    "https://youtube.com.example.org/watch?v=AbCd-12345_",
    "https://www.exampleyoutube.com/embed/AbCd-12345_",
    "https://user:pass@youtube.com/watch?v=AbCd-12345_",
    'https://youtu.be/AbCd-12345_#"',
    "https://youtu.be:9000/AbCd-12345_",
    "https://youtu.be/invalid",
    "http://vimeo.com/12345678",
    "<iframe src='https://vimeo.com/12345678'>",
    "https://vimeo.com/123/??h=<script>",
    "https://youtube.com/watch?v=..%2F..%2Flanding",
    "https://vimeo.com/123?h=..%26evil",
    "javascript:alert(1)",
  ])
    assert.equal(videoProvider(url), undefined, url);
  const code = videoEmbedCode(
    videoItems(
      [clip(yt, { delivery_label: '"><img src=x onerror=1>' })],
      booking,
      true,
    )[0],
  );
  assert.match(code, /&quot;&gt;&lt;img/);
  assert.doesNotMatch(code, /<img|si=42/);
  assert.equal(publicVideoEmbed(sharedVideo(key) + "?other=true"), null);
  assert.equal(
    publicVideoEmbed(sharedVideo(key)),
    sharedVideo(key) + "?embed=1",
  );
});

test("one film can have an in-page Dropbox preview and a download, never a view-only source or public embed", () => {
  assert.equal(
    dropboxLink(drop).preview,
    "https://www.dropbox.com/scl/fi/abc/house.MP4?rlkey=abc&raw=1",
  );
  assert.equal(dropboxLink(folder).preview, undefined);
  assert.equal(dropboxLink(directDrop).preview, dropboxLink(drop).preview);
  assert.equal(
    dropboxLink("https://dropbox.com.example.org/scl/fi/id/film.mp4"),
    undefined,
  );
  const records = [
    clip(drop, {
      video_source: "dropbox",
      video_download: true,
      delivery_kind: "streaming",
      video_website: true,
    }),
    clip(folder),
    clip("https://example.invalid/film.mp4", {
      video_source: "link",
      delivery_kind: "streaming",
    }),
  ];
  const items = videoItems(records, booking, true);
  assert.equal(items.length, 3);
  assert.ok(items[0].streaming && items[0].download && items[0].preview);
  assert.equal(items[0].url, drop);
  assert.equal(items[0].downloadUrl, directDrop);
  assert.equal(videoEmbedCode(items[0]), "");
  assert.ok(items[1].download && !items[1].streaming);
  assert.equal(items[1].downloadUrl, folder + "&dl=1");
  assert.equal(items[2].downloadUrl, undefined);
  assert.ok(items[2].streaming && !items[2].embed);
  assert.deepEqual(videoItems(records, booking, false), []);
  assert.deepEqual(publishedVideos(records, booking, true), []);
});

test("one delivery email has two clickable Dropbox titles and matching plain-text downloads", async () => {
  const f = bundledShoot();
  f.booking.services = ["ultimate"];
  const carousel = "https://www.dropbox.com/scl/fi/c/Carousel.m4v?rlkey=car&st=abc";
  const walkthrough = "https://dropbox.com/scl/fi/w/Walkthrough.m4v?rlkey=walk&raw=1&dl=0";
  const carouselDownload =
    "https://dl.dropboxusercontent.com/scl/fi/c/Carousel.m4v?rlkey=car&st=abc&dl=1";
  const walkthroughDownload =
    "https://dl.dropboxusercontent.com/scl/fi/w/Walkthrough.m4v?rlkey=walk&dl=1";
  const video = f.tables.deliverables.find((row) => row.type === "video");
  video.url = carousel;
  video.metadata = {
    delivery_label: "Carousel",
    video_source: "dropbox",
    delivery_kind: "download",
    video_download: true,
  };
  f.tables.deliverables.push({
    ...video,
    ...clip(walkthrough, {
      ...video.metadata,
      delivery_label: "Walkthrough & tour",
    }),
  });
  const { review } = await f.read();
  assert.deepEqual(review.videoTitles, ["Carousel", "Walkthrough & tour"]);
  assert.equal(review.partial, false);
  assert.equal(f.sent.length, 0);
  const result = await f.approve();
  assert.ok(result.ok, result.error);
  assert.equal(f.sent.length, 1);
  const { html, text } = f.sent[0];
  const headings = [...html.matchAll(/<h3[^>]*>([^<]+)<\/h3>/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(headings.slice(0, 4), [
    "Photos",
    "Video downloads",
    "Virtual tour",
    "Floor plans and PDFs",
  ]);
  const labels = text.split("\n\n").map((block) => block.split("\n")[0]);
  const lastPhoto = labels.indexOf("MLS-size photos (ZIP)");
  assert.deepEqual(labels.slice(lastPhoto, lastPhoto + 4), [
    "MLS-size photos (ZIP)",
    "Carousel",
    "Walkthrough & tour",
    "Branded tour",
  ]);
  assert.deepEqual(
    [
      ...html.matchAll(
        /<a href="(https:\/\/dl\.dropboxusercontent\.com\/[^"]+)"[^>]*>([^<]+)<\/a>/g,
      ),
    ].map(([, url, title]) => [url.replaceAll("&amp;", "&"), title]),
    [
      [carouselDownload, "Carousel"],
      [walkthroughDownload, "Walkthrough &amp; tour"],
    ],
  );
  assert.ok(text.includes("Carousel\n" + carouselDownload));
  assert.ok(text.includes("Walkthrough & tour\n" + walkthroughDownload));
  assert.doesNotMatch(html + text, /raw=1|dl=0|https:\/\/(?:www\.)?dropbox\.com\//);
});

function downloadRoute(env, fetch) {
  const links = loadSource(
    "lib/booking/dropbox-download.ts",
    { "node:crypto": require("node:crypto"), "./videos": models },
    { process: { env }, fetch, AbortSignal },
  );
  const route = loadSource(
    "app/api/video-download/[token]/route.ts",
    { "@/lib/booking/dropbox-download": links },
    { Response },
  );
  return {
    link: links.videoDownloadLink,
    open: (url) => route.GET(new Request(url), {
      params: Promise.resolve({ token: new URL(url).pathname.split("/").at(-1) }),
    }),
  };
}

test("each emailed iPhone video link resolves a fresh binary attachment without proxying the file", async () => {
  const f = bundledShoot();
  f.env.BOOKING_MANAGE_SECRET = randomUUID();
  f.booking.services = ["ultimate"];
  const video = f.tables.deliverables.find((row) => row.type === "video");
  f.tables.deliverables.splice(f.tables.deliverables.indexOf(video), 1);
  const titles = ["Carousel", "Walkthrough"];
  for (const title of titles) {
    f.tables.deliverables.push({
      ...video,
      ...clip(`https://www.dropbox.com/scl/fi/${title}/clip.m4v?rlkey=${title}&dl=0`, {
        delivery_label: title, video_source: "dropbox", delivery_kind: "download", video_download: true,
      }),
    });
  }
  assert.ok((await f.approve()).ok);
  const { html, text } = f.sent[0];
  const links = [...html.matchAll(/href="(https:\/\/example\.invalid\/api\/video-download\/[\w-]+)"[^>]*>([^<]+)/g)];
  assert.deepEqual(links.map(m => m[2]), titles);
  assert.doesNotMatch(html + text, /dropbox\.com|dropboxusercontent\.com|rlkey=/);
  const calls = [];
  const { open } = downloadRoute(f.env, async (url, options) => {
    calls.push({ url: url.href, options });
    return Response.redirect("https://files.dl.dropboxusercontent.com/cd/" + calls.length);
  });
  for (const [, url, title] of links) {
    assert.ok(text.includes(title + "\n" + url));
    for (let i = 0; i < 2; i++) {
      const response = await open(url);
      assert.equal(response.status, 302);
      assert.equal(response.body, null);
      assert.equal(response.headers.get("location"), "https://files.dl.dropboxusercontent.com/cd/" + calls.length);
      assert.equal(response.headers.get("referrer-policy"), "no-referrer");
      assert.match(response.headers.get("cache-control"), /no-store/);
      const call = calls.at(-1);
      assert.equal(call.url, `https://www.dropbox.com/scl/fi/${title}/clip.m4v?rlkey=${title}&dl=1`);
      assert.equal(call.options.method, "HEAD");
      assert.equal(call.options.redirect, "manual");
      assert.equal(call.options.cache, "no-store");
    }
  }
  assert.equal(calls.length, 4);
});

test("Dropbox handoff rejects altered links and never follows an untrusted redirect", async () => {
  const env = { SUPABASE_SERVICE_ROLE_KEY: randomUUID() };
  const calls = [];
  let location;
  const { link, open } = downloadRoute(env, async (url) => {
    calls.push(url);
    if (!location) throw Error("timeout");
    return Response.redirect(location);
  });
  const [item, zip] = videoItems([clip(drop), clip(folder)], booking, true);
  assert.equal(link({ ...item, download: false }), undefined);
  assert.equal(link(zip), folder + "&dl=1");
  const path = link(item);
  assert.match(path, /^\/api\/video-download\/[\w-]+$/);
  const url = "https://example.invalid" + path;
  for (const bad of [url + "a", url.slice(0, -9), "https://example.invalid/api/video-download/missing"]) {
    assert.equal((await open(bad)).status, 404);
  }
  assert.equal(calls.length, 0);
  for (location of [
    undefined,
    "https://files.dl.dropboxusercontent.com.invalid/file",
    "http://files.dl.dropboxusercontent.com/file",
    "https://files.dl.dropboxusercontent.com:444/file",
    "https://user@files.dl.dropboxusercontent.com/file",
  ]) {
    assert.equal((await open(url)).headers.get("location"), directDrop);
  }
  assert.equal(calls.length, 5);
  env.SUPABASE_SERVICE_ROLE_KEY = randomUUID();
  assert.equal((await open(url)).status, 404);
  assert.equal(calls.length, 5);
});

test("a Dropbox player only has a direct email link when download was selected", async () => {
  for (const download of [false, true]) {
    const f = bundledShoot();
    f.tables.deliverables.push({
      ...f.scopeKeys,
      ...clip(drop, {
        video_source: "dropbox",
        delivery_kind: "streaming",
        delivery_label: "Watch",
        video_download: download,
      }),
      ready_at: "2026",
    });
    const { assets } = await f.read();
    const player = assets.videos.find((video) => video.url === drop);
    assert.equal(player.download, download);
    assert.match(player.preview, /raw=1$/);
    assert.equal(
      player.downloadUrl,
      download ? directDrop : undefined,
    );
    const result = await f.approve();
    assert.ok(result.ok, result.error);
    assert.ok(
      f.sent[0].text.includes(
        "Watch\n" + (download ? directDrop : drop),
      ),
    );
    assert.ok(f.sent[0].text.includes("https://example.invalid/reel"));
    assert.doesNotMatch(f.sent[0].html, /raw=1/);
  }
});

test("published listings only include explicitly released hosted video from the same booking, preserving legacy links", () => {
  const external = clip(yt, { video_source: "youtube", video_website: false });
  const legacy = clip("https://vimeo.com/123456789");
  const source = [external, legacy, hosted];
  const items = videoItems(source, booking, true);
  assert.equal(items[0].id, movie);
  const code = videoEmbedCode(items[0]);
  assert.ok(
    code.includes("aspect-ratio:1080/1920") &&
      code.includes(key) &&
      !code.includes(booking) &&
      !code.includes(movie),
  );
  assert.ok(!JSON.stringify(videoItems(source, booking, false)).includes(key));
  assert.deepEqual(
    publishedVideos(source, booking, true).map((t) => t.url),
    [sharedVideo(key), legacy.url],
  );
  for (const [id, release] of [
    [null, true],
    [randomUUID(), true],
    [booking, false],
  ]) {
    assert.deepEqual(
      publishedVideos(source, id, release).map((t) => t.url),
      [legacy.url],
    );
  }
  assert.deepEqual(
    publishedVideos(
      [{ ...hosted, metadata: { ...hosted.metadata, video_share: null } }],
      booking,
      true,
    ),
    [],
  );
  assert.deepEqual(
    publishedVideos(
      [{ ...hosted, metadata: { ...hosted.metadata, video_website: false } }],
      booking,
      true,
    ),
    [],
  );
  assert.deepEqual(
    videoItems(
      [{ ...hosted, url: "https://example.invalid/replaced" }],
      booking,
      true,
    ),
    [],
  );
  assert.deepEqual(
    videoItems([{ ...hosted, source: "fotello" }], booking, true),
    [],
  );
});

test("reviewed email uses the main film first, keeps private films behind sign-in and never sends a provider capability", async () => {
  const f = bundledShoot();
  f.booking.services = ["ultimate"];
  const video = {
    ...f.scopeKeys,
    ...hosted,
    ready_at: "2026",
    url: privateVideo(f.booking.id, movie),
  };
  const second = {
    ...video,
    id: randomUUID(),
    metadata: {
      ...video.metadata,
      video_main: false,
      video_share: null,
      delivery_label: "Evening <edit>",
    },
  };
  second.url = privateVideo(f.booking.id, second.id);
  f.tables.deliverables.push(video, second, {
    ...video,
    id: randomUUID(),
    ready_at: null,
    url: "https://example.invalid/processing",
  });
  assert.equal((await f.read()).review.contents.videos, 3);
  assert.equal(f.sent.length, 0);
  const result = await f.approve();
  assert.ok(result.ok, result.error);
  assert.equal(f.sent.length, 1);
  const { html } = f.sent[0];
  assert.ok(
    html.includes(sharedVideo(key)) &&
      html.includes(second.url) &&
      !html.includes(video.url),
  );
  assert.ok(
    html.indexOf(sharedVideo(key)) <
      html.indexOf("https://example.invalid/reel"),
  );
  assert.match(html, /Evening &lt;edit&gt;/);
  assert.doesNotMatch(
    html,
    /videodelivery|cloudflarestream|example.invalid\/processing|iframe/,
  );
});

const globals = { Request, Response, AbortSignal, TextDecoder, TextEncoder };
const policy = require("../lib/booking/catalog-upload-policy.ts");

function provider() {
  const calls = [];
  const expiry = new Date(Date.now() + 3600000).toISOString();
  const data = {
    uid,
    creator: movie,
    meta: { bookingUploadId: movie },
    requireSignedURLs: true,
    uploadExpiry: expiry,
    maxDurationSeconds: 1200,
    status: { state: "pendingupload" },
    input: { width: 1920, height: 1080 },
    duration: 30.1,
  };
  const api = loadSource(
    "lib/booking/video-stream.ts",
    {
      "./videos": models,
      "./catalog-upload-policy": policy,
      "./catalog-examples-core": {
        loadStreamConfig: () => ({
          apiToken: "private-credential",
          accountId: "a".repeat(32),
        }),
        toStreamEmbedUrl: (id) =>
          "https://customer-fixture.cloudflarestream.com/" + id + "/iframe",
      },
    },
    {
      ...globals,
      fetch: async (url, init) => {
        calls.push({ url, init });
        assert.equal(init.redirect, "error");
        assert.equal(init.cache, "no-store");
        if (url.endsWith("direct_user=true"))
          return new Response(null, {
            status: 201,
            headers: {
              "stream-media-id": uid,
              location: "https://upload.videodelivery.net/fixture",
            },
          });
        if (init.method === "DELETE")
          return new Response(null, { status: 204 });
        return Response.json({
          success: true,
          result: url.endsWith("/token")
            ? { token: "test.private.token" }
            : data,
        });
      },
    },
  );
  return { api, expiry, data, calls };
}

test("TUS reservations are private from creation, fail closed on drift and require completed signed media", async () => {
  const { api, expiry, data, calls } = provider();
  const prepared = await api.reserveStream(movie, 123, expiry);
  assert.equal(prepared.uid, uid);
  assert.equal(calls[0].init.headers["Upload-Creator"], movie);
  assert.match(calls[0].init.headers["Upload-Metadata"], /,requiresignedurls$/);
  assert.equal(calls[0].init.headers["Upload-Length"], "123");
  await api.verifyReservation(movie, uid, expiry);
  for (const [field, value] of Object.entries({
    requireSignedURLs: false,
    maxDurationSeconds: 3000,
    uid: "b".repeat(32),
    uploadExpiry: "",
    meta: {},
    creator: randomUUID(),
  })) {
    const old = data[field];
    data[field] = value;
    await assert.rejects(api.verifyReservation(movie, uid, expiry));
    data[field] = old;
  }
  assert.equal((await api.streamStatus(movie, uid)).status, "waiting");
  data.status.state = "inprogress";
  assert.equal((await api.streamStatus(movie, uid)).status, "processing");
  data.status.state = "ready";
  assert.equal((await api.streamStatus(movie, uid)).status, "processing");
  data.readyToStream = true;
  assert.equal((await api.streamStatus(movie, uid)).seconds, 31);
  for (const [field, value] of Object.entries({
    requireSignedURLs: false,
    duration: 1201,
    input: { width: -1, height: 1 },
    status: { state: "error" },
  })) {
    const old = data[field];
    data[field] = value;
    assert.equal((await api.streamStatus(movie, uid)).status, "failed");
    data[field] = old;
  }
  assert.equal(
    await api.playerLocation(uid),
    "https://customer-fixture.cloudflarestream.com/test.private.token/iframe?preload=none",
  );
  await assert.rejects(api.removeStream(randomUUID(), uid));
  assert.ok(!calls.some((c) => c.init.method === "DELETE"));
  await api.removeStream(movie, uid);
  assert.equal(calls.at(-1).init.method, "DELETE");
});

// Supabase test double that applies every requested filter, including explicit
// tenant/booking/owner relationships, and projects only selected fields.
function fixture() {
  const scope = {
    organization_id: org,
    booking_id: booking,
    owner_id: owner,
    property_id: property,
  };
  const video = {
    ...scope,
    id: movie,
    actor_id: operator,
    share_id: key,
    stream_uid: uid,
    state: "ready",
    title: "Tour",
    size_bytes: 32,
    expires_at: new Date(Date.now() + 3600000).toISOString(),
  };
  const tables = {
    booking_video_uploads: [video],
    properties: [{ id: property, owner_id: owner, organization_id: org }],
    bookings: [
      {
        ...scope,
        id: booking,
        status: "editing",
        realtor_media_access: "download",
      },
    ],
    deliverables: [
      {
        ...scope,
        ...hosted,
        metadata: { ...hosted.metadata },
        ready_at: "now",
        external_id: "booking-video:" + movie,
      },
    ],
  };
  const calls = [];
  const service = {
    from(table) {
      let rows = tables[table],
        select,
        patch,
        remove;
      function project() {
        if (remove)
          tables[table] = tables[table].filter((row) => !rows.includes(row));
        if (patch) for (const row of rows) Object.assign(row, patch);
        return select
          ? rows.map((row) =>
              Object.fromEntries(select.split(",").map((k) => [k, row[k]])),
            )
          : rows;
      }
      return {
        match(where) {
          rows = rows.filter((row) =>
            Object.entries(where).every(([k, v]) => row[k] === v),
          );
          return this;
        },
        neq(k, v) {
          rows = rows.filter((row) => row[k] !== v);
          return this;
        },
        gt(k, v) {
          rows = rows.filter((row) => row[k] > v);
          return this;
        },
        not(k, op, v) {
          assert.equal(op, "is");
          return this.neq(k, v);
        },
        order() {
          return this;
        },
        limit(n) {
          rows = rows.slice(0, n);
          return this;
        },
        update(change) {
          patch = change;
          return this;
        },
        delete() {
          remove = true;
          return this;
        },
        select(cols) {
          select = cols;
          return this;
        },
        async maybeSingle() {
          return { data: project()[0] ?? null };
        },
        then(resolve) {
          resolve({ data: project() });
        },
      };
    },
    async rpc(name, args) {
      assert.equal(name, "manage_booking_video");
      calls.push(args);
      if (args.p_action === "reserve") return { data: movie };
      if (args.p_action === "remove") {
        video.state = "removing";
        video.share_id = null;
        return { data: "removing" };
      }
      return { data: "ok" };
    },
  };
  return { scope, video, tables, calls, service };
}

test("only a current private or public grant can mint a no-store player, including after withdrawal and reassignment", async () => {
  const { video, tables, service } = fixture();
  let count = 0,
    allowed = true;
  const profile = { userId: owner, role: "realtor", organizationId: org };
  const { videoResponse } = loadSource(
    "lib/booking/video-access.ts",
    {
      "@/lib/auth/current-user": {
        getCurrentUserResult: async () => ({ kind: "active", profile }),
      },
      "@/lib/auth/require-admin": {
        requireAdmin: async () => {
          throw Error("no membership");
        },
      },
      "@/lib/supabase/server": { getServiceSupabase: () => service },
      "./delivery-reader": {
        deliveryBooking: async () => (allowed ? tables.bookings[0] : null),
      },
      "./videos": models,
      "./video-stream": {
        HOSTING_ORG: org,
        playerLocation: async (id, poster) => {
          assert.equal(id, uid);
          count++;
          return (
            "https://customer-test.cloudflarestream.com/test.private.token/" +
            (poster ? "still" : "iframe")
          );
        },
      },
    },
    globals,
  );
  const client = (suffix = "") =>
    videoResponse(new Request("https://example.invalid/player" + suffix), {
      bookingId: booking,
      id: movie,
    });
  const shared = (suffix = "?embed=1", value = key) =>
    videoResponse(new Request("https://example.invalid/watch" + suffix), {
      key: value,
    });
  assert.equal((await client()).status, 307);
  assert.match((await client("?poster=1")).headers.get("location"), /still/);
  const page = await shared("");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(
    !html.includes(owner) &&
      !html.includes(booking) &&
      !html.includes(movie) &&
      !html.includes(uid),
  );
  const active = await shared();
  assert.equal(active.status, 307);
  assert.match(active.headers.get("cache-control"), /no-store/);
  assert.equal(active.headers.get("referrer-policy"), "no-referrer");
  assert.equal(count, 3);
  allowed = false;
  assert.equal((await client()).status, 404);
  allowed = true;
  profile.role = "admin";
  assert.equal((await client()).status, 404);
  profile.role = "realtor";
  profile.archivedAt = "yesterday";
  assert.equal((await client()).status, 404);
  profile.archivedAt = null;
  assert.equal((await shared("?embed=1", randomUUID())).status, 404);
  assert.equal((await shared("?embed=1&uid=ignored")).status, 404);
  for (const [target, k, value] of [
    [video, "state", "removing"],
    [video, "organization_id", randomUUID()],
    [video, "share_id", null],
    [tables.bookings[0], "status", "cancelled"],
    [tables.bookings[0], "owner_id", randomUUID()],
    [tables.bookings[0], "realtor_media_access", "view"],
    [tables.properties[0], "owner_id", randomUUID()],
    [tables.deliverables[0], "ready_at", null],
    [tables.deliverables[0], "external_id", "changed"],
    [tables.deliverables[0].metadata, "video_share", null],
  ]) {
    const old = target[k];
    target[k] = value;
    assert.equal((await shared()).status, 404, k);
    target[k] = old;
  }
  assert.equal(count, 3);
});

function endpoints() {
  const f = fixture();
  let access = true,
    admins = true;
  class Denied extends Error {}
  const provider = {
    HOSTING_ORG: org,
    hostingAvailable: (value) => value === org,
    verifyReservation: async (id, source) => {
      assert.equal(id, movie);
      assert.equal(source, uid);
    },
    streamStatus: async (id, source) => {
      assert.equal(id, movie);
      assert.equal(source, uid);
      return { status: "processing" };
    },
    removeStream: async (id, source) => {
      assert.equal(id, movie);
      assert.equal(source, uid);
    },
  };
  const route = loadSource(
    "app/api/admin/bookings/[id]/videos/route.ts",
    {
      "node:crypto": { randomUUID },
      "next/cache": { revalidatePath: () => {} },
      "@/lib/auth/require-admin": {
        requireAdmin: async () => {
          if (!admins) throw new Denied();
          return { userId: operator, organizationId: org };
        },
        AdminAccessError: Denied,
      },
      "@/lib/security/bounded-json-body": require("../lib/security/bounded-json-body.ts"),
      "@/lib/security/finals-request-origin": require("../lib/security/finals-request-origin.ts"),
      "@/lib/supabase/server": { getServiceSupabase: () => f.service },
      "@/lib/booking/delivery-reader": {
        deliveryBooking: async () => (access ? f.tables.bookings[0] : null),
      },
      "@/lib/booking/videos": models,
      "@/lib/booking/video-stream": provider,
      "@/lib/booking/catalog-upload-policy": policy,
    },
    globals,
  );
  const origin = "https://booking.invalid";
  const send = (data, from = origin) =>
    route.POST(
      new Request(origin + "/api/admin/bookings/" + booking + "/videos", {
        method: data ? "POST" : "GET",
        headers: { origin: from, "content-type": "application/json" },
        body: data ? JSON.stringify(data) : undefined,
      }),
      { params: Promise.resolve({ id: booking }) },
    );
  return {
    ...f,
    provider,
    send,
    denyBooking: () => (access = false),
    denyAdmin: () => (admins = false),
  };
}

test("video mutation endpoint rejects unrelated callers, invalid sources, large bodies and unsolicited upload IDs", async () => {
  const f = endpoints();
  const base = { action: "add", source: "youtube", url: yt, title: "My link" };
  assert.equal((await f.send(base, "https://elsewhere.invalid")).status, 403);
  for (const body of [
    { ...base, title: "a".repeat(9000) },
    { ...base, url: drop },
    { ...base, source: "vimeo" },
    { ...base, source: "dropbox", play: true, url: folder },
    { ...base, source: "dropbox", url: drop },
    { ...base, source: "link", url: "javascript:alert(1)" },
    { ...base, source: "stream" },
    { action: "share", id: null },
    {
      action: "reserve",
      title: "File",
      type: "video/mp4",
      size: 5000000001,
      fingerprint: "a".repeat(64),
    },
  ]) {
    assert.equal((await f.send(body)).status, 400);
  }
  assert.equal(f.calls.length, 0);
  const response = await f.send({
    ...base,
    uid,
    video_website: true,
    share_id: key,
    actor_id: owner,
  });
  assert.equal(response.status, 200);
  assert.equal(f.calls.length, 1);
  const args = f.calls[0];
  assert.equal(args.p_org, org);
  assert.equal(args.p_booking, booking);
  assert.equal(args.p_actor, operator);
  assert.deepEqual(Object.keys(args.p_input).sort(), [
    "download",
    "kind",
    "source",
    "title",
    "url",
  ]);
  assert.equal(args.p_input.kind, "streaming");
  f.denyBooking();
  assert.equal((await f.send(base)).status, 404);
  f.denyAdmin();
  assert.equal((await f.send({ action: "remove", id: movie })).status, 403);
  assert.equal(f.calls.length, 1);
});

test("resume requires a matching active session, pending list is redacted and finish trusts only server status", async () => {
  const f = endpoints();
  const uploadUrl = "https://upload.videodelivery.net/fixture";
  Object.assign(f.video, {
    state: "uploading",
    share_id: null,
    upload_url: uploadUrl,
  });
  const request = {
    action: "reserve",
    title: "Tour",
    fingerprint: "a".repeat(64),
    type: "video/mp4",
    size: 32,
  };
  const list = await f.send();
  assert.match(list.headers.get("cache-control"), /no-store/);
  assert.deepEqual(Object.keys((await list.json()).pending[0]).sort(), [
    "expires_at",
    "id",
    "state",
    "title",
  ]);
  assert.equal((await f.send({ ...request, size: 33 })).status, 404);
  const resume = await f.send(request);
  assert.deepEqual(await resume.json(), { id: movie, uploadUrl });
  assert.equal(
    (
      await (
        await f.send({
          action: "finish",
          id: movie,
          uid: "forged",
          ready: true,
        })
      ).json()
    ).status,
    "processing",
  );
  assert.equal(f.calls.filter((c) => c.p_action === "finish").length, 0);
  f.provider.streamStatus = async () => ({
    status: "ready",
    width: 720,
    height: 1280,
    seconds: 120,
  });
  assert.equal(
    (await f.send({ action: "finish", id: movie, uid: "forged", url: yt }))
      .status,
    200,
  );
  assert.equal(f.calls.at(-1).p_input.uid, uid);
  assert.equal(f.calls.at(-1).p_input.url, privateVideo(booking, movie));
  f.provider.verifyReservation = () => {
    throw new Error("provider internal diagnostics " + uploadUrl);
  };
  const failure = await f.send(request);
  assert.equal(failure.status, 503);
  assert.doesNotMatch(await failure.text(), /diagnostic|videodelivery/);
});

test("a failed provider removal withdraws access first and leaves only a retryable cleanup task", async () => {
  const f = endpoints();
  const remove = { action: "remove", id: movie, uid: "forged" };
  f.provider.removeStream = async () => {
    assert.equal(f.video.share_id, null);
    throw Error("down");
  };
  const res = await f.send(remove);
  assert.equal(res.status, 503);
  assert.equal(f.video.state, "removing");
  assert.equal(f.video.share_id, null);
  f.provider.removeStream = async (id, source) => {
    assert.equal(id, movie);
    assert.equal(source, uid);
  };
  assert.equal((await f.send(remove)).status, 200);
  assert.equal(f.tables.booking_video_uploads.length, 0);
});

test("the existing integration worker only completes verified, signed uploads in the hosting studio", async () => {
  const f = endpoints();
  f.video.state = "uploading";
  f.tables.booking_video_uploads.push(
    { ...f.video, id: randomUUID(), organization_id: randomUUID() },
    { ...f.video, id: randomUUID(), state: "removing" },
    { ...f.video, id: randomUUID(), expires_at: "2001-01-01T00:00:00Z" },
  );
  const { completeBookingVideos } = loadSource(
    "lib/booking/video-recovery.ts",
    {
      "@/lib/supabase/server": { getServiceSupabase: () => f.service },
      "./video-stream": f.provider,
      "./videos": models,
    },
    globals,
  );
  await completeBookingVideos();
  assert.equal(f.calls.length, 0);
  f.provider.streamStatus = async (id, source) => {
    assert.equal(id, movie);
    assert.equal(source, uid);
    return { status: "ready", width: 1080, height: 720, seconds: 30 };
  };
  await completeBookingVideos();
  assert.equal(f.calls.length, 1);
  const change = f.calls[0];
  assert.equal(change.p_id, movie);
  assert.equal(change.p_org, org);
  assert.equal(change.p_actor, operator);
  assert.equal(change.p_action, "finish");
  assert.equal(change.p_input.url, privateVideo(booking, movie));
});

test("a film and its downloadable master do not satisfy a separate reel on the order", async () => {
  const f = bundledShoot();
  f.booking.services = ["ultimate"];
  const original = f.tables.deliverables.find((row) => row.type === "video");
  original.url = folder;
  original.metadata = {
    delivery_label: "Full resolution",
    video_source: "dropbox",
    delivery_kind: "download",
  };
  f.tables.deliverables.push({
    ...f.scopeKeys,
    ...hosted,
    ready_at: "2026",
    url: privateVideo(f.booking.id, movie),
  });
  const snapshot = await f.read();
  assert.equal(snapshot.review.contents.videos, 2);
  assert.deepEqual(
    snapshot.review.checks.filter((c) => c.canWait).map((c) => c.label),
    ["Social reel"],
  );
  f.tables.deliverables.push({
    ...f.scopeKeys,
    ...clip(yt, { delivery_label: "Social reel", video_source: "youtube" }),
    ready_at: "2026",
  });
  assert.equal((await f.read()).review.partial, false);
  assert.equal(f.sent.length, 0);
});
