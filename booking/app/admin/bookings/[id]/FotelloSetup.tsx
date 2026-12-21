"use client";
import { useState } from "react";
import { ChevronDown, Files, Layers, Plus, Upload } from "lucide-react";
import { changeBoundary, describeGroups, reviewGroups } from "@/lib/integrations/fotello/brackets";
import type { LocalPhoto } from "@/lib/integrations/fotello/preview";
import { PhotoGrid } from "./FotelloPhotos";
import { defaults, groupSizes, MAX_FILES, type Settings } from "@/lib/integrations/fotello/editor";

const field =
  "block mt-1 min-h-11 w-full min-w-0 rounded-md border border-realtor-primary/15 bg-white px-3 text-base font-normal";
const labels = {
  perspective: "Straighten verticals",
  exteriorSky: "Replace exterior skies",
  interiorSky: "Replace skies through windows",
  automations: "Use team automations",
};
export function EditSetup({
  picks,
  onStart,
  onAdd,
  onCancel,
}: {
  picks: { photos: LocalPhoto[]; suggested: number[] }[];
  onStart: (photos: LocalPhoto[], groups: number[], settings: Settings) => void;
  onAdd: () => void;
  onCancel: () => void;
}) {
  const [layout, setLayout] = useState<string | { sizes: number[]; pickCount: number }>("auto");
  const preset = typeof layout === "string" ? layout : "custom";
  const photos = picks.flatMap((pick) => pick.photos);
  // New folders never complete a short bracket from a previous file picker.
  // Keep any manual splits/joins and use camera data for appended photos.
  const groups =
    typeof layout === "string"
      ? picks.flatMap((pick) =>
          preset === "auto" ? pick.suggested : groupSizes(pick.photos.length, Number(preset)),
        )
      : [...layout.sizes, ...picks.slice(layout.pickCount).flatMap((pick) => pick.suggested)];
  const [settings, setSettings] = useState(defaults);
  const [byFile, setByFile] = useState(false);
  const [skipped, setSkipped] = useState(new Set<LocalPhoto>());
  const plan = reviewGroups(photos, groups, skipped);
  const invalid = plan.groups.some((n) => n > 20);
  function toggle(items: LocalPhoto[], include: boolean) {
    setSkipped((previous) => {
      const next = new Set(previous);
      for (const item of items) {
        if (include) next.delete(item);
        else next.add(item);
      }
      return next;
    });
  }
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <div role="status">
          <h4 className="font-semibold">
            {plan.photos.length} of {photos.length} {photos.length === 1 ? "file" : "files"} selected
          </h4>
          <p className="mt-1 text-sm text-realtor-muted">
            {describeGroups(plan.groups) || "Choose at least one photo to upload."}
          </p>
        </div>
        <button
          type="button"
          className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold disabled:opacity-50"
          disabled={photos.length >= MAX_FILES}
          onClick={onAdd}
        >
          <Plus size={16} /> Add photos
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <div role="group" aria-label="Photo view" className="flex rounded-lg bg-realtor-soft p-1">
          {([false, true] as const).map((all) => (
            <button
              key={String(all)}
              type="button"
              aria-pressed={byFile === all}
              className={
                "flex min-h-11 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-semibold " +
                (byFile === all ? "bg-white shadow-sm" : "text-realtor-muted")
              }
              onClick={() => setByFile(all)}
            >
              {all ? <Files size={16} /> : <Layers size={16} />}
              {all ? "All files" : "By edit"}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-sm font-semibold">
          <button
            type="button"
            className="min-h-11 disabled:opacity-40"
            disabled={!skipped.size}
            onClick={() => setSkipped(new Set())}
          >
            Select all
          </button>
          <button
            type="button"
            className="min-h-11 disabled:opacity-40"
            disabled={!plan.photos.length}
            onClick={() => setSkipped(new Set(photos))}
          >
            Clear
          </button>
        </div>
      </div>
      <p className="text-sm text-realtor-muted">
        {byFile
          ? "Check individual files or adjust their groups."
          : "Tap to include or skip a photo or an entire HDR set."}
      </p>
      <PhotoGrid
        key={String(byFile)}
        rows={plan.rows}
        skipped={skipped}
        byFile={byFile}
        toggle={toggle}
        adjust={(index) => {
          setLayout({ sizes: changeBoundary(groups, index), pickCount: picks.length });
        }}
      />
      {plan.partial && (
        <p role="status" className="text-sm text-amber-900">
          Some HDR sets have unchecked exposures. Only checked files will upload. A single remaining
          exposure counts as a single photo.
        </p>
      )}
      <div className="grid items-end gap-3 md:grid-cols-3">
        <label className="min-w-0 text-sm font-semibold">
          HDR grouping
          <select className={field} value={preset} onChange={(e) => setLayout(e.target.value)}>
            <option value="auto">Auto · camera data</option>
            <option value="1">Single photos</option>
            {[3, 5, 7].map((n) => (
              <option key={n} value={n}>
                {n} exposures
              </option>
            ))}
            {preset === "custom" && <option value="custom">Custom groups</option>}
          </select>
        </label>
        <label className="min-w-0 text-sm font-semibold">
          Editing style
          <select
            className={field}
            value={settings.style}
            onChange={(e) => setSettings({ ...settings, style: e.target.value })}
          >
            <option value="signature">Signature</option>
            <option value="natural">Natural</option>
            <option value="cinematic">Cinematic</option>
          </select>
        </label>
        <label className="min-w-0 text-sm font-semibold">
          Location
          <select
            className={field}
            value={settings.shotType}
            onChange={(e) => setSettings({ ...settings, shotType: e.target.value })}
          >
            <option value="auto">Auto · per photo</option>
            <option value="interior">Interior</option>
            <option value="exterior">Exterior</option>
          </select>
        </label>
      </div>
      {preset === "auto" && !groups.some((n) => n > 1) && photos.length > 1 && (
        <p className="text-sm text-realtor-muted">
          No clear brackets detected. Choose a group size or join photos in All files.
        </p>
      )}
      {Number(preset) > 1 && groups.some((n) => n !== Number(preset)) && (
        <p className="text-sm text-amber-800" role="status">
          A group is short. Check it before uploading.
        </p>
      )}
      {invalid && (
        <p role="alert" className="text-sm text-red-800">
          Open All files to split groups larger than 20 exposures.
        </p>
      )}
      <details className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
          Sky, perspective & automations <ChevronDown size={16} />
        </summary>
        <div className="grid sm:grid-cols-2">
          {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
            <label key={k} className="flex min-h-11 items-center gap-2">
              <input
                className="size-4 shrink-0 accent-realtor-primary"
                type="checkbox"
                checked={settings[k]}
                onChange={(e) => setSettings({ ...settings, [k]: e.target.checked })}
              />
              {labels[k]}
            </label>
          ))}
        </div>
        {settings.automations && (
          <p className="text-realtor-muted">
            Requires Fotello automations. Saved team preferences override matching settings here.
          </p>
        )}
      </details>
      {settings.exteriorSky && !settings.automations && settings.shotType !== "interior" && (
        <p className="text-sm text-realtor-muted">
          Exterior sky replacement is on, including for drone photos. Change it above to keep the
          original sky.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          className="studio-primary grow sm:grow-0"
          disabled={invalid || !plan.photos.length}
          onClick={() => onStart(plan.photos, plan.groups, settings)}
        >
          <Upload size={17} />
          Upload to Fotello
        </button>
        <button type="button" className="min-h-11 text-sm font-semibold underline" onClick={onCancel}>
          Cancel
        </button>
        <span className="text-sm text-realtor-muted" aria-live="polite">
          {plan.photos.length} {plan.photos.length === 1 ? "file" : "files"} · {plan.groups.length}{" "}
          {plan.groups.length === 1 ? "edit" : "edits"}. You’ll confirm fees before editing starts.
        </span>
      </div>
    </div>
  );
}
