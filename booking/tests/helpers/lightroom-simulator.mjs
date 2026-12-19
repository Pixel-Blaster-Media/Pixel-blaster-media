import assert from "node:assert/strict";
import { lightroom, digest } from "../../lib/integrations/lightroom/client.ts";
const account = "a".repeat(32),
  catalog = "b".repeat(32);
const keys = { access: "sample", clientId: "test-only" };

const json = (body, status = 200) => new Response("while (1) {}\n" + JSON.stringify(body), { status });
function simulator() {
  const albums = new Map(),
    assets = new Map(),
    albumPhotos = new Map(),
    picks = new Set(),
    rendered = new Map(),
    renders = [],
    adds = [];
  const state = {
    albums,
    assets,
    albumPhotos,
    picks,
    rendered,
    renders,
    adds,
    interrupt: false,
    changed: null,
    onRender: null,
    lookups: [],
    reads: [],
  };
  const send = async (url, init) => {
    const u = new URL(url);
    assert.equal(u.origin, "https://lr.adobe.io");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer sample");
    assert.equal(init.headers["X-API-Key"], keys.clientId);
    const payload = typeof init.body === "string" ? JSON.parse(init.body) : null;
    if (u.pathname === "/v2/account") return json({ id: account });
    if (u.pathname === "/v2/catalog") return json({ id: catalog });
    const [, , root, cat, kind, id, part, size] = u.pathname.split("/");
    assert.equal(root, "catalogs");
    assert.equal(cat, catalog);
    assert.match(id, /^[a-f0-9]{32}$/);
    if (!part) {
      const list = kind === "albums" ? albums : assets;
      if (init.method === "GET") return json(list.get(id));
      assert.equal(init.method, "PUT");
      if (list.has(id)) return json({}, 403);
      if (kind === "albums") {
        assert.equal(payload.subtype, "project");
        assert.equal(payload.serviceId, keys.clientId);
      } else {
        assert.equal(payload.payload.importSource.importedBy, account);
        assert.equal(payload.subtype, "image");
      }
      list.set(id, { ...payload, id, updated: "2026-01-02T03:04:05Z" });
      return json({}, 201);
    }
    if (kind === "albums") {
      assert.equal(part, "assets");
      assert.ok(albums.has(id));
      if (init.method === "PUT") {
        adds.push(payload.resources.length);
        for (const row of payload.resources) {
          assert.ok(assets.get(row.id)?.master);
          assert.ok(!albumPhotos.has(row.id));
          albumPhotos.set(row.id, row.payload.order);
        }
        return json({ resources: payload.resources }, 201);
      }
      assert.equal(u.searchParams.get("embed"), "asset");
      assert.equal(u.searchParams.get("limit"), "500");
      const resources = [...albumPhotos]
        .filter(
          ([id]) => !u.searchParams.has("flag") || (u.searchParams.get("flag") === "pick" && picks.has(id)),
        )
        .map(([id, order]) => {
          const { updated, payload } = assets.get(id);
          return { asset: { id, updated, payload }, payload: { order } };
        });
      return json({ album: { id }, resources });
    }
    assert.equal(kind, "assets");
    const asset = assets.get(id);
    assert.ok(asset);
    if (part === "master") {
      assert.equal(init.method, "PUT");
      assert.equal(init.headers["Content-Type"], "image/jpeg");
      if (asset.master) return json({}, 403);
      asset.master = Buffer.from(init.body);
      Object.assign(asset.payload.importSource, {
        fileSize: asset.master.length,
        sha256: digest(asset.master),
      });
      if (state.interrupt) {
        state.interrupt = false;
        throw Error("interrupted after PUT");
      }
      return json({}, 201);
    }
    assert.equal(part, "renditions");
    if (!size) {
      assert.equal(init.method, "POST");
      assert.equal(init.headers["X-Generate-Renditions"], "fullsize");
      renders.push(id);
      state.onRender?.(asset, id);
      return json({}, 202);
    }
    assert.equal(size, "fullsize");
    if (init.method === "HEAD") {
      state.lookups.push(id);
      return new Response(null, { status: rendered.has(id) ? 200 : 404 });
    }
    assert.equal(init.method, "GET");
    state.reads.push(id);
    if (state.changed) state.changed();
    return rendered.has(id) ? new Response(rendered.get(id)) : json({}, 404);
  };
  state.send = send;
  state.api = lightroom(keys, { account, catalog }, send);
  return state;
}

export { account, catalog, keys, json, simulator };
