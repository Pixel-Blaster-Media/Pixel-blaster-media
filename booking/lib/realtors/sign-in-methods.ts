import "server-only";

import { createHmac, randomInt, randomUUID } from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase/server";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";
import { signInWithPasswordREST } from "@/lib/auth/set-session-cookie";
import { requireVerifiedAccessToken } from "@/lib/auth/verified-access-token";
import type { UserContext } from "@/lib/auth/require-user";
import { sendEmail } from "@/lib/email/resend";

export type MethodKind = "email" | "phone";
export type Account = Pick<UserContext, "userId" | "email" | "organizationId" | "role">;

export function methodsEnabled() {
  return process.env.REALTOR_CONTACT_METHODS === "1";
}

export function smsReady() {
  return /^AC[a-f0-9]{32}$/i.test(process.env.TWILIO_ACCOUNT_SID ?? "") &&
    /^MG[a-f0-9]{32}$/i.test(process.env.TWILIO_MESSAGING_SERVICE_SID ?? "") &&
    Boolean(process.env.TWILIO_AUTH_TOKEN);
}

export function normalizeMethod(kind: MethodKind, value: string): string | null {
  const input = value.trim().toLowerCase();
  if (!input || input.length > 254) return null;
  if (kind === "email") {
    return /^[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(input) ? input : null;
  }
  if (!/^\+?[0-9() .-]+$/.test(input)) return null;
  const digits = input.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits) ? digits : null;
}

// A secondary address resolves to the existing identity. The canonical
// address still owns password recovery, billing identity and Auth sessions.
export async function resolveLogin(organizationId: string, kind: MethodKind, identifier: string) {
  const { data, error } = await getServiceSupabase().rpc("resolve_realtor_login", {
    p_org: organizationId, p_kind: kind, p_identifier: identifier,
  });
  if (error) throw new Error("Sign-in lookup unavailable");
  return data?.length === 1 ? data[0] : null;
}

export async function portalEmailAlias(email: string) {
  if (!methodsEnabled()) return null;
  const account = await resolveLogin(DEFAULT_ORGANIZATION_ID, "email", email);
  return account && account.email.toLowerCase() !== email ? account : null;
}

// Confirm the owner's current password before changing identifiers or routing.
// The short-lived reauthentication session never replaces the browser session.
export async function confirmOwner(owner: Account, password: string) {
  if (!methodsEnabled() || owner.role !== "realtor" || !password || password.length > 4096) return false;
  const result = await signInWithPasswordREST(owner.email, password);
  if (!result.ok) return false;
  const api = getServiceSupabase().auth;
  try {
    const user = await requireVerifiedAccessToken(result.tokens.access_token, token => api.getUser(token));
    return user.id === owner.userId && user.email?.toLowerCase() === owner.email.toLowerCase();
  } finally {
    await api.admin.signOut(result.tokens.access_token, "local");
  }
}

function proof(owner: Account, id: string, code: string) {
  const key = process.env.REALTOR_VERIFICATION_SECRET;
  if (!key || key.length < 32) throw new Error("Verification is unavailable");
  return createHmac("sha256", key)
    .update([owner.organizationId, owner.userId, id, code].join(":")).digest("hex");
}

async function sendSms(phone: string, body: string) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const messaging = process.env.TWILIO_MESSAGING_SERVICE_SID;
  if (!smsReady() || !messaging) return false;
  const auth = Buffer.from(sid + ":" + process.env.TWILIO_AUTH_TOKEN).toString("base64");
  const response = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + sid + "/Messages.json", {
    method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(9000),
    headers: { Authorization: "Basic " + auth },
    body: new URLSearchParams({ To: "+1" + phone, MessagingServiceSid: messaging, Body: body }),
  });
  return response.ok;
}

export async function startVerification(owner: Account, kind: MethodKind, identifier: string, login: boolean) {
  if (kind === "phone" && !smsReady()) return null;
  const id = randomUUID();
  const code = randomInt(1_000_000).toString().padStart(6, "0");
  const { data, error } = await getServiceSupabase().rpc("begin_realtor_method", {
    p_id: id, p_org: owner.organizationId, p_owner: owner.userId, p_identifier: identifier,
    p_kind: kind, p_login: login, p_proof: proof(owner, id, code),
  });
  if (error || data !== true) return null;
  const purpose = login ? "add a sign-in method" : "verify a notification address";
  const text = "Pixel Blaster Media code to " + purpose + " is " + code +
    ". Expires in 10 minutes. Never share this code. Ignore it if you didn't request it.";
  if (kind === "phone") return await sendSms(identifier, text) ? id : null;
  const result = await sendEmail({
    organizationId: owner.organizationId, to: identifier, subject: "Verify your email for Pixel Blaster Media",
    text, html: "<p>" + text + "</p>", idempotencyKey: "verify-method-" + id,
  });
  return result.ok && !result.skipped ? id : null;
}

export async function finishVerification(owner: Account, id: string, code: string) {
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^\d{6}$/.test(code)) return "invalid";
  const {data, error} = await getServiceSupabase().rpc("finish_realtor_method", {
    p_id:id, p_org:owner.organizationId, p_owner:owner.userId, p_proof:proof(owner, id, code),
  });
  if (error) throw new Error("Verification unavailable");
  return data;
}

export async function verifiedMethods(owner: Account) {
  const {data, error} = await getServiceSupabase().from("realtor_login_methods")
    .select("id, kind, identifier, can_login").eq("profile_id", owner.userId)
    .eq("organization_id", owner.organizationId).order("verified_at");
  if (error) throw new Error("Could not load verified contacts");
  return data ?? [];
}
