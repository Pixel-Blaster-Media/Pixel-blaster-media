import "server-only";
import { createHash } from "node:crypto";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organizations/default";

export const org = DEFAULT_ORGANIZATION_ID;
export const isId = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(v);

export const operator = () => process.env.FLOOR_PLAN_3D_OPERATOR_ID ?? "";

export function enabled(organizationId: string, userId: string) {
  return (
    process.env.FLOOR_PLAN_3D_MODE === "manual" &&
    organizationId === org &&
    isId(userId) &&
    userId === operator()
  );
}

export const actorScope = () => {
  if (!enabled(org, operator())) throw new Error("3D plans disabled");
  return { organization_id: org, actor_id: operator() };
};

export class Conflict extends Error {}

type Booking = {
  id: string;
  owner_id: string;
  property_id: string;
  iguide_id: string | null;
  iguide_portal_id: string | null;
};
export function sourceFor(
  b: Booking,
  row: { id: string; url: string; metadata: unknown },
) {
  const m = row.metadata;
  if (!b.iguide_id || !m || typeof m !== "object" || Array.isArray(m))
    return null;
  const meta = m as Record<string, unknown>;
  if (
    meta.manual_entry === true ||
    meta.alias !== b.iguide_id ||
    (meta.portal_id ?? null) !== b.iguide_portal_id ||
    meta.iguide_type === "photos" ||
    meta.iguide_type === "radix"
  )
    return null;
  for (const url of [meta.pdf_imperial, meta.pdf_metric, row.url]) {
    if (typeof url !== "string") continue;
    // Preserve alias case. Never forward a manual link, signed query or portal credential.
    const doc =
      /^https:\/\/youriguide\.com\/([A-Za-z0-9_-]{3,128})\/doc\/floorplan_(imperial|metric)(?:_[a-z]{2})?\.pdf$/.exec(
        url,
      );
    if (!doc || doc[1] !== b.iguide_id) continue;
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          org,
          b.id,
          b.property_id,
          b.owner_id,
          b.iguide_portal_id,
          row.id,
          url,
        ]),
      )
      .digest("hex");
    return { url, key };
  }
  return null;
}
