import "server-only";
import { boundedPhotoBytes, PHOTO_STUDIO_MODEL } from "./core";

export async function editListingStudioPhoto(key: string, jpeg: Buffer, prompt: string, reference: Buffer | undefined, projectId: string) {
  if (!/^proj_[A-Za-z0-9]{10,64}$/.test(projectId)) throw new Error("studio_provider_project");
  const form = new FormData();
  form.set("model", PHOTO_STUDIO_MODEL);
  form.set("prompt", prompt);
  form.set("quality", "medium");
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

// No fallback, automatic retry, public image URL, or user-provided prompt. The
// dedicated, expiring Gateway key only exists on the server.
export async function editIGuidePhoto(key: string, jpeg: Buffer, prompt: string) {
  const form = new FormData();
  form.set("model", "openai/gpt-image-2");
  form.set("prompt", prompt);
  form.set("quality", "medium");
  form.set("size", "auto");
  form.set("n", "1");
  form.set("output_format", "jpeg");
  form.set("image", new Blob([new Uint8Array(jpeg)], {type:"image/jpeg"}), "room.jpg");
  const response = await fetch("https://ai-gateway.vercel.sh/v1/images/edits", {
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
