"use client";
import { useEffect, useState, useRef } from "react";
import { Download, RefreshCw } from "lucide-react";
import type { Kit } from "@/lib/listing-workflow/gallery";
import {
  type Format,
  type Art,
  type Assets,
  dispose,
  favourites,
  formats,
  jpeg,
  loadArtwork,
  movie,
  movieType,
  paint,
  pdf,
  selectedFor,
} from "@/lib/listing-workflow/artwork";
import { postWorkspace, workspace } from "./PhotoFeedback";

const control =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-realtor-primary/20 bg-white px-4 text-sm font-semibold text-realtor-primary disabled:opacity-50";
const input =
  "mt-1 block min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900";
type Props = { bookingId: string; preview: boolean; address: string; location: string };
async function read(url: string, signal: AbortSignal): Promise<Kit> {
  const r = await fetch(url + "?view=kit", { cache: "no-store", redirect: "error", signal });
  if (!r.ok) throw Error();
  return r.json();
}
export default function MarketingKit(props: Props) {
  const [version, refresh] = useState(0);
  return (
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">Marketing kit</h2>
        <button className={control} onClick={() => refresh((n) => n + 1)}>
          <RefreshCw size={15} />
          Refresh photos
        </button>
      </div>
      <KitEditor key={version} {...props} />
    </section>
  );
}

function KitEditor({ bookingId, address, location, preview }: Props) {
  const url = workspace(bookingId);
  const [kit, setKit] = useState<Kit>(),
    [error, report] = useState(""),
    [notice, tell] = useState("");
  const [format, select] = useState<Format>("square"),
    [title, change] = useState("Just listed"),
    [detail, write] = useState("");
  const [colour, setColour] = useState(""),
    [working, setWorking] = useState(false),
    [loaded, setLoaded] = useState("");
  const [hero, choose] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null),
    images = useRef<Assets | null>(null),
    run = useRef<AbortController | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    void read(url, ctl.signal)
      .then((data) => {
        if (!ctl.signal.aborted) setKit(data);
      })
      .catch(() => {
        if (!ctl.signal.aborted) report("Couldn’t load your kit. Refresh to check your access.");
      });
    return () => {
      ctl.abort();
      run.current?.abort();
    };
  }, [url]);
  const picks = kit ? favourites(kit) : [];
  const key = JSON.stringify([picks.map((p) => [p.gallery, p.id]), hero, format]);
  const theme = colour || kit?.colour || "#104C4A";
  const art: Art | undefined = kit
    ? { kit, address, location, title, detail, colour: theme, format }
    : undefined;
  useEffect(() => {
    if (!kit || !kit.photos.length) return;
    const ctl = new AbortController();
    const list = favourites(kit);
    const selected = selectedFor([...list.slice(hero), ...list.slice(0, hero)], format);
    let assets: Assets | undefined;
    void loadArtwork(kit, selected, ctl.signal)
      .then((a) => {
        if (ctl.signal.aborted) {
          dispose(a);
          return;
        }
        assets = a;
        images.current = a;
        setLoaded(key);
        report("");
        tell(
          (kit.logo && !a.logo) || (kit.portrait && !a.portrait)
            ? "A profile image couldn’t load. Check the preview before exporting."
            : "",
        );
      })
      .catch(() => {
        if (!ctl.signal.aborted) report("A photo is unavailable. Refresh your kit to check the gallery.");
      });
    return () => {
      ctl.abort();
      if (assets) dispose(assets);
      images.current = null;
    };
  }, [kit, hero, format, key]);
  useEffect(() => {
    if (canvas.current && images.current && loaded === key && kit)
      paint(canvas.current, { kit, title, detail, colour: theme, format, address, location }, images.current);
  }, [loaded, key, kit, title, detail, theme, format, address, location]);

  if (!kit) return <p role="status">{error || "Preparing your kit…"}</p>;
  if (!picks.length) return <p>Restore or add a gallery photo to create marketing materials.</p>;
  const supported = format !== "reel" || !!movieType();
  const extension =
    format === "reel" ? (movieType().includes("mp4") ? "mp4" : "webm") : format === "sheet" ? "pdf" : "jpg";
  const canExport =
    loaded === key &&
    supported &&
    (!title.startsWith("Open") || detail.trim()) &&
    (format !== "reel" || picks.length >= 2);
  async function save() {
    if (!canExport || working || !images.current || !canvas.current || !art || run.current) return;
    const ctl = new AbortController();
    run.current = ctl;
    setWorking(true);
    report("");
    tell("");
    const surface = canvas.current;
    try {
      const blob =
        format === "reel"
          ? await movie(surface, art, images.current, ctl.signal)
          : format === "sheet"
            ? await pdf(surface)
            : await jpeg(surface);
      // Recheck the saved order, hidden set, favourites and branding at export.
      const current = await read(url, ctl.signal);
      if (JSON.stringify(current) !== JSON.stringify(kit)) {
        report("The listing has changed. Refresh photos before exporting.");
        return;
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download =
        [title, address, format]
          .join("-")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-") +
        "." +
        extension;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      if (!preview) void postWorkspace(url, { action: "event", event: "kit" }).catch(() => {});
      tell("Download requested. Review your file before sharing.");
    } catch {
      if (!ctl.signal.aborted)
        report("Export interrupted. Check the gallery and keep this tab open while exporting.");
    } finally {
      run.current = null;
      if (images.current && canvas.current) paint(canvas.current, art, images.current);
      setWorking(false);
    }
  }
  return (
    <div className="grid min-w-0 items-start gap-5 md:grid-cols-[1.2fr_1fr]">
      <div className="relative flex min-h-64 items-center justify-center rounded-2xl bg-slate-100 p-4 sm:p-7">
        {loaded !== key && (
          <p role="status" className="absolute text-sm">
            {error || "Preparing visible photos…"}
          </p>
        )}
        <canvas
          ref={canvas}
          aria-label={formats[format][0] + " preview"}
          className={"block max-h-[64vh] max-w-full shadow-lg " + (loaded === key ? "" : "invisible")}
        />
      </div>
      <fieldset disabled={working} className="min-w-0 space-y-4 text-sm">
        <p>
          {picks.some((p) => p.favourite)
            ? "Using your visible favourites in gallery order."
            : "Using the first visible photos. Favourite photos in the gallery to pick your own."}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <label>
            Occasion
            <select
              className={input}
              value={title}
              onChange={(e) => {
                change(e.target.value);
                write("");
              }}
            >
              {["Just listed", "Open house", "Just sold"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Format
            <select className={input} value={format} onChange={(e) => select(e.target.value as Format)}>
              {Object.entries(formats).map(([id, [label]]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block">
          {title === "Open house" ? "Date and time" : "Highlight (optional)"}
          <input
            className={input}
            value={detail}
            maxLength={68}
            placeholder={title === "Open house" ? "Saturday, 2–4 PM" : "Price or a favourite feature"}
            onChange={(e) => write(e.target.value)}
          />
        </label>
        {picks.length > 1 && (
          <label className="block">
            Lead photo
            <select className={input} value={hero} onChange={(e) => choose(Number(e.target.value))}>
              {picks.map((p, i) => (
                <option value={i} key={p.gallery + p.id}>
                  {p.gallery === "iguide" ? "iGUIDE" : "Gallery"} ·{" "}
                  {String(kit.photos.filter((x) => x.gallery === p.gallery).indexOf(p) + 1).padStart(3, "0")}
                  {p.id.endsWith(":stage")
                    ? " · Virtually staged"
                    : p.id.endsWith(":declutter")
                      ? " · AI edited"
                      : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            Brand colour
            <input
              className="h-10 w-12 rounded"
              type="color"
              value={theme}
              onChange={(e) => setColour(e.target.value)}
            />
          </label>
          {!preview && theme !== kit.colour && (
            <button
              className={control}
              onClick={async () => {
                try {
                  await postWorkspace(url, { action: "colour", value: theme });
                  setKit({ ...kit, colour: theme });
                  setColour("");
                } catch {
                  report("Couldn’t save your brand colour. Try again.");
                }
              }}
            >
              Save for my listings
            </button>
          )}
        </div>
        {format === "reel" && (
          <p className="text-sm">
            {!supported
              ? "Reel recording isn’t supported here. Try a current desktop browser."
              : picks.length < 2
                ? "Choose at least two favourites or clear favourites to use the gallery."
                : "A silent slideshow of up to five images. Keep this tab visible while it records."}
          </p>
        )}
        <button
          type="button"
          disabled={!canExport}
          className={control + " w-full !bg-realtor-primary !text-white"}
          onClick={() => void save()}
        >
          <Download size={17} />
          {working ? "Preparing download…" : "Download " + extension.toUpperCase()}
        </button>
        {error && (
          <p role="alert" className="text-red-800">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-teal-800">
            {notice}
          </p>
        )}
        <p className="text-xs text-realtor-muted">
          Check details, cropping and brokerage requirements before sharing. This won’t publish a post or
          change the listing status.
        </p>
      </fieldset>
    </div>
  );
}
