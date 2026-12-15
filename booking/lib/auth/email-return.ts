import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getSupabaseAuthCookieBaseName } from "./supabase-auth-cookie-family";

type EmailReturn = { kind: "reset"; flow: string } | { kind: "login"; next: string };
const NAME = "pb_email_return";
const options = {
  path: "/auth", httpOnly: true, sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
} as const;

type Jar = Awaited<ReturnType<typeof cookies>>;

function verifier(jar: Jar) {
  const base = getSupabaseAuthCookieBaseName(process.env.NEXT_PUBLIC_SUPABASE_URL);
  return base ? jar.get(base + "-code-verifier")?.value : undefined;
}

function proof(body: string, key: string) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Email return signing is unavailable.");
  return createHmac("sha256", secret)
    .update(JSON.stringify(["email-return-v1", body, key])).digest("base64url");
}

// Supabase can replace the whole redirect_to (including its query) with the
// project's Site URL. Retain the intended purpose for this PKCE request only.
// Neither the URL nor an existing signed-in session can select recovery.
export async function beginEmailReturn() {
  const jar = await cookies();
  const before = verifier(jar);
  return (intent: EmailReturn) => {
    const key = verifier(jar);
    if (!key || key === before) return;
    const body = Buffer.from(JSON.stringify({ ...intent, expires: Date.now() + 3600000 })).toString("base64url");
    if (body.length > 3500) return;
    jar.set(NAME, body + "." + proof(body, key), { ...options, maxAge: 3600 });
  };
}

export async function readEmailReturn(): Promise<EmailReturn | null> {
  const jar = await cookies();
  const key = verifier(jar);
  const parts = jar.get(NAME)?.value.split(".");
  if (!key || !parts || parts.length !== 2) return null;
  const [body, signature] = parts;
  const expected = Buffer.from(proof(body, key));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  const intent = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  if (!(intent.expires > Date.now())) return null;
  if (intent.kind === "login" && typeof intent.next === "string") return intent;
  if (intent.kind === "reset" && typeof intent.flow === "string") return intent;
  return null;
}

export async function clearEmailReturn() {
  (await cookies()).set(NAME, "", { ...options, maxAge: 0 });
}
