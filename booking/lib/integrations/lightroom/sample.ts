import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { check, type Lightroom } from "./client.ts";
import { validate } from "./media.ts";
import { plan, summary, sync, type Plan } from "./sync.ts";

// Synthetic colour cards. No filesystem inputs, customer data or EXIF.
export async function card(n: number) {
  const width = 3200,
    height = 2000;
  const stripe = await sharp({ create: { width: width / 4, height, channels: 3, background: "#e6dabc" } })
    .png()
    .toBuffer();
  return sharp({ create: { width, height, channels: 3, background: ["#246984", "#b9553e", "#498559"][n] } })
    .composite([{ input: stripe, left: (n * width) / 4, top: 0 }])
    .jpeg({ quality: 95 })
    .toBuffer();
}

export function samplePlan() {
  return plan("PBM iPad test · " + randomUUID().slice(0, 6), {
    kind: "booking",
    versions: Array.from({ length: 3 }, () => randomUUID()),
  });
}

// Save the plan and progress only. The browser receives fresh, metadata-free thumbnails.
async function preview(bytes: Buffer) {
  await validate(bytes);
  const { width, height } = await sharp(bytes).metadata();
  const thumb = await sharp(bytes).rotate().resize(320, 200, { fit: "inside" }).jpeg().toBuffer();
  return { width, height, jpeg: thumb.toString("base64") };
}

export async function checkSample(
  job: Plan,
  adobe: Lightroom,
  checkpoint: () => Promise<void>,
  canRun: () => boolean,
) {
  check(job.items.length === 3 && !job.listing && job.name.startsWith("PBM iPad test · "), "changed");
  const fresh = new Map<string, Awaited<ReturnType<typeof preview>>>();
  await sync(job, {
    adobe,
    checkpoint,
    canRun,
    original: async (item) => card(job.items.indexOf(item)),
    async accept(bytes) {
      const version = randomUUID();
      fresh.set(version, await preview(bytes));
      return version;
    },
  });
  const { name, linked, picked, versions } = summary(job);
  const previews = [];
  // A refresh can resume an older check. Never use an ID supplied by the browser.
  for (const version of versions) {
    const item = job.items.find((i) => i.result?.version === version);
    check(item, "changed");
    const ready = fresh.get(version);
    if (ready) previews.push(ready);
    else if (canRun()) {
      const bytes = await adobe.fullsize(item.id);
      if (bytes) previews.push(await preview(bytes));
      else {
        // Adobe expires the sample JPEG after a day. Its thumbnail lives only in the browser.
        delete item.result;
        await checkpoint();
      }
    }
  }
  return {
    name,
    linked,
    picked,
    returned: summary(job).returned,
    previews: previews.length === picked ? previews : [],
  };
}
