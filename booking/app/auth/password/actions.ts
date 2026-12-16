"use server";

import { safePostAuthPath } from "@/lib/auth/account-destination";
import {
  setSupabaseSessionCookie,
  signInWithPasswordREST,
} from "@/lib/auth/set-session-cookie";

export interface PasswordSignInState {
  error?: string;
  redirectTo?: string;
}

/**
 * Exchanges credentials directly with Supabase, then verifies the issued
 * access token before installing the shared SSR session cookie.
 */
export async function signInWithPassword(
  _prev: PasswordSignInState | null,
  formData: FormData,
): Promise<PasswordSignInState> {
  const email = ((formData.get("email") as string | null) ?? "")
    .trim()
    .toLowerCase();
  const password = (
    (formData.get("password") as string | null) ?? ""
  ).toString();
  const next = safePostAuthPath(
    ((formData.get("next") as string | null) ?? "/admin").trim(),
  );

  if (!email || !password) {
    return { error: "Email and password are both required." };
  }

  if (!email.includes("@") && next.startsWith("/auth/continue?audience=realtor&")) {
    const { signInForPortalPhone } = await import("../../book/confirm/sign-in");
    const phone = await signInForPortalPhone(email, password);
    return phone.ok ? { redirectTo: next } : { error: phone.error };
  }

  let alias: { id: string; email: string } | null = null;
  if (process.env.REALTOR_CONTACT_METHODS === "1" && next.startsWith("/auth/continue?audience=realtor&")) {
    try {
      const { portalEmailAlias } = await import("@/lib/realtors/sign-in-methods");
      alias = await portalEmailAlias(email);
    } catch {
      // A primary email can still use the ordinary Auth path during an outage.
    }
  }
  const signIn = await signInWithPasswordREST(alias?.email ?? email, password);
  if (!signIn.ok) {
    if (signIn.error === "invalid_credentials") {
      return { error: "Email or password was not accepted." };
    }
    return { error: "The sign-in service is temporarily unavailable." };
  }

  try {
    if (alias) {
      const { getServerSupabase } = await import("@/lib/supabase/server");
      const { requireVerifiedAccessToken } = await import("@/lib/auth/verified-access-token");
      const api = await getServerSupabase();
      const user = await requireVerifiedAccessToken(signIn.tokens.access_token, token => api.auth.getUser(token));
      if (user.id !== alias.id || user.email?.toLowerCase() !== alias.email.toLowerCase()) {
        return { error: "Email or password was not accepted." };
      }
      await setSupabaseSessionCookie(signIn.tokens, alias.email, user);
    } else {
      await setSupabaseSessionCookie(signIn.tokens, email);
    }
  } catch {
    return { error: "The authenticated session could not be established." };
  }

  // Let the browser install Set-Cookie before requesting the destination.
  // Next's internal redirect fetch can lose cookies across our proxy boundary.
  return { redirectTo: next };
}
