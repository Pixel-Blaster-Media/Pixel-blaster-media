// A slow, deterministic loopback double for the upload screen. No accepted
// user media. The real ingest, approval and ZIP workers have separate PG tests.
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
export async function batch(files) {
  const extra = await Promise.all(
    Array.from({ length: 28 }, async (_, i) =>
      sharp(files[2])
        .composite([
          {
            input: Buffer.from(
              '<svg width="340" height="110"><rect width="' +
                (30 + i * 10) +
                '" height="80" fill="#152729"/></svg>',
            ),
            gravity: "southwest",
          },
        ])
        .jpeg({ quality: 95 })
        .toBuffer(),
    ),
  );
  return files.concat(extra);
}

export function mockImport(samples, bookingId) {
  const known = new Map(samples.map((image) => [digest(image), image]));
  const jobs = new Map(),
    batchId = randomUUID();
  const accepted = () => [...jobs.values()].filter((job) => job.accepted);
  let draft = null,
    revision = 0,
    order = [];
  return {
    status() {
      return {
        status: "enabled",
        versions: accepted().map((job) => ({
          id: job.id,
          status: "accepted",
          previewUrl: "/fixture/" + samples.indexOf(job.image),
        })),
        recoveryKey: bookingId,
        gallery: null,
        batchId,
        revision,
        release: draft,
        draft: order,
      };
    },
    async put(hash, req) {
      const job = jobs.get(hash);
      if (!job || job.received || Number(req.headers["content-length"]) !== job.image.length) return false;
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (!job.image.equals(Buffer.concat(chunks))) return false;
      await new Promise((resolve) => setTimeout(resolve, 80));
      job.received = true;
      return true;
    },
    async post(input) {
      const { op, sha256, byteSize, jobId, versionIds } = input;
      await new Promise((resolve) => setTimeout(resolve, 25));
      if (op === "inventory")
        return {
          hasMore: false,
          items: [...jobs.values()].map((j) => ({
            completedAt: j.accepted ? "2026-01-01" : null,
            expiresAt: j.expiresAt,
          })),
        };
      if (
        op === "prepare" &&
        input.expectedRevision === revision &&
        input.batchId === batchId &&
        versionIds.length &&
        versionIds.every((id) => accepted().some((j) => j.id === id))
      ) {
        order = versionIds;
        draft = {
          id: randomUUID(),
          revision: ++revision,
          state: "review_pending",
          manifestSha256: digest(JSON.stringify(order)),
        };
        return draft;
      }
      if (op === "intent") {
        const image = known.get(sha256);
        if (!image || image.length !== byteSize) return null;
        if (!jobs.has(sha256)) jobs.set(sha256, { image, id: randomUUID() });
        const job = jobs.get(sha256);
        if (job.accepted) return { status: "accepted", versionId: job.id };
        if (job.received) return { status: "uploaded", jobId: sha256 };
        job.expiresAt = new Date(Date.now() + 60000).toISOString();
        return {
          status: "awaiting_upload",
          jobId: sha256,
          upload: { url: "/put/" + sha256, headers: {}, expiresAt: job.expiresAt },
        };
      }
      const job = jobs.get(jobId);
      if (op === "complete" && job?.received) {
        job.accepted = true;
        return { status: "accepted", versionId: job.id };
      }
      return null;
    },
  };
}
