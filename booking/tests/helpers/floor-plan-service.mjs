import * as crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import sharp from "sharp";
import { loadSource } from "./source-module.mjs";

export const organization = "00000000-0000-0000-0000-000000000001";
export const bookingId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const actor = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
export const env = {
  FLOOR_PLAN_3D_MODE: "manual",
  FLOOR_PLAN_3D_OPERATOR_ID: actor,
};
export function service(db, admin = organization, userId = actor) {
  const globals = {
    process: { env },
    Response,
    Request,
    TextDecoder,
    AbortSignal,
    Uint8Array,
  };
  const access = loadSource(
    "lib/floor-plans/access.ts",
    {
      "node:crypto": crypto,
      "@/lib/organizations/default": { DEFAULT_ORGANIZATION_ID: organization },
    },
    globals,
  );
  const model = loadSource("lib/floor-plans/model.ts");
  const device = loadSource(
    "lib/floor-plans/device.ts",
    {
      "node:crypto": crypto,
      "./access": access,
      "@/lib/supabase/server": { getServiceSupabase: () => db },
    },
    globals,
  );
  const jobs = loadSource(
    "lib/floor-plans/jobs.ts",
    {
      "node:crypto": crypto,
      "./device": device,
      "./access": access,
      "./model": model,
      "@/lib/supabase/server": { getServiceSupabase: () => db },
    },
    globals,
  );
  const deps = {
    "@/lib/floor-plans/device": device,
    "@/lib/floor-plans/access": access,
    "@/lib/floor-plans/jobs": jobs,
    "@/lib/floor-plans/model": model,
    "@/lib/security/bounded-json-body": loadSource(
      "lib/security/bounded-json-body.ts",
      {},
      globals,
    ),
  };
  const worker = loadSource(
    "app/api/integrations/floor-plans/worker/route.ts",
    {
      ...deps,
      sharp: { default: sharp },
      "@/lib/integrations/iguide/bounded-media": loadSource(
        "lib/integrations/iguide/bounded-media.ts",
        { "node:async_hooks": { AsyncLocalStorage } },
        globals,
      ),
    },
    globals,
  );
  const panel = loadSource(
    "app/api/admin/floor-plans/[bookingId]/route.ts",
    {
      ...deps,
      "@/lib/auth/require-admin": {
        requireAdmin: async () => ({ organizationId: admin, userId }),
        AdminAccessError: class extends Error {},
      },
      "@/lib/security/finals-request-origin": {
        finalsRequestSameOrigin: async (req) =>
          req.headers.get("origin") === "https://test.invalid",
      },
    },
    globals,
  );
  return { access, model, jobs, worker, panel, device };
}
