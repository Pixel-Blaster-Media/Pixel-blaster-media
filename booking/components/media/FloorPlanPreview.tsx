"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCw } from "lucide-react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { MediaLink } from "@/lib/booking/listing-media";
import { planDocuments } from "@/lib/booking/plan-preview";

const control =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-realtor-primary/20 bg-white text-sm font-semibold disabled:opacity-40 hover:enabled:bg-realtor-primary/5";

export default function FloorPlanPreview({ pdfs }: { pdfs: MediaLink[] }) {
  const docs = planDocuments(pdfs);
  return docs.length ? <Viewer key={docs.map((d) => d.url).join("|")} docs={docs} /> : null;
}

function Viewer({ docs }: { docs: MediaLink[] }) {
  const [unit, choose] = useState(0);
  const [page, turn] = useState(1);
  const [zoom, magnify] = useState(1);
  const [attempt, retry] = useState(0);
  const [pdf, loaded] = useState<PDFDocumentProxy | null>(null);
  const [status, report] = useState<"loading" | "error" | "ready">("loading");
  const viewport = useRef<HTMLDivElement>(null);
  const { url, label } = docs[unit];

  useEffect(() => {
    let task: PDFDocumentLoadingTask | undefined;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      // Keep the PDF.js viewer and worker on the same compatibility build.
      // Older browsers lack Map.getOrInsertComputed, which page rendering uses.
      const [viewer, response] = await Promise.all([
        import("pdfjs-dist/legacy/build/pdf.mjs"),
        fetch(url, { signal, cache: "no-store", mode: "same-origin", redirect: "error" }),
      ]);
      if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "application/pdf")
        throw Error("Plan unavailable");
      const data = await response.arrayBuffer();
      if (signal.aborted) return;
      if (data.byteLength > 64 * 1024 * 1024) throw Error("File too large");
      viewer.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
        import.meta.url,
      ).href;
      task = viewer.getDocument({
        data,
        isOffscreenCanvasSupported: false,
        maxImageSize: 16_000_000,
        useWasm: false,
        useSystemFonts: true,
      });
      task.onPassword = () => {
        report("error");
        void task?.destroy();
      };
      const document = await task.promise;
      if (!signal.aborted) {
        turn((current) => Math.min(current, document.numPages));
        loaded(document);
      }
    }
    void load().catch(() => {
      if (!signal.aborted) report("error");
    });
    return () => {
      controller.abort();
      void task?.destroy().catch(() => {});
    };
  }, [url, attempt]);

  useEffect(() => {
    const box = viewport.current;
    if (!pdf || !box) return;
    let cancelled = false;
    let render: RenderTask | undefined;
    const canvas = document.createElement("canvas");
    async function draw() {
      const current = await pdf!.getPage(page);
      if (cancelled) return;
      const bounds = current.getViewport({ scale: 1 });
      // Keep one canvas resident. Limit backing pixels on high-DPI phones.
      const scale = Math.min(
        2 * zoom,
        4096 / Math.max(bounds.width, bounds.height),
        Math.sqrt(10_000_000 / (bounds.width * bounds.height)),
      );
      const size = current.getViewport({ scale });
      canvas.width = Math.ceil(size.width);
      canvas.height = Math.ceil(size.height);
      canvas.style.width = zoom * 100 + "%";
      canvas.style.maxWidth = "none";
      canvas.setAttribute("role", "img");
      canvas.setAttribute(
        "aria-label",
        "Floor plan page " + page + " of " + pdf!.numPages + " · " + label,
      );
      render = current.render({ canvas, viewport: size });
      await render.promise;
      if (!cancelled) {
        box!.replaceChildren(canvas);
        report("ready");
      }
    }
    void draw().catch(() => {
      if (!cancelled) report("error");
    });
    return () => {
      cancelled = true;
      render?.cancel();
      canvas.remove();
      canvas.width = canvas.height = 0;
    };
  }, [pdf, page, zoom, label]);

  function updatePage(next: number) {
    report("loading");
    turn(next);
    viewport.current?.scrollTo(0, 0);
  }

  return (
    <section
      aria-label="Floor plan preview"
      className="overflow-hidden rounded-xl border border-realtor-primary/20 bg-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-realtor-primary/10 p-3">
        <div className="flex gap-1" role="group" aria-label="Measurements">
          {docs.map((doc, i) => (
            <button
              type="button"
              key={doc.url}
              aria-pressed={i === unit}
              className={
                control + " px-3 aria-pressed:!bg-realtor-primary aria-pressed:!text-white"
              }
              onClick={() => {
                if (i !== unit) {
                  loaded(null);
                  choose(i);
                  updatePage(page);
                  magnify(1);
                }
              }}
            >
              {doc.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={control}
            aria-label="Previous page"
            disabled={page <= 1 || !pdf}
            onClick={() => updatePage(page - 1)}
          >
            <ChevronLeft size={18} />
          </button>
          <span aria-live="polite" className="text-sm font-semibold tabular-nums">
            {pdf ? page + " / " + pdf.numPages : "Page " + page}
          </span>
          <button
            type="button"
            className={control}
            aria-label="Next page"
            disabled={!pdf || page >= pdf.numPages}
            onClick={() => updatePage(page + 1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={control}
            aria-label="Zoom out"
            disabled={!pdf || zoom === 1}
            onClick={() => magnify(zoom - 0.5)}
          >
            <Minus size={17} />
          </button>
          <button
            type="button"
            aria-label="Fit page to width"
            className={control + " px-2"}
            disabled={!pdf}
            onClick={() => magnify(1)}
          >
            {zoom * 100}%
          </button>
          <button
            type="button"
            className={control}
            aria-label="Zoom in"
            disabled={!pdf || zoom === 3}
            onClick={() => magnify(zoom + 0.5)}
          >
            <Plus size={17} />
          </button>
        </div>
      </div>
      {status === "loading" && (
        <p role="status" className="p-5 text-sm">
          Loading floor plan…
        </p>
      )}
      {status === "error" && (
        <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">
          The preview couldn’t load. You can still try the PDF link.
          <button
            type="button"
            className={control + " gap-2 px-3"}
            onClick={() => {
              loaded(null);
              updatePage(1);
              retry(attempt + 1);
            }}
          >
            <RotateCw size={16} />
            Try again
          </button>
        </div>
      )}
      <div
        ref={viewport}
        tabIndex={0}
        aria-label="Floor plan pages"
        role="region"
        className="max-h-[78dvh] min-w-0 overflow-auto"
      />
    </section>
  );
}
