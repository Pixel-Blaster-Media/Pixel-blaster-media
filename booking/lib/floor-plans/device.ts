import "server-only";
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase/server";
import { actorScope, Conflict, enabled, org, operator } from "./access";
import type { Device } from "./model";

const devices = () => getServiceSupabase().from("floor_plan_devices");
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
const now = () => new Date().toISOString();

async function row() {
  const { data, error } = await devices()
    .select("*")
    .match(actorScope())
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function device(): Promise<Device> {
  const saved = await row();
  return {
    revision: saved?.revision ?? null,
    state: !saved?.last_seen_at
      ? "disconnected"
      : Date.now() - Date.parse(saved.last_seen_at) < 150_000
        ? "online"
        : "offline",
  };
}

// Only a signed-in operator can start pairing or revoke a computer. An older
// browser tab must not be able to overwrite a completed connection.
export async function configure(
  action: "pair" | "disconnect",
  revision: string | null,
) {
  const code = action === "pair" ? randomBytes(18).toString("base64url") : null;
  const value = {
    revision: randomUUID(),
    pairing_hash: code && digest(code),
    pairing_expires_at: code
      ? new Date(Date.now() + 300_000).toISOString()
      : null,
    device_hash: null,
    last_seen_at: null,
  };
  if (revision === null) {
    if (!code) throw new Conflict();
    const { error } = await devices().insert({ ...actorScope(), ...value });
    if (error?.code === "23505") throw new Conflict();
    if (error) throw error;
  } else {
    let q = devices()
      .update(value)
      .match({ ...actorScope(), revision });
    // Require an explicit disconnect before replacing an active computer.
    if (code) q = q.is("device_hash", null);
    const { data, error } = await q.select("revision").maybeSingle();
    if (error) throw error;
    if (!data) throw new Conflict();
  }
  return { code, revision: value.revision, expires: value.pairing_expires_at };
}

// Reject archived profiles and revoked memberships, even if the Mac still
// has its local key. Require the same studio as the browser session.
async function stillAdmin() {
  const db = getServiceSupabase();
  const [profile, member] = await Promise.all([
    db
      .from("profiles")
      .select("id")
      .match({ id: operator(), organization_id: org })
      .is("archived_at", null)
      .maybeSingle(),
    db
      .from("organization_members")
      .select("profile_id")
      .match({ profile_id: operator(), organization_id: org })
      .in("role", ["owner", "admin"])
      .maybeSingle(),
  ]);
  if (profile.error || member.error)
    throw new Error("Could not check operator");
  return !!profile.data && !!member.data;
}

export async function authenticate(header: string | null) {
  if (!enabled(org, operator()) || !header) return null;
  const pairing = /^Pair ([A-Za-z0-9_-]{24})$/.exec(header);
  const secret = pairing?.[1] ?? /^Bearer ([a-f0-9]{64})$/.exec(header)?.[1];
  if (!secret) return null;
  const saved = await row();
  const hash = pairing ? saved?.pairing_hash : saved?.device_hash;
  if (
    !saved ||
    !hash ||
    !timingSafeEqual(Buffer.from(hash), Buffer.from(digest(secret)))
  )
    return null;
  if (!(await stillAdmin())) return null;
  const token = pairing ? randomBytes(32).toString("hex") : null;
  const changes = token
    ? {
        pairing_hash: null,
        pairing_expires_at: null,
        device_hash: digest(token),
        last_seen_at: now(),
        revision: randomUUID(),
      }
    : { last_seen_at: now() };
  let q = devices()
    .update(changes)
    .match({ ...actorScope(), revision: saved.revision });
  if (pairing) q = q.gt("pairing_expires_at", now());
  const { data, error } = await q.select("revision").maybeSingle();
  if (error) throw error;
  return data ? { token } : null;
}
