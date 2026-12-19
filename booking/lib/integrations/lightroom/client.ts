// Lightroom v2, AdobeDocs/lightroom-public-apis/static/swagger.json.
// Construct all paths locally. A response link must never receive the OAuth bearer.
import { createHash } from "node:crypto";

export const MAX_JPEG = 32 * 1024 * 1024;
export const reasons = {
  access: "Reconnect the Lightroom account in Settings.",
  quota: "Check Adobe API access and available Lightroom storage.",
  changed: "The booking, photo source or connected account changed. Review the link before continuing.",
  album: "Check that the linked album and its original photos are still in Lightroom.",
  size: "A JPEG exceeds 32 MB or could not be verified.",
  provider: "The photo service is temporarily unavailable. Progress is saved.",
  storage: "Private photo storage is unavailable or at its limit. Review the booking’s photo status.",
  fotello: "Check this booking’s Fotello edits. Only completed, individually linked shots can sync.",
} as const;
export type Issue = keyof typeof reasons;
export class SyncError extends Error {
  readonly kind: Issue;
  constructor(kind: Issue) {
    super(reasons[kind]);
    this.kind = kind;
  }
}
export function check(valid: unknown, kind: Issue = "provider"): asserts valid {
  if (!valid) throw new SyncError(kind);
}
export function adobeId(value: unknown) {
  check(typeof value === "string" && /^[a-f0-9]{32}$/.test(value), "changed");
  return value;
}
export const digest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

export async function bounded(response: Response, max: number) {
  const reader = response.body?.getReader();
  check(reader);
  const parts: Buffer[] = [];
  let length = 0;
  try {
    check(Number(response.headers.get("content-length") || 0) <= max, "size");
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.length;
      check(length <= max, "size");
      parts.push(Buffer.from(chunk.value));
    }
    return Buffer.concat(parts, length);
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export async function jpeg(response: Response) {
  check(response.status === 200);
  const data = await bounded(response, MAX_JPEG);
  check(data.length >= 4 && data[0] === 255 && data[1] === 216 && data[2] === 255, "size");
  return data;
}
export async function jsonData(r: Response, limit = 8 * 1024 * 1024) {
  const body = (await bounded(r, limit))
    .toString("utf8")
    .replace(/^\s*while\s*\(\s*1\s*\)\s*\{\s*\}\s*;?\s*/, "");
  const v = JSON.parse(body);
  check(v && typeof v === "object" && !Array.isArray(v));
  return v;
}
type Member = {
  asset: { id: string; updated: string; payload?: { userUpdated?: string; develop?: unknown } };
  payload?: { order?: string };
};
// Lightroom can update the server record when it generates a JPEG. Use the user
// change time and develop settings instead. Adobe does not promise JSON key order.
function editStamp(asset: Member["asset"]) {
  const modified = asset.payload?.userUpdated || asset.updated;
  return digest(
    JSON.stringify([modified, asset.payload?.develop], (_key, value: unknown) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return value;
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }),
  );
}
export type AlbumEntry = { id: string; stamp: string; order: string };
type Credentials = { clientId: string; access: string };
function requestFor(credentials: Credentials, send: typeof fetch) {
  return async (
    path: string,
    method = "GET",
    body?: object,
    headers: Record<string, string> = {},
    allowed: number[] = [200, 201, 202],
  ) => {
    const binary = Buffer.isBuffer(body);
    const result = await send("https://lr.adobe.io/v2/" + path, {
      method,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        "X-API-Key": credentials.clientId,
        Authorization: "Bearer " + credentials.access,
        ...(body ? { "Content-Type": binary ? "image/jpeg" : "application/json" } : {}),
        ...headers,
      },
      body: binary ? new Uint8Array(body) : body ? JSON.stringify(body) : undefined,
    });
    if (!allowed.includes(result.status)) {
      await result.body?.cancel();
      throw new SyncError(
        result.status === 401
          ? "access"
          : result.status === 403 || result.status === 413
            ? "quota"
            : result.status === 404
              ? "album"
              : "provider",
      );
    }
    return result;
  };
}

export async function identify(credentials: Credentials, send = fetch) {
  const request = requestFor(credentials, send);
  const account = await jsonData(await request("account"));
  const catalog = await jsonData(await request("catalog"));
  return { account: adobeId(account.id), catalog: adobeId(catalog.id) };
}
export type Destination = { catalog: string; account: string };
export function lightroom(credentials: Credentials, destination: Destination, send = fetch) {
  const request = requestFor(credentials, send);
  const prefix = "catalogs/" + adobeId(destination.catalog) + "/";
  const album = (id: string) => prefix + "albums/" + adobeId(id);
  const asset = (id: string) => prefix + "assets/" + adobeId(id);
  const fileName = (id: string) => "PBM-" + adobeId(id) + ".jpg";
  const complete = async (response: Response) => {
    await response.body?.cancel();
  };
  async function members(albumId: string, picked = false): Promise<AlbumEntry[]> {
    const result = await jsonData(
      await request(album(albumId) + "/assets?limit=500&embed=asset" + (picked ? "&flag=pick" : "")),
    );
    check(
      Array.isArray(result.resources) &&
        !result.links?.next &&
        (!result.album || result.album.id === albumId),
      "album",
    );
    const seen = new Set<string>();
    return result.resources.map((row: Member) => {
      const id = adobeId(row.asset?.id);
      check(!seen.has(id) && typeof row.asset.updated === "string" && row.asset.updated.length > 0, "album");
      seen.add(id);
      const order = row.payload?.order ?? "";
      check(/^[0-9A-Za-z_-]{0,1024}$/.test(order), "album");
      return { id, order, stamp: editStamp(row.asset) };
    });
  }
  return {
    members,
    async createAlbum(id: string, name: string, created: string) {
      const response = await request(
        album(id),
        "PUT",
        {
          subtype: "project",
          serviceId: credentials.clientId,
          payload: {
            name,
            userCreated: created,
            userUpdated: created,
            publishInfo: { version: 3, created, updated: created, remoteId: id },
          },
        },
        {},
        [201, 403, 409],
      );
      await complete(response);
      if (response.status !== 201) {
        // Recover only a previous attempt with this exact generated identity.
        const prior = await jsonData(await request(album(id)));
        check(prior.id === id && prior.payload?.publishInfo?.remoteId === id, "album");
      }
    },
    async createAsset(id: string, created: string) {
      const result = await request(
        asset(id),
        "PUT",
        {
          subtype: "image",
          payload: {
            userCreated: created,
            userUpdated: created,
            captureDate: "0000-00-00T00:00:00",
            importSource: {
              fileName: fileName(id),
              importedOnDevice: credentials.clientId,
              importedBy: adobeId(destination.account),
              importTimestamp: created,
            },
          },
        },
        {},
        [201, 403, 409],
      );
      await complete(result);
      if (result.status !== 201) {
        const prior = await jsonData(await request(asset(id)));
        check(prior.id === id && prior.payload?.importSource?.fileName === fileName(id), "album");
      }
    },
    async putMaster(id: string, data: Buffer) {
      check(data.length > 0 && data.length <= MAX_JPEG, "size");
      const response = await request(asset(id) + "/master", "PUT", data, {}, [201, 403, 409]);
      await complete(response);
      if (response.status !== 201) {
        const prior = await jsonData(await request(asset(id)));
        const source = prior.payload?.importSource;
        check(
          prior.id === id &&
            source?.fileName === fileName(id) &&
            Number(source.fileSize) === data.length &&
            (!source.sha256 ||
              [digest(data), Buffer.from(digest(data), "hex").toString("base64")].includes(source.sha256)),
          "album",
        );
      }
    },
    async add(albumId: string, items: Array<{ id: string; order: string }>) {
      check(items.length > 0 && items.length <= 50);
      const response = await request(
        album(albumId) + "/assets",
        "PUT",
        {
          resources: items.map((row) => ({
            id: adobeId(row.id),
            payload: { order: row.order },
          })),
        },
        {},
        [201],
      );
      // Bulk add can partially succeed. The next read reconciles individual memberships.
      const result = await jsonData(response);
      check(Array.isArray(result.resources) && result.resources.length > 0, "album");
    },
    async render(id: string) {
      await complete(
        await request(
          asset(id) + "/renditions",
          "POST",
          undefined,
          { "X-Generate-Renditions": "fullsize" },
          [202],
        ),
      );
    },
    async fullsize(id: string) {
      // Adobe invalidates edited renditions and removes them after one day.
      // Probe before generating a replacement, including on the first check after a restart.
      const path = asset(id) + "/renditions/fullsize";
      const response = await request(path, "HEAD", undefined, {}, [200, 404, 405, 501]);
      await complete(response);
      if (response.status === 404) return null;
      // GET also covers a server that doesn't implement HEAD, or expiry between the two calls.
      const res = await request(path, "GET", undefined, {}, [200, 404]);
      if (res.status === 404) {
        await complete(res);
        return null;
      }
      return jpeg(res);
    },
  };
}
export type Lightroom = ReturnType<typeof lightroom>;
