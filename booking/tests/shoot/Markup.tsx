/* eslint-disable @next/next/no-img-element -- Isolated preview of synthetic originals. */
import { useRef, useState } from "react";
import { arrow, tipRadius, type Point } from "./arrow";

const button =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-stone-300 bg-white px-4 text-sm font-semibold text-stone-900 disabled:opacity-50";
type Photo = { id: string; url: string };
type Saved = { url: string; shared: boolean };

export default function Markup({ photo, booking }: { photo: Photo; booking: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [history, setHistory] = useState<(Point | null)[]>([]);
  const [drag, setDrag] = useState<Point | null>(null);
  const [preview, setPreview] = useState(false);
  const [saved, setSaved] = useState<Saved>();
  const [error, report] = useState("");
  const [busy, setBusy] = useState(false);
  const point = drag ?? history.at(-1);
  const { width, height } = size;
  const bound = (x: number, y: number) => ({
    x: Math.max(0, Math.min(width - 1, Math.round(x))),
    y: Math.max(0, Math.min(height - 1, Math.round(y))),
  });
  function place(p: Point | null) {
    setHistory([...history.slice(-49), p]);
    setSaved(undefined);
    report("");
  }
  function position(event: React.PointerEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return bound(
      ((event.clientX - rect.left) * width) / rect.width,
      ((event.clientY - rect.top) * height) / rect.height,
    );
  }
  async function save() {
    if (!point || busy) return;
    setBusy(true);
    report("");
    try {
      const res = await fetch("/markup/" + booking + "/" + photo.id, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...point, action: saved ? "add" : "save" }),
        redirect: "error",
      });
      if (!res.ok) throw Error();
      setSaved(await res.json());
    } catch {
      report("Couldn’t confirm this copy. Check access and retry the same action.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button className={button} onClick={() => dialog.current?.showModal()}>
        Mark Up Photo
      </button>
      <dialog
        ref={dialog}
        aria-label="Mark Up Photo"
        onKeyDown={(e) => e.stopPropagation()}
        onCancel={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="realtor-theme m-auto max-h-[96dvh] w-[min(96vw,960px)] space-y-3 overflow-y-auto rounded-2xl bg-white p-4 backdrop:bg-black/75"
      >
        <header className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">Right here</h2>
          <button className={button} onClick={() => dialog.current?.close()}>
            Close
          </button>
        </header>
        <p className="text-sm text-stone-700" aria-live="polite">
          {preview
            ? "Preview · " + width + " × " + height + " px"
            : "Tap or drag to point. Arrow keys move one pixel. Hold Shift for ten."}
          {point && " · " + point.x + ", " + point.y}
        </p>
        <div className="flex justify-center rounded-xl bg-stone-100">
          <button
            type="button"
            aria-label="Position arrow"
            aria-disabled={preview}
            className="relative block max-w-full touch-none cursor-crosshair select-none"
            onPointerDown={(e) => {
              if (!width || preview || !e.isPrimary || e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag(position(e));
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) setDrag(position(e));
            }}
            onPointerUp={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              place(position(e));
              setDrag(null);
            }}
            onPointerCancel={() => setDrag(null)}
            onKeyDown={(e) => {
              if (!width || preview || drag) return;
              const step = e.shiftKey ? 10 : 1;
              const start = point ?? bound(width / 2, height / 2);
              const shift: Record<string, number[]> = {
                ArrowUp: [0, -step],
                ArrowDown: [0, step],
                ArrowLeft: [-step, 0],
                ArrowRight: [step, 0],
                Enter: [0, 0],
                " ": [0, 0],
              };
              if (!Object.hasOwn(shift, e.key)) return;
              e.preventDefault();
              const [x, y] = shift[e.key];
              place(bound(start.x + x, start.y + y));
            }}
          >
            <img
              src={photo.url}
              alt="Clean aerial"
              draggable={false}
              className="pointer-events-none block h-auto max-h-[53dvh] w-auto max-w-full"
              onLoad={({ currentTarget: image }) =>
                setSize({ width: image.naturalWidth, height: image.naturalHeight })
              }
              onError={() => report("The original is unavailable.")}
            />
            {point && (
              <svg
                viewBox={`0 0 ${width} ${height}`}
                preserveAspectRatio="none"
                aria-hidden
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                <polygon {...arrow(point, width, height)} strokeLinejoin="round" paintOrder="stroke" />
                <circle cx={point.x} cy={point.y} r={tipRadius} fill={arrow(point, width, height).fill} />
              </svg>
            )}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {saved && (
          <p role="status" className="text-sm font-semibold">
            {saved.shared
              ? "Added separately to the test gallery. ZIPs unchanged."
              : "Saved privately. Only the test studio can see this copy."}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {preview ? (
            <>
              <button className={button} disabled={busy} onClick={() => setPreview(false)}>
                Move arrow
              </button>
              {!saved?.shared && (
                <button className={button + " !bg-stone-900 !text-white"} disabled={busy} onClick={save}>
                  {busy ? "Saving…" : saved ? "Add to gallery" : "Save privately"}
                </button>
              )}
              {saved && (
                <a className={button} download="right-here.jpg" href={saved.url}>
                  Download marked JPEG
                </a>
              )}
            </>
          ) : (
            <>
              <button
                className={button}
                disabled={!history.length}
                onClick={() => {
                  setSaved(undefined);
                  setHistory(history.slice(0, -1));
                }}
              >
                Undo
              </button>
              <button className={button} disabled={!point} onClick={() => place(null)}>
                Reset
              </button>
              <button
                className={button + " !bg-stone-900 !text-white"}
                disabled={!point}
                onClick={() => setPreview(true)}
              >
                Preview
              </button>
            </>
          )}
          <a download="original.jpg" className={button} href={photo.url}>
            Clean download
          </a>
        </div>
        <p className="text-xs text-stone-600">
          Local test only. Copies disappear when the preview server stops.
        </p>
      </dialog>
    </>
  );
}
