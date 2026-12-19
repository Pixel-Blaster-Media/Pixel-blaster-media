import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/require-admin";
import { finalsRequestSameOrigin } from "@/lib/security/finals-request-origin";
import { allowed, begin, connectionConfig } from "@/lib/integrations/lightroom/oauth";
import { disconnect, setAutomatic } from "@/lib/integrations/lightroom/account";

export async function POST(request: Request) {
  const c = connectionConfig();
  try {
    if (!c || !(await finalsRequestSameOrigin(request)) || !allowed(c, await requireAdmin("json")))
      return new Response(null, { status: 403 });
    const query = new URL(request.url).searchParams;
    const automatic = query.get("automatic");
    if (c.testOnly && automatic !== null) return new Response(null, { status: 403 });
    if (automatic === "on" || automatic === "off") {
      await setAutomatic(c, automatic === "on");
      const response = NextResponse.redirect(c.origin + "/admin/settings/integrations#lightroom", 303);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    const stop = query.get("disconnect") === "1";
    const flow = begin(c);
    if (stop) await disconnect(c);
    const response = stop
      ? NextResponse.redirect(c.origin + "/admin/settings/integrations#lightroom", 303)
      : NextResponse.json({ url: flow.url });
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.cookies.set("__Host-pbm-lr", stop ? "" : flow.cookie, {
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: stop ? 0 : 600,
    });
    return response;
  } catch {
    return new Response("Sign in and check Lightroom settings.", { status: 403 });
  }
}
