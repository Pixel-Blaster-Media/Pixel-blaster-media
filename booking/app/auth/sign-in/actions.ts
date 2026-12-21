"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { safePostAuthPath } from "@/lib/auth/account-destination";
import { beginEmailReturn } from "@/lib/auth/email-return";
import {
  COMPANY_WELCOME_PATH,
  companySignInPath,
} from "@/lib/platform/company-welcome";
import { getServerSupabase } from "@/lib/supabase/server";

export interface SignInState {
  error?: string;
}

/**
 * Send a magic link to the user's email. Both admins and realtors use the
 * same flow — the role gate happens later in the /admin layout.
 *
 * `next` is preserved through the magic-link round-trip so the user lands
 * back on whatever they were trying to reach.
 */
export async function sendMagicLink(
  _prev: SignInState | null,
  formData: FormData,
): Promise<SignInState> {
  const email = ((formData.get("email") as string | null) ?? "")
    .trim()
    .toLowerCase();
  const next = safePostAuthPath(
    ((formData.get("next") as string | null) ?? "/auth/continue").trim(),
  );

  if (!email) {
    return { error: "Please enter your email." };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "That email doesn't look right." };
  }

  // A linked email may request a sign-in link, but only the primary
  // Auth inbox receives it. Do not expose that inbox in the redirect.
  let recipient = email;
  if (process.env.REALTOR_CONTACT_METHODS === "1" && next.startsWith("/auth/continue?audience=realtor&")) {
    try {
      const { portalEmailAlias } = await import("@/lib/realtors/sign-in-methods");
      recipient = (await portalEmailAlias(email))?.email ?? email;
    } catch {
      // Keep the normal primary-email path available during an outage.
    }
  }
  const supabase = await getServerSupabase();
  const headerStore = await headers();
  const origin =
    process.env.NEXT_PUBLIC_APP_URL ??
    headerStore.get("origin") ??
    `https://${headerStore.get("host") ?? "localhost:3000"}`;

  const callback = new URL("/auth/callback", origin);
  callback.searchParams.set("next", next);

  const remember = await beginEmailReturn();
  const { error } = await supabase.auth.signInWithOtp({
    email: recipient,
    options: {
      emailRedirectTo: callback.toString(),
      // Don't auto-create accounts from a sign-in attempt — admins/realtors
      // are provisioned by the accept-booking flow or by hand. This prevents
      // random visitors from spinning up empty accounts via the form.
      shouldCreateUser: false,
    },
  });

  remember({ kind: "login", next });
  if (error) {
    // Don't leak whether the email exists — we get the same UX either way.
    console.warn("[auth] signInWithOtp returned error", error.code);
  }

  if (next === COMPANY_WELCOME_PATH) {
    // Same response for delivery, rate limiting and unknown addresses. Do
    // not put a private invitation address in the URL or promise delivery.
    redirect(companySignInPath("requested"));
  }
  redirect(`/auth/check-email?email=${encodeURIComponent(email)}`);
}
