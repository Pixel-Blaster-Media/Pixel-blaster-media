import {
  PHOTO_STUDIO_STYLES,
  ROOM_TYPES,
  ROOM_DESCRIPTIONS,
  STYLE_DETAILS,
  type Room,
  type Style,
} from "./options.ts";

export type Angle = { id: string; name: string; url: string };
export type StagingPlan = { room: Room; style: Style; declutter: boolean };

export function stagingRequest(value: unknown) {
  if (typeof value !== "string") return null;
  const [r, s] = value.split(" · ");
  const room = ROOM_TYPES.find((name) => name === r);
  const style = PHOTO_STUDIO_STYLES.find((name) => name === s);
  if (!room || !style || value !== room + " · " + style) return null;
  return { room, style, note: "Virtual staging · " + value };
}

export function stagingInstructions(names: string[], { room, style, declutter }: StagingPlan) {
  return [
    (declutter ? "Declutter" : "Virtual staging") + " · " + room,
    "Reference photo · " + names[0],
    names.length > 1 ? "Other views of the same room · " + names.slice(1).join(", ") : "",
    declutter
      ? "Remove loose clutter only. Preserve the furniture, fixtures and actual condition of the room in every view."
      : [
          style,
          STYLE_DETAILS[style].description,
          ROOM_DESCRIPTIONS[room],
          "Use the same furniture, finishes and placement across all views. Leave walkways open.",
        ].join(" "),
    "Preserve the camera angle, dimensions, doors, windows, permanent features and visible defects.",
    "Keep the originals. Label each edited copy " +
      (declutter ? "Digitally decluttered." : "Virtually staged."),
  ]
    .filter(Boolean)
    .join("\n\n");
}

// Reuse the authenticated single-photo route, including its hidden-photo and
// permission checks. Reject changed numbering instead of handing off the wrong brief.
export async function stagingArchive(
  bookingId: string,
  angles: Angle[],
  plan: StagingPlan,
  signal: AbortSignal,
) {
  if (
    !angles.length ||
    angles.length > 5 ||
    new Set(angles.map((a) => a.id)).size !== angles.length ||
    new Set(angles.map((a) => a.name)).size !== angles.length ||
    angles.some((a) => !/^[0-9a-f]{32}$/.test(a.id) || !/^\d{3,4}\.jpg$/.test(a.name))
  )
    throw Error("Invalid selection");

  const { strToU8, zipSync } = await import("fflate");
  const files: Record<string, Uint8Array> = {
    "instructions.txt": strToU8(
      stagingInstructions(
        angles.map((a) => a.name),
        plan,
      ),
    ),
  };
  let bytes = 0;
  for (const { id, name } of angles) {
    const res = await fetch(
      "/api/bookings/" + encodeURIComponent(bookingId) + "/iguide-photos?single=" + id,
      {
        signal,
        cache: "no-store",
        mode: "same-origin",
        redirect: "error",
      },
    );
    const length = res.headers.get("content-length");
    if (
      !res.ok ||
      res.headers.get("content-type") !== "image/jpeg" ||
      res.headers.get("content-disposition") !== 'attachment; filename="' + name + '"' ||
      Number(length) > 33554432 ||
      bytes + Number(length) > 67108864
    )
      throw Error("Photo unavailable");
    files[name] = new Uint8Array(await res.arrayBuffer());
    if (
      (length !== null && files[name].length !== Number(length)) ||
      files[name].length > 33554432 ||
      bytes + files[name].length > 67108864 ||
      files[name][0] !== 255 ||
      files[name][1] !== 216
    )
      throw Error("Invalid photo");
    bytes += files[name].length;
  }
  signal.throwIfAborted();
  return zipSync(files, { level: 0 });
}
