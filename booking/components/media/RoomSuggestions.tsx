"use client";
/* eslint-disable @next/next/no-img-element -- Existing private same-origin previews. */
import { useEffect, useRef, useState } from "react";
import { Images } from "lucide-react";
import { roomGroups, signature, type Scene } from "@/lib/listing-workflow/angles";
type Item = { id: string; url: string };

async function describe(item: Item, signal: AbortSignal) {
  const existing = Array.from(document.images).find(
    (image) => image.getAttribute("src") === item.url && image.complete && image.naturalWidth,
  );
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 72;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error();
  if (existing) ctx.drawImage(existing, 0, 0, 96, 72);
  else {
    const response = await fetch(item.url, {
      signal,
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) throw Error();
    const bitmap = await createImageBitmap(await response.blob(), { resizeWidth: 96, resizeHeight: 72 });
    ctx.drawImage(bitmap, 0, 0, 96, 72);
    bitmap.close();
  }
  return { id: item.id, features: signature(ctx.getImageData(0, 0, 96, 72).data, 96, 72) };
}
export default function RoomSuggestions({
  items,
  anchor,
  choose,
}: {
  items: Item[];
  anchor?: string;
  choose: (ids: string[]) => void;
}) {
  const [status, report] = useState(""),
    [groups, setGroups] = useState<string[][]>([]);
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const cache = useRef(new Map<string, Scene>());
  useEffect(() => () => active.current?.abort(), []);
  if (items.length < 3) return null;
  async function find() {
    if (active.current) return;
    const ctl = new AbortController();
    active.current = ctl;
    setGroups([]);
    setBusy(true);
    const scenes: Scene[] = [];
    // Scan sequentially to avoid decoding a whole shoot into mobile memory.
    for (const [index, item] of items.entries()) {
      if (ctl.signal.aborted) break;
      report("Comparing " + (index + 1) + " of " + items.length);
      try {
        const scene = cache.current.get(item.id) ?? (await describe(item, ctl.signal));
        cache.current.set(item.id, scene);
        scenes.push(scene);
      } catch {
        continue;
      }
    }
    active.current = null;
    setBusy(false);
    if (ctl.signal.aborted) {
      report("");
      return;
    }
    const matches = roomGroups(scenes, anchor);
    setGroups(matches);
    report(
      matches.length
        ? "Check that each angle shows the same space. You can adjust the selection."
        : "No close matches. Select the angles manually.",
    );
  }
  return (
    <div className="space-y-2 text-sm">
      <button
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border bg-white px-3 font-semibold text-realtor-primary"
        type="button"
        onClick={() => (busy ? active.current?.abort() : void find())}
      >
        <Images size={17} />
        {busy ? "Stop comparing" : anchor ? "Find similar angles" : "Suggest room groups"}
      </button>
      <p className="text-xs text-realtor-muted" aria-live="polite">
        {status || "Compare visible photos on this device. No staging credits used."}
      </p>
      {groups.map((ids) => {
        const members = ids.map((id) => items.find((p) => p.id === id));
        if (members.some((p) => !p)) return null;
        return (
          <button
            type="button"
            key={ids[0]}
            className="flex w-full flex-wrap items-center gap-2 rounded-xl border bg-white p-2 text-left hover:border-realtor-primary"
            onClick={() => {
              choose(ids);
              setGroups([]);
              report("Check your selection and choose the room type below.");
            }}
          >
            <span className="flex gap-1">
              {members.map(
                (p) =>
                  p && (
                    <img
                      className="h-10 w-10 rounded object-cover sm:w-14"
                      key={p.id}
                      src={p.url}
                      alt={"Photo " + (items.indexOf(p) + 1)}
                    />
                  ),
              )}
            </span>
            <strong className="text-xs text-realtor-primary">
              {ids.length === 2 ? "Select pair · Add a third angle" : "Select " + ids.length + " angles"}
            </strong>
          </button>
        );
      })}
    </div>
  );
}
