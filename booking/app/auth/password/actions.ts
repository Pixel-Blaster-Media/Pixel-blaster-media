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

  const signIn = await signInWithPasswordREST(email, password);
  if (!signIn.ok) {
    if (signIn.error === "invalid_credentials") {
      return { error: "Email or password was not accepted." };
    }
    return { error: "The sign-in service is temporarily unavailable." };
  }

  try {
    await setSupabaseSessionCookie(signIn.tokens, email);
  } catch {
    return { error: "The authenticated session could not be established." };
  }

  // Let the browser install Set-Cookie before requesting the destination.
  // Next's internal redirect fetch can lose cookies across our proxy boundary.
  return { redirectTo: next };
}
