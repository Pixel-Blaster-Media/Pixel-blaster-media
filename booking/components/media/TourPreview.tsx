"use client";

import { useState } from "react";
import {
  iguideEmbedHtml,
  iguideEmbedUrl,
  parseIGuideAlias,
} from "@/lib/integrations/iguide/parse-id";

function CopyEmbed({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"ready" | "copied" | "manual">("ready");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
      setTimeout(() => setState("ready"), 1600);
    } catch {
      setState("manual");
    }
  }
  return state === "manual" ? (
    <label className="block w-full text-sm font-medium">
      {label}
      <textarea
        readOnly
        rows={2}
        className="block w-full rounded-lg border p-2"
        value={value}
        onFocus={(event) => event.currentTarget.select()}
      />
    </label>
  ) : (
    <button
      type="button"
      onClick={copy}
      className="inline-flex min-h-11 items-center rounded-xl border border-realtor-primary/20 px-4 text-sm font-semibold text-realtor-primary"
    >
      {state === "copied" ? "Copied" : label}
    </button>
  );
}

export default function TourPreview({ src, share }: { src: string; share: boolean }) {
  // Only embed the canonical iGUIDE player. Other providers remain ordinary links.
  const alias = parseIGuideAlias(src);
  if (!alias || iguideEmbedUrl(alias) !== src) return null;
  return (
    <div className="space-y-3">
      <iframe
        title="Virtual tour"
        className="block aspect-[16/10] min-h-[360px] max-h-[76dvh] w-full rounded-xl border-0 bg-stone-100"
        src={src}
        allowFullScreen
        allow="fullscreen; gyroscope; accelerometer"
        referrerPolicy="no-referrer"
      />
      {share && (
        <div className="flex flex-wrap items-center gap-2">
          <CopyEmbed value={src} label="Copy embed link" />
          <CopyEmbed value={iguideEmbedHtml(alias)} label="Copy embed code" />
        </div>
      )}
    </div>
  );
}
