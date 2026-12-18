import "server-only";
import { PHOTO_STUDIO_MODEL, PHOTO_STUDIO_QUALITY } from "./model";
import { boundedPhotoBytes } from "./core";

export async function editListingStudioPhoto(key: string, jpeg: Buffer, prompt: string, reference: Buffer | undefined, projectId: string) {
  if (!/^proj_[A-Za-z0-9]{10,64}$/.test(projectId)) throw new Error("studio_provider_project");
  const form = new FormData();
  form.set("model", PHOTO_STUDIO_MODEL);
  form.set("prompt", prompt);
  form.set("quality", PHOTO_STUDIO_QUALITY);
  form.set("size", "auto");
  form.set("output_format", "jpeg");
  form.set("image[]", new Blob([new Uint8Array(jpeg)], {type: "image/jpeg"}), "property.jpg");
  if (reference) form.append("image[]", new Blob([new Uint8Array(reference)], {type: "image/jpeg"}), "furnishing-reference.jpg");
  const response = await fetch("https://api.openai.com/v1/images/edits", {
    method: "POST", headers: {Authorization: `Bearer ${key}`, "OpenAI-Project": projectId}, body: form,
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(150_000),
  });
  return readImageResult(response);
}

// The model lookup sends no photo, prompt or listing data and generates no
// image. A valid key alone cannot prove remaining credit or permission to edit.
export async function canAccessIGuideModel(key: string) {
  try {
    const response = await fetch("https://api.openai.com/v1/models/" + PHOTO_STUDIO_MODEL, {
      method: "GET", headers: { Authorization: "Bearer " + key },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const model = JSON.parse((await boundedPhotoBytes(response, 65536)).toString("utf8"));
    return model?.id === PHOTO_STUDIO_MODEL;
  } catch {
    return false;
  }
}

// One bounded image edit, no alternate provider or automatic retry.
export async function editIGuidePhoto(key: string, jpeg: Buffer, prompt: string, size: string, safetyId: string) {
  const form = new FormData();
  form.set("model", PHOTO_STUDIO_MODEL);
  form.set("prompt", prompt);
  form.set("quality", PHOTO_STUDIO_QUALITY);
  form.set("size", size);
  form.set("output_format", "jpeg");
  form.set("safety_identifier", safetyId);
  form.set("n", "1");
  form.set("image", new Blob([new Uint8Array(jpeg)], {type:"image/jpeg"}), "room.jpg");
  const response = await fetch("https://api.openai.com/v1/images/edits", {
    method: "POST", headers: {Authorization: "Bearer " + key}, body: form,
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(150_000),
  });
  return readImageResult(response);
}

async function readImageResult(response: Response) {
  const data: unknown = JSON.parse((await boundedPhotoBytes(response, 10_000_000)).toString("utf8"));
  if (!data || typeof data !== "object" || !("data" in data) || !Array.isArray(data.data) || data.data.length !== 1) throw new Error("studio_provider_response");
  const image = data.data[0]?.b64_json;
  if (typeof image !== "string" || !image.length || image.length > 9_000_000) throw new Error("studio_provider_image");
  return Buffer.from(image, "base64");
}
