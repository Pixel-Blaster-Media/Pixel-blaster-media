import { videoResponse } from "@/lib/booking/video-access";

export const dynamic = "force-dynamic";
export async function GET(
  request: Request,
  context: { params: Promise<{ key: string }> },
) {
  return videoResponse(request, await context.params);
}
