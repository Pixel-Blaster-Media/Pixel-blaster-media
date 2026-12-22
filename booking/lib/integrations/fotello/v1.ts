// Only constructed by the authenticated studio route. See https://app.fotello.co/api-docs
import { EditorError, validId, type Settings, type Shot } from "./editor.ts";

function unexpected(): never {
  throw new EditorError(
    "Fotello returned an unexpected response. Check the listing before continuing.",
    502,
  );
}
function id(value: unknown) {
  return typeof value === "string" && validId(value) ? value : unexpected();
}
function capability(value: unknown, uploadId?: string) {
  if (typeof value !== "string" || value.length > 8192) return unexpected();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return unexpected();
  }
  if (
    url.origin !== "https://storage.googleapis.com" ||
    url.username ||
    url.password ||
    url.hash ||
    !(url.searchParams.get("X-Goog-Signature") || url.searchParams.get("Signature")) ||
    (uploadId
      ? !url.pathname.startsWith("/fotello-uploads/" + uploadId + "/")
      : !/^\/fotello-(?:temp-downloads|data)\//.test(url.pathname))
  )
    return unexpected();
  return url.href;
}
const errors: Record<string, string> = {
  download_listing_still_enhancing: "Fotello is still editing. Check again in a few minutes.",
  download_watermarked_only: "Fotello excludes watermarked trial photos from downloads.",
  download_no_eligible_items: "Fotello has no downloadable photos for this listing yet.",
  photo_automations_not_enabled: "Your Fotello plan doesn’t include team automations.",
  postpaid_required: "Review this listing’s billing in Fotello.",
  subscription_required: "Check your Fotello subscription and photo limit.",
};
export function fotelloV1(token: string) {
  const key = token
    .trim()
    .replace(/^Bearer\s+/i, "")
    .replace(/\u0430/g, "a");
  if (!/^api-[a-z0-9_-]+$/i.test(key))
    throw new EditorError("Check the Fotello connection in Settings.", 503);
  async function request(path: string, body?: Record<string, unknown>) {
    try {
      const res = await fetch("https://api.fotello.co/v1/" + path, {
        method: body ? "POST" : "GET",
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(path === "prepare-download" ? 45000 : 15000),
      });
      const data: Record<string, unknown> = await res.json();
      if (!res.ok) {
        const code = typeof data?.code === "string" ? data.code : "";
        const message = Object.hasOwn(errors, code)
          ? errors[code]
          : res.status === 401 || res.status === 403
            ? "Check your Fotello team, API key and listing permissions."
            : res.status === 429
              ? "Fotello is busy. Please wait a minute."
              : "Fotello could not complete this request. Check your listing.";
        throw new EditorError(message, 502);
      }
      if (!data || typeof data !== "object") unexpected();
      return { data, status: res.status };
    } catch (error) {
      if (error instanceof EditorError) throw error;
      throw new EditorError("Couldn’t confirm the response from Fotello.", 502);
    }
  }
  return {
    async ticket(filename: string) {
      const { data } = await request("create-upload", { filename });
      const uploadId = id(data.id);
      return { uploadId, url: capability(data.url, uploadId) };
    },
    async create(name: string) {
      const { data, status } = await request("create-listing", { name });
      return status === 201 ? id(data.id) : unexpected();
    },
    async enhance(
      listing: string,
      uploads: string[],
      settings: Settings,
    ): Promise<Pick<Shot, "status" | "editId" | "variantId">> {
      const toggle = (value: boolean) => (value ? "on" : "off");
      const { data, status } = await request("create-enhance", {
        listing_id: id(listing),
        upload_ids: uploads.map(id),
        ...(settings.shotType === "auto" ? {} : { shot_type: settings.shotType }),
        preferences: {
          contrast_style: settings.style,
          perspective_correction: toggle(settings.perspective),
          exterior_sky_replacement: toggle(settings.exteriorSky),
          interior_sky_replacement: toggle(settings.interiorSky),
          use_automations: settings.automations,
        },
      });
      if (status === 200 && data.status === "locked")
        return { editId: id(data.id), status: "locked" };
      if (status !== 201) return unexpected();
      return { editId: id(data.id), variantId: id(data.variant_id), status: "pending" };
    },
    async poll(editId: string) {
      const { data } = await request("get-enhance?id=" + id(editId));
      const status = data.status;
      if (
        data.id !== editId ||
        (status !== "pending" &&
          status !== "in_progress" &&
          status !== "failed" &&
          status !== "completed")
      )
        return unexpected();
      return { status: status as Shot["status"], variantId: id(data.variant_id) };
    },
    async download(listing: string, variant?: string, size: "original" | "mls" = "original") {
      const { data } = await request("prepare-download", {
        listing_id: id(listing),
        sections: ["photos"],
        photo_formats: [size],
        ...(variant ? { filters: { variant_ids: [id(variant)] } } : {}),
      });
      const { processed_items: processed, total_items: total } = data;
      if (
        typeof processed !== "number" ||
        typeof total !== "number" ||
        !Number.isSafeInteger(processed) ||
        !Number.isSafeInteger(total) ||
        processed < 1 ||
        processed > total ||
        (variant && total !== 1)
      )
        return unexpected();
      return { counts: { processed, total }, url: capability(data.download_url) };
    },
  };
}
export type FotelloV1 = ReturnType<typeof fotelloV1>;
