import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createPublicKey, randomBytes } from "node:crypto";
import { relayPart } from "../supabase/functions/iguide-stitch-part/relay.ts";
import { signStitchPart, stitchSigningKey } from "../lib/integrations/iguide/stitch-ticket.ts";

const secret = randomBytes(32).toString("hex");
const pub = createPublicKey(stitchSigningKey(secret)).export({ format: "jwk" }).x;
const site = "https://pixelblastermedia.com";
const target =
  "https://s3.us-east-1.amazonaws.com/iguides.plntr.ca/stitch-data/sd123/original.tar?partNumber=1&uploadId=test&X-Amz-SignedHeaders=content-length%3Bhost";
const sign = (url, part) =>
  signStitchPart(url, part.length, createHash("sha256").update(part).digest("hex"), secret);
const bytes = Buffer.alloc(1536, 8);
const ticket = sign(target, bytes);
function request({
  url = target,
  body = bytes,
  proof = ticket,
  origin = site,
  method = "POST",
} = {}) {
  return new Request("https://example.invalid/functions/v1/iguide-stitch-part", {
    method,
    headers: { origin, "X-iGUIDE-Part": proof },
    body: method === "POST" ? new Blob([url, "\n", body]) : undefined,
  });
}
test("Stitch transfer sends only the authorized bytes to the specified part", async () => {
  for (const part of [bytes, Buffer.alloc(8388608, 7)]) {
    let count = 0;
    const r = await relayPart(
      request({ body: part, proof: sign(target, part) }),
      pub,
      async (url, init) => {
        count++;
        assert.equal(url, target);
        assert.equal(init.method, "PUT");
        assert.equal(init.redirect, "error");
        assert.equal(init.credentials, "omit");
        assert.equal(init.headers, undefined);
        assert.equal(Buffer.compare(part, init.body), 0);
        return new Response("private storage response");
      },
    );
    assert.equal(count, 1);
    assert.equal(r.status, 204);
    assert.equal(await r.text(), "");
    assert.equal(r.headers.get("access-control-allow-origin"), site);
    assert.match(r.headers.get("cache-control"), /no-store/);
  }
});
test("No unauthenticated relay, wrong site, tampered data, wrong part, oversize payload or external target", async () => {
  let count = 0;
  const none = async () => {
    count++;
    throw Error("unexpected transfer");
  };
  const options = await relayPart(request({ method: "OPTIONS" }), pub, none);
  assert.equal(options.status, 204);
  for (const args of [
    { proof: "" },
    { proof: ticket.slice(0, -8) + "aaaaaaaa" },
    { proof: ticket.replace(/^v1\.\d+\./, "v1.1000000000000.") },
    { origin: "https://example.invalid" },
    { method: "GET" },
    { body: Buffer.alloc(bytes.length, 9) },
    { url: target + "x" },
    { body: bytes.subarray(1) },
    { body: Buffer.alloc(65536) },
  ])
    assert.ok([400, 403, 405].includes((await relayPart(request(args), pub, none)).status));
  for (const url of [
    target.replace("amazonaws.com", "example.invalid"),
    target.replace("original.tar", "wrong"),
    target.replace("content-length", "referer"),
    target.replace("https:", "http:"),
    target.replace("uploadId", "other"),
    target.replace("iguides.plntr.ca", "elsewhere"),
  ]) {
    assert.equal(
      (await relayPart(request({ url, proof: sign(url, bytes) }), pub, none)).status,
      403,
    );
  }
  assert.equal(count, 0);
});
test("Stitch storage failures do not return signed URL details or retry PUT", async () => {
  let count = 0;
  const r = await relayPart(request(), pub, async () => {
    count++;
    return new Response("private", { status: 503 });
  });
  assert.equal(r.status, 502);
  assert.equal(count, 1);
  assert.equal(await r.text(), "");
});
