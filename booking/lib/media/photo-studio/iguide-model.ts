// Bind the photographer's consent and the server request to the same OpenAI model.
export const IGUIDE_IMAGE_MODEL = "gpt-image-2.6-flare";
export const IGUIDE_IMAGE_PROVIDER = "OpenAI (GPT Image 2.6 Flare)";

// GPT Image takes multiples of 16. Keep the frame within the reviewer's 1%
// tolerance, without asking for a crop or unbounded auto resolution.
export function iguideEditSize({
  width,
  height,
}: {
  width: number;
  height: number;
}): string | null {
  if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0)) return null;
  const landscape = width >= height;
  const ratio = Math.max(width, height) / Math.min(width, height);
  if (ratio > 3) return null;
  const maxArea = 1536 * 1024;
  for (let long = Math.floor(Math.sqrt(maxArea * ratio) / 16) * 16; long >= 816; long -= 16) {
    const short = 16 * Math.round(long / (16 * ratio));
    if (long * short > maxArea || long * short < 655360 || long > 3 * short) continue;
    if (Math.abs(long / short / ratio - 1) > 0.008) continue;
    return landscape ? long + "x" + short : short + "x" + long;
  }
  return null;
}
