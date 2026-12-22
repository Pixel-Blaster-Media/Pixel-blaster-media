export type CatalogCoverage = {
  slug: string;
  name: string;
  is_photo: boolean;
  is_iguide: boolean;
  is_video: boolean;
  is_aerial: boolean;
};
export type Evidence = {
  photos: number;
  external: boolean;
  tours: number;
  plans: number;
  videos: number;
  reelOnly?: boolean;
  aerial: boolean;
  staged: boolean;
  linked: boolean;
  packageType?: string | null;
  requests: number;
};
export type Check = {
  label: string;
  state: "ready" | "missing" | "confirm";
  tab: string;
  hint: string;
  canWait?: true;
};

const defaults: Record<string, string[]> = {
  photos: ["photos"],
  residential_photography: ["photos"],
  real_estate_photos: ["photos"],
  interior_retakes: ["photos"],
  exterior_retakes: ["photos"],
  iguide_tour: ["tour"],
  iguide_measurements: ["tour"],
  floor_plan: ["plans"],
  social_media_reel: ["reel"],
  video_tour: ["video"],
  walkthrough_video: ["video"],
  drone: ["aerial"],
  aerial_add_on: ["aerial"],
  aerial_photography: ["aerial"],
  on_camera: ["video", "camera"],
  twilight: ["photos", "twilight"],
  virtual_staging: ["photos", "stage"],
  rush_24h: [],
  blue_print: ["photos", "tour"],
  social_media_special: ["photos", "tour", "reel"],
  social_media_plus: ["photos", "tour", "video"],
  ultimate: ["photos", "tour", "reel", "video"],
};

// The catalogue describes products. Only the current delivery projection proves
// that the realtor can actually receive them. A photo can't prove it's aerial.
export function checklist(order: string[], catalog: CatalogCoverage[], e: Evidence): Check[] {
  const required = new Set<string>(),
    manual = new Set<string>();
  for (const slug of order) {
    const item = catalog.find((c) => c.slug === slug);
    const fallback = Object.hasOwn(defaults, slug) ? defaults[slug] : undefined;
    if (fallback) for (const key of fallback) required.add(key);
    if (item) {
      if (item.is_photo && !item.is_aerial) required.add("photos");
      if (item.is_iguide && slug !== "floor_plan") required.add("tour");
      if (item.is_video && !fallback?.includes("reel")) required.add("video");
      // In a photo bundle aerials are delivered in the same gallery. Keep
      // independently ordered drone work on the review, even alongside a bundle.
      if (item.is_aerial && !fallback?.includes("photos")) required.add("aerial");
    }
    if (!fallback && !(item?.is_photo || item?.is_video || item?.is_aerial || item?.is_iguide))
      manual.add(item?.name || slug.replaceAll("_", " "));
  }
  if (required.has("tour") && e.packageType?.toLowerCase() !== "radix") required.add("plans");
  const checks: Check[] = [];
  const add = (label: string, tab: string, ok: boolean, hint: string, confirm = false) => {
    checks.push({
      label,
      tab,
      state: ok ? "ready" : confirm ? "confirm" : "missing",
      hint: ok && label !== "Listing photos" ? "Ready" : hint,
    });
  };
  const photo = e.photos > 0 || e.external;
  const any = !!(photo || e.tours || e.plans || e.videos || e.aerial);
  if (required.has("photos"))
    add(
      "Listing photos",
      "media",
      e.photos > 0,
      e.photos
        ? e.photos + " visible"
        : e.external
          ? "Verify the external photo package"
          : "Add or restore finished photos",
      e.external,
    );
  if (required.has("tour"))
    add("Virtual tour", "tours", !!e.tours, e.linked ? "Waiting for iGUIDE" : "Link the tour");
  if (required.has("plans"))
    add("Floor plans", "plans", !!e.plans, e.linked ? "Waiting for floor plans" : "Add floor plans");
  const both = required.has("video") && required.has("reel");
  // When the reel was delivered first, the tour is still outstanding.
  const reelFirst = both && e.videos === 1 && e.reelOnly;
  if (required.has("video")) add("Video tour", "videos", e.videos >= 1 && !reelFirst, "Add video");
  if (required.has("reel"))
    add(
      "Social reel",
      "videos",
      reelFirst || e.videos >= (both ? 2 : 1),
      both ? "Add a separate reel" : "Add the reel",
    );
  if (required.has("aerial"))
    add(
      "Drone add-on",
      e.aerial ? "videos" : "media",
      e.aerial,
      photo || e.videos ? "Confirm drone coverage is included" : "Add aerial photos or video",
      photo || !!e.videos,
    );
  if (required.has("stage"))
    add(
      "Virtual staging",
      "media",
      e.staged,
      photo ? "Confirm the delivered photos include labelled staging" : "Add staged photos",
      photo,
    );
  if (required.has("twilight")) add("Twilight exterior", "media", false, "Confirm the twilight shots", photo);
  if (required.has("camera")) add("On camera", "videos", false, "Confirm the on-camera segment", !!e.videos);
  if (!checks.length && !manual.size) manual.add("Order contents");
  for (const label of manual)
    add(label, "details", false, any ? "Confirm this item was fulfilled" : "Add the ordered media", any);
  // Only missing products can wait, and only when the realtor would receive
  // real media. Keep them missing for order tracking and readiness alerts.
  if (any) {
    for (const check of checks) if (check.state === "missing") check.canWait = true;
  }
  if (e.requests)
    add(
      "Photo requests",
      "media",
      false,
      "Review " + e.requests + " open request" + (e.requests === 1 ? "" : "s"),
    );
  return checks;
}
export function summary(checks: Check[], download: boolean) {
  const required = checks.find((c) => c.state === "missing" && !c.canWait);
  if (required) return required.hint;
  if (!download) return "Enable downloads";
  if (checks.some((c) => c.canWait)) return "Ready for partial delivery";
  return checks.some((c) => c.state === "confirm") ? "Review before sending" : "Ready to send";
}

export function mailCopies(text: string) {
  if (typeof text !== "string" || text.length > 2000) throw Error("Invalid CCs");
  const copies = Array.from(
    new Set(
      text
        .toLowerCase()
        .split(/[\s,;]+/)
        .filter(Boolean),
    ),
  );
  if (copies.length > 10 || copies.some((v) => !validEmail(v))) throw Error("Invalid CCs");
  return copies;
}
export const validEmail = (s: string) =>
  typeof s === "string" && s.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(s);

// Interpret the wall clock in Toronto even when the studio is travelling.
// Reject nonexistent and ambiguous times on daylight saving transitions.
export function localTime(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((v) => [v.type, v.value]));
  return p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute;
}
export function tomorrowMorning(now = new Date()) {
  const day = new Date(localTime(now).slice(0, 10) + "T12:00:00Z");
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10) + "T08:00";
}
export function scheduleTime(value: string, now = Date.now()) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return null;
  const times = ["-04:00", "-05:00"]
    .map((offset) => new Date(value + ":00" + offset))
    .filter((d) => Number.isFinite(+d) && localTime(d) === value);
  return times.length === 1 && +times[0] > now ? times[0].toISOString() : null;
}
