import "server-only";

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

import type { QuickBooksConnectConfiguration } from "./connect-config";

type Config = Extract<QuickBooksConnectConfiguration, { ok: true }>;
type Session = { realmId: string; refreshToken: string; accessToken: string };
type Stored = {
  organization_id: string;
  environment: string;
  realm_id: string;
  refresh_token: string;
};

// The numeric realm_id columns now hold an opaque, stable company reference.
// A separate key preserves cross-studio uniqueness and invoice ownership when
// the encryption key is rotated. Never use this reference in an Intuit URL.
function companyRef(config: Config, realmId: string) {
  const digest = createHmac("sha256", Buffer.from(config.companyKey, "hex"))
    .update(JSON.stringify(["booking.qbo.company", 1, config.environment, realmId]))
    .digest("hex");
  // 192 bits fit the existing numeric database boundary without a schema cast.
  return BigInt("0x" + digest.slice(0, 48)).toString(10).padStart(58, "0");
}

function binding(config: Config, organization: string, reference: string) {
  if (!organization || (config.organizationId && organization !== config.organizationId))
    throw new Error("QuickBooks connection is unavailable.");
  return Buffer.from(JSON.stringify(["booking.qbo.session", 1, organization, config.environment, reference]));
}

function valid(value: unknown): value is Session {
  if (typeof value !== "object" || !value) return false;
  const s = value as Session;
  return typeof s.realmId === "string" && /^[0-9]{1,64}$/.test(s.realmId) &&
    [s.refreshToken, s.accessToken].every(v => typeof v === "string" && v.length <= 8192 && /^[!-~]+$/.test(v));
}

export function sealQuickBooks(config: Config, organization: string, session: Session) {
  if (!valid(session)) throw new Error("QuickBooks returned an invalid session.");
  const id = companyRef(config, session.realmId);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(config.tokenKey, "hex"), nonce);
  cipher.setAAD(binding(config, organization, id));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(session), "utf8"), cipher.final()]);
  const payload = Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url");
  return { realm_id: id, refresh_token: "qbo1." + payload, access_token: null };
}

export function openQuickBooks(config: Config, row: Stored): Session {
  try {
    if (row.environment !== config.environment || !/^[0-9]{58}$/.test(row.realm_id) ||
        !/^qbo1\.[a-zA-Z0-9_-]{40,48000}$/.test(row.refresh_token)) throw new Error();
    const raw = Buffer.from(row.refresh_token.slice(5), "base64url");
    if (raw.toString("base64url") !== row.refresh_token.slice(5)) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(config.tokenKey, "hex"),
      raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(binding(config, row.organization_id, row.realm_id));
    decipher.setAuthTag(raw.subarray(12, 28));
    const value: unknown = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
    if (!valid(value) || companyRef(config, value.realmId) !== row.realm_id) throw new Error();
    return value;
  } catch {
    // Never include ciphertext, provider data, or parser messages in errors.
    throw new Error("QuickBooks session is unavailable. Reconnect in Settings.");
  }
}
