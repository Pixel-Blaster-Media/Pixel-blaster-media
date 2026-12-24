import { resolveVideoDownload } from "@/lib/booking/dropbox-download";

export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const url = await resolveVideoDownload((await params).token);
  if (!url) {
    return new Response("This video link is unavailable. Ask the studio for an updated link.", {
      status: 404, headers,
    });
  }
  return new Response(null, { status: 302, headers: { ...headers, Location: url } });
}
