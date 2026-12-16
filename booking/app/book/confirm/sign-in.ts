"use server";

import { requireVerifiedAccessToken } from "@/lib/auth/verified-access-token";
import { setSupabaseSessionCookie, signInWithPasswordREST } from "@/lib/auth/set-session-cookie";
import { hasActivePrivateWizardDraft } from "@/lib/booking/wizard-draft";
import { resolvePublicBookingOrganization } from "@/lib/organizations/public-booking";
import { getServerSupabase, getServiceSupabase } from "@/lib/supabase/server";

type Result = { ok: true } | { ok: false; error: string };
const denied = {
  ok: false,
  error: "We couldn’t sign you in. Check your details and password, or switch sign-in methods.",
} as const;

// This is a sign-in only. Never return a lookup result, queue an email, or book a slot.
export async function signInForBooking(_: Result | null, data: FormData): Promise<Result> {
  return authenticateRealtor(data, "booking");
}

// A portal sign-in can only use the default studio and a phone number.
// This action returns no profile data. Booking still needs its own active draft.
export async function signInForPortalPhone(phone: string, password: string): Promise<Result> {
  if (typeof phone !== "string" || typeof password !== "string" || phone.includes("@")) return denied;
  const data = new FormData();
  data.set("login", phone);
  data.set("login_password", password);
  return authenticateRealtor(data, "portal");
}

async function authenticateRealtor(data: FormData, source: "booking" | "portal"): Promise<Result> {
  const login = String(data.get("login") ?? "").toLowerCase().trim();
  const password = String(data.get("login_password") ?? "");
  if (!login || login.length > 254 || !password || password.length > 4096) return denied;
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login);
  const digits = login.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (!email && (!/^[+() .0-9-]+$/.test(login) || !/^\d{10}$/.test(digits))) return denied;

  try {
    const org = await resolvePublicBookingOrganization(source === "portal" ? undefined : String(data.get("org") ?? ""));
    if (!org) return denied;
    if (source === "booking" && !await hasActivePrivateWizardDraft(String(data.get("draft") ?? ""), org.id)) {
      return { ok: false, error: "Your booking draft expired. Return to the property step and confirm the details again." };
    }
    let account: { id: string; email: string } | null;
    if (process.env.REALTOR_CONTACT_METHODS === "1") {
      const { resolveLogin } = await import("@/lib/realtors/sign-in-methods");
      account = await resolveLogin(org.id, email ? "email" : "phone", email ? login : digits);
    } else {
      const profiles = getServiceSupabase().from("profiles").select("id, email")
        .eq("organization_id", org.id).eq("role", "realtor").is("archived_at", null);
      // Only digits enter the PostgREST regular expression. A shared number
      // cannot select an account. The customer can use their email instead.
      const query = email
        ? profiles.eq("email", login)
        : profiles.filter("phone", "match", "^([^0-9]*1)?[^0-9]*" + digits.split("").join("[^0-9]*") + "[^0-9]*$");
      const { data: rows, error } = await query.limit(2);
      if (error) throw new Error("Profile lookup unavailable");
      account = rows?.length === 1 ? rows[0] : null;
    }
    // Use the same provider check and rate limits even when there is no match.
    const result = await signInWithPasswordREST(account?.email || "no-booking-account@example.invalid", password);
    if (!result.ok && result.status >= 500) throw new Error("Sign-in unavailable");
    if (!account?.email || !result.ok) return denied;
    const client = await getServerSupabase();
    const user = await requireVerifiedAccessToken(result.tokens.access_token, token => client.auth.getUser(token));
    if (user.id !== account.id || user.email?.toLowerCase() !== account.email.toLowerCase()) return denied;
    await setSupabaseSessionCookie(result.tokens, account.email, user);
    return { ok: true };
  } catch {
    return { ok: false, error: "Sign-in is temporarily unavailable. Please try again in a moment." };
  }
}
