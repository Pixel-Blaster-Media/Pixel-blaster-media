import { requireUser } from "@/lib/auth/require-user";
import { downloadReport } from "@/lib/booking/iguide-report-download";
import { UUID } from "@/lib/media/finals/manifest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Params = { bookingId: string; document: string };

export async function GET(request: Request, { params }: { params: Promise<Params> }) {
  const { bookingId, document } = await params;
  if (!UUID.test(bookingId) || !/^[a-f0-9]{24}-[\w-]{1,140}\.(pdf|zip|jpe?g)$/i.test(document))
    return new Response("File unavailable.", { status: 404, headers: { "Cache-Control": "private, no-store" } });

  const viewer = await requireUser("/portal/delivery/" + bookingId + "/" + document);
  return downloadReport(viewer, bookingId, document, request.signal);
}
