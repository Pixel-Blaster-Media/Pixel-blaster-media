import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/auth/require-admin";
import { allowed, checkCallback, connectionConfig } from "@/lib/integrations/lightroom/oauth";
import { connect } from "@/lib/integrations/lightroom/account";

export async function GET(request: NextRequest) {
  const c = connectionConfig();
  if (!c) return new Response(null, { status: 404 });
  let status = "failed";
  try {
    const user = await requireAdmin("json");
    if (allowed(c, user)) {
      const grant = checkCallback(request.cookies.get("__Host-pbm-lr")?.value, request.nextUrl.searchParams);
      await connect(c, grant);
      status = "connected";
    }
  } catch {
    /* Authorization codes, tokens and provider errors must never enter the page or logs. */
  }
  const response = NextResponse.redirect(
    c.origin + "/admin/settings/integrations?lightroom=" + status + "#lightroom",
    303,
  );
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.cookies.set("__Host-pbm-lr", "", {
    secure: true,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
