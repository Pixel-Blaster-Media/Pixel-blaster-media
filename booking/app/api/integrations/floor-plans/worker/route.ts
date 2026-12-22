import sharp from "sharp";
import { authenticate } from "@/lib/floor-plans/device";
import { isId, Conflict } from "@/lib/floor-plans/access";
import { active, begin, claim, fail, save } from "@/lib/floor-plans/jobs";
import { readBoundedJsonBody } from "@/lib/security/bounded-json-body";
import {
  readProviderBytes,
  validateMediaSignature,
} from "@/lib/integrations/iguide/bounded-media";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const reply = (status: number) => new Response(null, { status, headers });

export async function POST(req: Request) {
  if (new URL(req.url).search) return reply(404);
  try {
    const header = req.headers.get("authorization");
    if (header?.startsWith("Pair ")) {
      const input = await readBoundedJsonBody(req, 128);
      if (
        !input.ok ||
        !input.value ||
        typeof input.value !== "object" ||
        !("op" in input.value) ||
        input.value.op !== "pair"
      )
        return reply(400);
      const auth = await authenticate(header);
      return auth?.token
        ? Response.json({ token: auth.token }, { headers })
        : reply(404);
    }
    if (!(await authenticate(header))) return reply(404);
    if (req.headers.get("content-type") === "image/jpeg") {
      const booking = req.headers.get("x-booking");
      const revision = req.headers.get("x-revision");
      const slot = req.headers.get("x-index");
      if (
        !isId(booking) ||
        !isId(revision) ||
        !slot ||
        !/^(?:[0-9]|1[0-5])$/.test(slot)
      )
        return reply(400);
      const job = await active(booking, revision);
      if (job.completed !== Number(slot) || !job.levels.length)
        return reply(409);
      let output;
      try {
        const bytes = await readProviderBytes(
          new Response(req.body, { headers: req.headers }),
          {
            maxBytes: 3 * 1024 * 1024,
            signal: AbortSignal.any([req.signal, AbortSignal.timeout(15000)]),
          },
        );
        validateMediaSignature(bytes, "image/jpeg");
        const decoder = sharp(bytes, {
          failOn: "warning",
          limitInputPixels: 9_000_000,
        });
        const { width, height, format, pages } = await decoder.metadata();
        if (
          format !== "jpeg" ||
          (pages ?? 1) !== 1 ||
          Math.min(width, height) < 320 ||
          Math.max(width, height) > 3200
        )
          return reply(422);
        // Force full decode and strip EXIF/embedded payloads.
        output = await decoder
          .timeout({ seconds: 8 })
          .jpeg({ quality: 94 })
          .toBuffer();
      } catch {
        return reply(422);
      }
      await save(job, Number(slot), new Uint8Array(output));
      return reply(204);
    }
    const body = await readBoundedJsonBody(req, 2048);
    if (!body.ok || !body.value || typeof body.value !== "object")
      return reply(400);
    const { op, booking, revision, levels, reason } = body.value as Record<
      string,
      unknown
    >;
    if (op === "claim") {
      const job = await claim();
      return job ? Response.json(job, { headers }) : reply(204);
    }
    if (!isId(booking) || !isId(revision)) return reply(400);
    const job = await active(booking, revision);
    if (op === "begin") await begin(job, levels);
    else if (op === "progress") return reply(204);
    else if (
      op === "fail" &&
      (reason === "source" ||
        reason === "unsupported" ||
        reason === "render" ||
        reason === "storage")
    )
      await fail(job, reason);
    else return reply(400);
    return reply(204);
  } catch (error) {
    return reply(error instanceof Conflict ? 409 : 503);
  }
}
