import { NextResponse, type NextRequest } from "next/server";

import { clearEmailReturn } from "@/lib/auth/email-return";
import { safePostAuthPath } from "@/lib/auth/account-destination";
import {
  COMPANY_WELCOME_PATH,
  companySignInPath,
} from "@/lib/platform/company-welcome";
import { publicRedirectOrigin } from "@/lib/security/canonical-app-origin";
import { getServerSupabase } from "@/lib/supabase/server";

/**
 * OAuth-style callback for Supabase magic links.
 *
 * Supabase appends `?code=...` to the redirect URL we set in
 * `signInWithOtp.options.emailRedirectTo`. We exchange that code for a
 * session (cookies are set by the supabase server client) and forward the
 * user on to wherever they were trying to go (`?next=...`).
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const origin = publicRedirectOrigin(url).origin;
  const code = url.searchParams.get("code");
  const providerError = url.searchParams.get("error");
  const next = safePostAuthPath(url.searchParams.get("next"));

  if (providerError || !code) {
    return signInFailure(
      next,
      origin,
      providerError ? "callback_failed" : "expired",
    );
  }

  const supabase = await getServerSupabase();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    console.error("[auth] exchangeCodeForSession failed", error.code);
    return signInFailure(next, origin, "expired");
  }

  await clearEmailReturn();
  return NextResponse.redirect(new URL(next, origin));
}

function signInFailure(next: string, origin: string, reason: string) {
  // A mail app may open the link in a browser without the original verifier.
  // Let this owner request a new link without going through account selection.
  if (next === COMPANY_WELCOME_PATH) {
    return NextResponse.redirect(new URL(companySignInPath("retry"), origin));
  }
  const failed = new URL("/auth/sign-in", origin);
  failed.searchParams.set("error", reason);
  applyAudience(failed, next, origin);
  return NextResponse.redirect(failed);
}

function applyAudience(destination: URL, next: string, origin: string): void {
  const continuation = new URL(next, origin);
  const audience = continuation.searchParams.get("audience");
  if (audience === "company" || audience === "realtor") {
    destination.searchParams.set("audience", audience);
  }
  const requested = safePostAuthPath(continuation.searchParams.get("next"));
  if (requested !== "/auth/continue") {
    destination.searchParams.set("next", requested);
  }
}
