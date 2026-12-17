import { getCurrentUserResult } from "@/lib/auth/current-user";
import { downloadIGuidePhotos } from "@/lib/booking/iguide-download";
import { unavailablePhotos } from "@/lib/media/gallery-download";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request, { params }: { params: Promise<{ bookingId: string }> }) {
  try {
    const user = await getCurrentUserResult();
    if (user.kind !== "active" || user.profile.archivedAt) return unavailablePhotos();
    return (
      (await downloadIGuidePhotos(
        user.profile,
        (await params).bookingId,
        new URL(request.url).searchParams,
        request.signal,
      )) ?? unavailablePhotos()
    );
  } catch {
    return new Response("Couldn’t prepare these photos. Refresh the listing and try again.", {
      status: 503,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
}
