// Run an Adobe-only rehearsal without any Fotello account, booking or production bucket.
// The default uses an in-memory simulator. Live access requires an explicit command flag.
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import { identify, lightroom, SyncError } from "../lib/integrations/lightroom/client.ts";
import { validate } from "../lib/integrations/lightroom/media.ts";
import { plan, summary, sync } from "../lib/integrations/lightroom/sync.ts";

// Synthetic colour cards. No filesystem inputs, customer data or EXIF.
async function card(n) {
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
async function main() {
  const args = process.argv.slice(2),
    live = args.length === 1 && args[0] === "--adobe-test";
  if (!live && args.length) throw Error("usage");
  const fixture = live ? null : await import("../tests/helpers/lightroom-simulator.mjs");
  const keys = fixture?.keys ?? {
    clientId: process.env.LIGHTROOM_CLIENT_ID,
    access: process.env.LIGHTROOM_TEST_ACCESS_TOKEN,
  };
  if (!keys.clientId || !keys.access) throw new SyncError("access");
  const sim = fixture?.simulator();
  const send = sim ? sim.send : fetch;
  const destination = await identify(keys, send);
  const adobe = lightroom(keys, destination, send);
  const folder = await mkdtemp(join(tmpdir(), "pbm-lightroom-"));
  const name = "PBM sample · " + randomUUID().slice(0, 8);
  const versions = Array.from({ length: 3 }, () => randomUUID());
  const job = plan(name, { kind: "booking", versions });
  const accepted = new Map();
  const end = Date.now() + 20 * 60 * 1000;
  const io = {
    adobe,
    canRun: () => Date.now() < end,
    async checkpoint() {}, // This single-process sample stops on exit. Production uses the durable queue.
    async original(item) {
      return card(versions.indexOf(item.source));
    },
    async accept(bytes) {
      await validate(bytes);
      const id = randomUUID();
      accepted.set(id, bytes);
      return id;
    },
  };
  console.log(live ? "Adobe test album" : "Offline simulation", name);
  await sync(job, io);
  if (sim) {
    // Simulate a crop and custom sort on two out of three colour cards.
    for (const i of [0, 2]) {
      const id = job.items[i].id;
      sim.albumPhotos.set(id, i === 2 ? "0000" : "0001");
      sim.picks.add(id);
      sim.rendered.set(
        id,
        await sharp(sim.assets.get(id).master)
          .extract({ left: 100, top: 0, width: 3000, height: 2000 })
          .jpeg()
          .toBuffer(),
      );
    }
  } else {
    console.log(
      "Edit and flag two cards on the iPad. The check stops after 20 minutes. The album stays in Adobe.",
    );
  }
  do {
    if (live) await delay(15000);
    await sync(job, io);
    const view = summary(job);
    console.log("In album", view.linked, "Picks", view.picked, "Returned", view.returned);
    if (view.versions.length >= 2 && view.linked === 3) {
      for (const [i, id] of view.versions.entries()) {
        const bytes = accepted.get(id);
        const { width, height } = await sharp(bytes).metadata();
        const file = String(i + 1).padStart(2, "0") + ".jpg";
        await writeFile(join(folder, file), bytes, { mode: 0o600, flag: "wx" });
        console.log(file, width, "×", height);
      }
      console.log("Sample JPEGs saved in", folder);
      return;
    }
  } while (live && Date.now() < end);
  throw Error("timeout");
}
main().catch((e) => {
  console.error(
    e instanceof SyncError
      ? "Lightroom check stopped (" + e.kind + ")."
      : "Could not complete the sample round trip.",
  );
  process.exitCode = 1;
});
