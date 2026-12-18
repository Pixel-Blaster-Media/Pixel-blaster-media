"use client";
import { useState } from "react";
import { ChevronDown, CornerDownRight, Upload } from "lucide-react";
import { changeBoundary, describeGroups } from "@/lib/integrations/fotello/brackets";
import {
  defaults,
  groupSizes,
  type Settings,
  type Source,
} from "@/lib/integrations/fotello/editor";

const field =
  "block mt-1 min-h-11 w-full min-w-0 rounded-md border border-realtor-primary/15 bg-white px-3 text-base font-normal";
const labels = {
  perspective: "Straighten verticals",
  exteriorSky: "Replace exterior skies",
  interiorSky: "Replace skies through windows",
  automations: "Use team automations",
};
export function EditSetup({
  files,
  suggested,
  onStart,
  onReset,
}: {
  files: Source[];
  suggested: number[];
  onStart: (groups: number[], settings: Settings) => void;
  onReset: () => void;
}) {
  const [groups, setGroups] = useState(suggested);
  const [preset, setPreset] = useState("auto");
  const [settings, setSettings] = useState(defaults);
  const invalid = groups.some((n) => n > 20);
  const starts = new Map<number, number>();
  let offset = 0;
  groups.forEach((n, i) => {
    starts.set(offset, i + 1);
    offset += n;
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-semibold">
            {files.length} files · {groups.length} {groups.length === 1 ? "edit" : "edits"}
          </h4>
          <p aria-live="polite" className="mt-1 text-sm font-medium text-realtor-primary">
            {describeGroups(groups)}
          </p>
        </div>
        <button
          type="button"
          className="min-h-11 text-sm font-semibold underline"
          onClick={onReset}
        >
          Change files
        </button>
      </div>
      <div className="grid items-end gap-3 md:grid-cols-3">
        <label className="min-w-0 text-sm font-semibold">
          HDR grouping
          <select
            className={field}
            value={preset}
            onChange={(e) => {
              const v = e.target.value;
              setPreset(v);
              setGroups(v === "auto" ? suggested : groupSizes(files.length, Number(v)));
            }}
          >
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
      {preset === "auto" && (
        <p className="text-sm text-realtor-muted">
          {suggested.some((n) => n > 1)
            ? "Grouped by capture time and exposure. Check the singles and brackets below."
            : "No clear brackets detected. Each file is a separate edit unless you group it."}
        </p>
      )}
      {Number(preset) > 1 && files.length % Number(preset) !== 0 && (
        <p className="text-sm text-amber-800" role="status">
          The last group is short. Check it before uploading.
        </p>
      )}
      <div className="overflow-hidden rounded-lg border border-realtor-primary/15">
        <div className="flex flex-wrap justify-between gap-2 bg-realtor-bg px-3 py-2 text-xs font-semibold">
          <span>Review groups</span>
          <span>Sorted by filename</span>
        </div>
        <ol className="max-h-64 divide-y overflow-auto" aria-label="Photo groups">
          {files.map((file, i) => (
            <li
              key={file.hash}
              className="flex min-w-0 flex-wrap items-center gap-x-3 px-3 text-sm"
            >
              <span className="w-10 shrink-0 font-semibold tabular-nums">
                {starts.has(i) ? (
                  "#" + starts.get(i)
                ) : (
                  <CornerDownRight aria-hidden size={15} className="ml-1 text-realtor-muted" />
                )}
              </span>
              <span className="min-w-0 flex-1 break-all py-2">
                {starts.has(i) && (
                  <span className="block text-xs font-semibold text-realtor-primary">
                    {groups[starts.get(i)! - 1] === 1
                      ? "Single"
                      : "HDR · " + groups[starts.get(i)! - 1] + " exposures"}
                  </span>
                )}
                {file.name}
              </span>
              {!!i && (
                <button
                  className="min-h-11 text-xs font-semibold underline"
                  type="button"
                  onClick={() => {
                    setPreset("custom");
                    setGroups(changeBoundary(groups, i));
                  }}
                >
                  {starts.has(i) ? "Join above" : "Split here"}
                </button>
              )}
            </li>
          ))}
        </ol>
      </div>
      {invalid && (
        <p role="alert" className="text-sm text-red-800">
          Split groups larger than 20 exposures.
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
          Exterior sky replacement is on, including for drone photos. Change it above to keep the original sky.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="studio-primary w-full sm:w-auto"
          disabled={invalid}
          onClick={() => onStart(groups, settings)}
        >
          <Upload size={17} />
          Upload to Fotello
        </button>
        <span className="text-sm text-realtor-muted">
          You’ll confirm fees before editing starts.
        </span>
      </div>
    </div>
  );
}
