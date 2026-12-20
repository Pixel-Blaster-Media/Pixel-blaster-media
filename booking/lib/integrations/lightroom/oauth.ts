import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { check, jsonData } from "./client.ts";
import { DEFAULT_ORGANIZATION_ID } from "../../organizations/default.ts";
import { configuredCanonicalOrigin } from "../../security/canonical-app-origin.ts";
import { localId } from "./sync.ts";

// Exact Lightroom Services grants offered for this studio's Adobe OAuth Web App.
const photoScopes = ["lr_partner_apis", "lr_partner_rendition_apis"];
const requestedScopes = ["offline_access", ...photoScopes, "AdobeID", "openid"];
const scopeList = (value: string) => value.split(/[,\s]+/).filter(Boolean);

type Env = Readonly<Record<string, string | undefined>>;
// Studio has its own private review store. The existing finals mode stays separate.
export function config(env: Env = process.env) {
  return env.LIGHTROOM_SYNC_ENABLED === "true" || env.LIGHTROOM_SYNC_ENABLED === "studio"
    ? connectionConfig(env)
    : null;
}

export function connectionConfig(env: Env = process.env) {
  const {
    LIGHTROOM_CLIENT_ID: clientId,
    LIGHTROOM_CLIENT_SECRET: secret,
    LIGHTROOM_OPERATOR_ID: actor,
    LIGHTROOM_TOKEN_KEY: key,
  } = env;
  // A previously supplied scope list must agree with the Adobe configuration.
  const scopes = env.LIGHTROOM_SCOPES === undefined ? requestedScopes : scopeList(env.LIGHTROOM_SCOPES);
  if (
    !["true", "test", "studio"].includes(env.LIGHTROOM_SYNC_ENABLED ?? "") ||
    !clientId ||
    !secret ||
    !localId(actor) ||
    !key ||
    !/^[a-f0-9]{64}$/.test(key) ||
    scopes.length !== requestedScopes.length ||
    !requestedScopes.every((name) => scopes.includes(name))
  )
    return null;
  const origin = configuredCanonicalOrigin(env).origin;
  return {
    actor,
    testOnly: env.LIGHTROOM_SYNC_ENABLED === "test",
    studio: env.LIGHTROOM_SYNC_ENABLED === "studio",
    org: DEFAULT_ORGANIZATION_ID,
    clientId,
    secret,
    key,
    scope: requestedScopes.join(","),
    origin,
    redirect: origin + "/api/admin/lightroom/callback",
  };
}
export type Config = NonNullable<ReturnType<typeof connectionConfig>>;
export function allowed(c: Config | null, u: { organizationId: string; userId: string }): c is Config {
  return !!c && c.org === u.organizationId && c.actor === u.userId;
}
const ims = "https://ims-na1.adobelogin.com/ims/";
export function begin(c: Config) {
  const state = randomBytes(32).toString("hex"),
    verifier = randomBytes(48).toString("base64url");
  const params = new URLSearchParams({
    client_id: c.clientId,
    response_type: "code",
    redirect_uri: c.redirect,
    scope: c.scope,
    state,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  return { url: ims + "authorize/v2?" + params, cookie: state + "." + verifier };
}
export function checkCallback(cookie: string | undefined, query: URLSearchParams) {
  const [state, verifier] = cookie?.split(".") ?? [];
  const code = query.get("code");
  check(
    state &&
      verifier &&
      code &&
      !query.has("error") &&
      /^[0-9a-f]{64}$/.test(state) &&
      /^[\w-]{64}$/.test(verifier) &&
      query.getAll("state").length === 1 &&
      state === query.get("state") &&
      query.getAll("code").length === 1 &&
      code.length <= 4096,
    "access",
  );
  return { code, verifier };
}

export type Tokens = { access: string; refresh: string; until: number };
export async function exchange(
  c: Config,
  grant: { code: string; verifier: string } | { refresh: string },
  send = fetch,
): Promise<Tokens> {
  const body = new URLSearchParams({ client_id: c.clientId, client_secret: c.secret });
  if ("code" in grant) {
    body.set("grant_type", "authorization_code");
    body.set("code", grant.code);
    body.set("code_verifier", grant.verifier);
    body.set("redirect_uri", c.redirect);
  } else {
    body.set("grant_type", "refresh_token");
    body.set("refresh_token", grant.refresh);
  }
  const r = await send(ims + "token/v3", {
    method: "POST",
    body,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  check(r.ok, r.status >= 500 || r.status === 429 ? "provider" : "access");
  const data = await jsonData(r, 65536);
  // Adobe can omit an unchanged grant. Reject any explicitly reduced photo access.
  if (data.scope !== undefined) {
    check(typeof data.scope === "string", "access");
    const granted = scopeList(data.scope);
    check(
      photoScopes.every((name) => granted.includes(name)),
      "access",
    );
  }
  const refresh = data.refresh_token ?? ("refresh" in grant ? grant.refresh : null);
  check(
    typeof data.access_token === "string" &&
      data.access_token &&
      typeof refresh === "string" &&
      refresh &&
      Number.isFinite(Number(data.expires_in)) &&
      Number(data.expires_in) > 0,
    "access",
  );
  return { access: data.access_token, refresh, until: Date.now() + Number(data.expires_in) * 1000 };
}

const binding = (c: Config, account: string, catalog: string) =>
  Buffer.from(JSON.stringify([c.org, c.actor, c.clientId, account, catalog]));
export function seal(c: Config, account: string, catalog: string, tokens: Tokens) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(c.key, "hex"), iv);
  cipher.setAAD(binding(c, account, catalog));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(tokens), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}
export function unseal(c: Config, account: string, catalog: string, sealed: string): Tokens {
  const raw = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(c.key, "hex"), raw.subarray(0, 12));
  decipher.setAAD(binding(c, account, catalog));
  decipher.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
}
