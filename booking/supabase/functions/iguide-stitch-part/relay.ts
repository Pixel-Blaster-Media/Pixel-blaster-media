// A browser can't PUT directly to iGUIDE's storage from our booking domain.
// Authenticate the ticket before reading any bytes. Never persist or log a
// request, transfer URL, token, or storage response.
const sites = new Set([
  "https://pixelblastermedia.com",
  "https://www.pixelblastermedia.com",
  "https://pixel-blaster-media.vercel.app",
]);
const maxPart = 8 * 1024 * 1024;
const maxUrl = 32768;

function decode(value: string) {
  const plain = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(plain.padEnd(Math.ceil(plain.length / 4) * 4, "=")), (c) =>
    c.charCodeAt(0),
  );
}
async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join("");
}
function destination(raw: string) {
  const url = new URL(raw);
  return (
    /^https:\/\/s3\.[a-z]{2}-[a-z]+-\d\.amazonaws\.com$/.test(url.origin) &&
    !url.username &&
    !url.password &&
    !url.hash &&
    /^\/iguides\.plntr\.ca\/stitch-data\/[\w-]{1,100}\/original\.tar$/.test(url.pathname) &&
    !!url.searchParams.get("uploadId") &&
    /^[1-9]\d{0,2}$/.test(url.searchParams.get("partNumber") ?? "") &&
    url.searchParams.get("X-Amz-SignedHeaders")?.split(";").includes("content-length")
  );
}

async function boundedBody(request: Request, limit: number) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return bytes.subarray(0, offset);
      if (offset + value.length > limit) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function relayPart(request: Request, publicKey: string, send = fetch) {
  const origin = request.headers.get("origin") ?? "";
  if (!sites.has(origin)) return new Response(null, { status: 403 });
  const reply = (status: number) =>
    new Response(null, {
      status,
      headers: {
        "Access-Control-Allow-Origin": origin,
        Vary: "Origin",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "content-type, x-iguide-part",
        "Access-Control-Max-Age": "600",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  if (request.method === "OPTIONS") return reply(204);
  if (request.method !== "POST") return reply(405);
  const ticket = request.headers.get("x-iguide-part") ?? "";
  const fields =
    /^v1\.(\d{13})\.(\d{1,7})\.([a-f0-9]{64})\.([a-f0-9]{64})\.([A-Za-z0-9_-]{86})$/.exec(ticket);
  if (!fields) return reply(403);
  const [, expires, length, urlHash, partHash, signature] = fields;
  const size = Number(length);
  const ttl = Number(expires) - Date.now();
  if (size < 1 || size > maxPart || ttl < 1 || ttl > 610_000) return reply(403);
  try {
    const key = await crypto.subtle.importKey("raw", decode(publicKey), "Ed25519", false, [
      "verify",
    ]);
    const message = new TextEncoder().encode(ticket.slice(0, ticket.lastIndexOf(".")));
    if (!(await crypto.subtle.verify("Ed25519", key, decode(signature), message)))
      return reply(403);
    const body = await boundedBody(request, size + maxUrl + 1);
    if (!body || body.byteLength <= size + 1) return reply(400);
    const end = body.byteLength - size - 1;
    if (body[end] !== 10 || Date.now() >= Number(expires)) return reply(400);
    const target = body.subarray(0, end);
    const bytes = body.subarray(end + 1);
    if ((await sha256(target)) !== urlHash || (await sha256(bytes)) !== partHash) return reply(403);
    const url = new TextDecoder("utf-8", { fatal: true }).decode(target);
    if (!destination(url)) return reply(403);
    // PUT only the byte range bound to this ticket, without caller headers or cookies.
    const result = await send(url, {
      method: "PUT",
      body: bytes,
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(90_000),
    });
    await result.body?.cancel();
    return reply(result.ok ? 204 : 502);
  } catch {
    return reply(502);
  }
}
