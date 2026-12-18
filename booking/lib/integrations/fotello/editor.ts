// Shared, non-secret values for the studio editor. No customer or delivery fields.
export class EditorError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export const MAX_FILES = 360;
export const MAX_BYTES = 150 * 1024 * 1024;
export const FORMATS = ".arw,.cr2,.cr3,.dng,.nef,.orf,.raf,.rw2,.pef,.srw,.jpg,.jpeg,.tif,.tiff";
export const defaults = {
  style: "signature",
  shotType: "auto",
  perspective: false,
  exteriorSky: true,
  interiorSky: false,
  automations: false,
};
export type Settings = typeof defaults;
export type Source = { name: string; bytes: number; hash: string };
export type Exposure = Source & { uploadId?: string; ready?: true };
export type Shot = {
  count: number;
  status: "waiting" | "pending" | "in_progress" | "completed" | "failed" | "locked";
  editId?: string;
  variantId?: string;
};
export type Batch = { files: Exposure[]; shots: Shot[]; settings: Settings; cursor: number };
export type Session = {
  revision: string | null;
  listingId: string | null;
  batch: Batch | null;
  claim: "listing" | "edit" | null;
};
export type Counts = { total: number; processed: number };
export type Snapshot = Session & { canEdit: boolean; legacy: boolean; name: string };
export type Reply = { session: Snapshot; url?: string; counts?: Counts };
export const fresh: Session = { revision: null, listingId: null, batch: null, claim: null };
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new EditorError("Invalid request.");
  return value as Record<string, unknown>;
}
export function validId(id: unknown): boolean {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{8,100}$/.test(id);
}
export function listingId(value: unknown) {
  if (typeof value === "string") {
    const input = value.trim();
    if (validId(input)) return input;
    const match = input.match(
      /^https:\/\/app\.fotello\.co\/(?:dashboard\/)?listings\/([a-zA-Z0-9_-]{8,100})(?:\/shared)?\/?(?:[?#].*)?$/,
    );
    if (match) return match[1];
  }
  throw new EditorError("Paste a Fotello listing link or its ID.");
}
export function validateFile(name: string, bytes: number) {
  const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
  if (
    !name ||
    name.length > 160 ||
    /[\\/\p{Cc}]/u.test(name) ||
    name.startsWith(".") ||
    !FORMATS.split(",").includes(ext) ||
    !Number.isSafeInteger(bytes) ||
    bytes < 1 ||
    bytes > MAX_BYTES
  )
    throw new EditorError(
      "Choose supported RAW, JPEG or TIFF files up to 150 MB each, with simple filenames.",
    );
}
export function groupSizes(total: number, size: number) {
  return Array.from({ length: Math.ceil(total / size) }, (_, i) =>
    Math.min(size, total - i * size),
  );
}
export function newBatch(raw: Record<string, unknown>): Batch {
  if (!Array.isArray(raw.files) || !raw.files.length || raw.files.length > MAX_FILES)
    throw new EditorError("Choose 1 to " + MAX_FILES + " files.");
  const seen = new Set<string>();
  const files = raw.files.map((value) => {
    const { name, bytes, hash } = object(value);
    if (
      typeof name !== "string" ||
      typeof bytes !== "number" ||
      typeof hash !== "string" ||
      !/^[0-9a-f]{64}$/.test(hash)
    )
      throw new EditorError("Check the selected files.");
    validateFile(name, bytes);
    if (seen.has(hash))
      throw new EditorError(
        "The same photo was selected twice. Remove the duplicate and try again.",
      );
    seen.add(hash);
    return { name, bytes, hash };
  });
  if (!Array.isArray(raw.groups) || !raw.groups.length || raw.groups.length > files.length)
    throw new EditorError("Review your groups.");
  const shots = raw.groups.map((count: unknown): Shot => {
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 20)
      throw new EditorError("Each photo needs 1 to 20 exposures.");
    return { count, status: "waiting" };
  });
  if (shots.reduce((n, s) => n + s.count, 0) !== files.length)
    throw new EditorError("Group every file once.");
  const { style, shotType, perspective, exteriorSky, interiorSky, automations } = object(
    raw.settings,
  );
  if (
    typeof style !== "string" ||
    !["signature", "natural", "cinematic"].includes(style) ||
    typeof shotType !== "string" ||
    !["auto", "interior", "exterior"].includes(shotType) ||
    typeof perspective !== "boolean" ||
    typeof exteriorSky !== "boolean" ||
    typeof interiorSky !== "boolean" ||
    typeof automations !== "boolean"
  )
    throw new EditorError("Review your Fotello settings.");
  return {
    files,
    shots,
    settings: { style, shotType, perspective, exteriorSky, interiorSky, automations },
    cursor: 0,
  };
}
export function isProcessing(s: Shot) {
  return s.status === "pending" || s.status === "in_progress";
}
export function canSend(s: Session) {
  return (
    !!s.batch &&
    !s.claim &&
    s.batch.files.every((f) => f.ready) &&
    s.batch.shots.some((f) => f.status === "waiting") &&
    !s.batch.shots.some((f) => f.status === "locked" || f.status === "failed")
  );
}
