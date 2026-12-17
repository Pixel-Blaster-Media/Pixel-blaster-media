import "server-only";

import { getCredential } from "@/lib/integrations/credentials";
import { iguideRESOAutofillUrl, parseIGuideAlias } from "./parse-id";
import { readProviderBytes } from "./bounded-media";

/** Subset of the published view used by the listing. See https://docs.youriguide.com/reso. */
export interface IGuideRESOMedia {
  MediaObjectID?: string;
  ResourceName?: string;
  MediaCategory?: string;
  MediaType?: string;
  MediaURL?: string;
  ImageHeight?: number;
  ImageWidth?: number;
  PreferredPhotoYN?: boolean;
}

export interface IGuideRESOResponse {
  // Address-ish fields we surface in the admin booking detail.
  StreetNumber?: string;
  StreetName?: string;
  City?: string;
  StateOrProvince?: string;
  PostalCode?: string;
  Country?: string;

  // Living-space measurements.
  AboveGradeInteriorArea?: number;
  AboveGradeExteriorArea?: number;
  BelowGradeInteriorArea?: number;
  BelowGradeExteriorArea?: number;
  AboveGradeFinishedArea?: number;
  LivingArea?: number;

  // The Media[] array contains floor plans, virtual tours, photos, etc.
  // Each entry has a MediaCategory we can switch on.
  Media?: IGuideRESOMedia[];
}

export interface IGuideFetchResult {
  ok: boolean;
  status: number;
  data?: IGuideRESOResponse;
  error?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function readProperty(payload: unknown): IGuideRESOResponse | null {
  if (!isRecord(payload)) return null;
  // RESO's collection always represents one view. Also accept the older direct object.
  const property =
    "value" in payload
      ? Array.isArray(payload.value) && payload.value.length === 1
        ? payload.value[0]
        : null
      : payload;
  if (!isRecord(property)) return null;
  const { Media } = property;
  if (
    Media !== undefined &&
    (!Array.isArray(Media) ||
      !Media.every(
        (m) =>
          isRecord(m) &&
          ["MediaURL", "MediaCategory", "ResourceName", "MediaType"].every(
            (key) => m[key] == null || typeof m[key] === "string",
          ),
      ))
  )
    return null;
  if (
    !Media?.length &&
    ![
      "StreetNumber",
      "StreetName",
      "City",
      "PostalCode",
      "LivingArea",
      "AboveGradeInteriorArea",
      "AboveGradeExteriorArea",
      "BelowGradeInteriorArea",
      "BelowGradeExteriorArea",
      "AboveGradeFinishedArea",
    ].some((key) => typeof property[key] === "string" || typeof property[key] === "number")
  )
    return null;
  return property;
}

/** Use only the requesting studio's viewer.data credentials, on the fixed viewer host. */
export async function fetchIGuideRESO(
  alias: string,
  { organizationId }: { organizationId: string },
): Promise<IGuideFetchResult> {
  if (!organizationId || parseIGuideAlias(alias) !== alias) {
    return { ok: false, status: 400, error: "Invalid iGUIDE view." };
  }
  try {
    const appId = await getCredential("iguide", "app_id", "IGUIDE_APP_ID", organizationId);
    const token = await getCredential("iguide", "app_token", "IGUIDE_APP_TOKEN", organizationId);
    const signal = AbortSignal.timeout(6000);
    const res = await fetch(iguideRESOAutofillUrl(alias), {
      signal,
      redirect: "error",
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "User-Agent": "PixelBlasterMedia-Booking/1.0",
        ...(appId && token ? { "X-Plntr-App-Id": appId, "X-Plntr-App-Token": token } : {}),
      },
      cache: "no-store",
    });
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, error: "iGUIDE view unavailable." };
    }
    const bytes = await readProviderBytes(res, {
      maxBytes: 1024 * 1024,
      signal,
      decodedJson: true,
    });
    const data = readProperty(JSON.parse(new TextDecoder().decode(bytes)));
    // A valid response cannot redirect the listing to an unrelated published view.
    const wrongTour = data?.Media?.some(
      (item) =>
        /virtual[ _-]?tour/i.test(item.MediaCategory ?? "") &&
        item.MediaURL &&
        parseIGuideAlias(item.MediaURL) !== alias,
    );
    if (!data || wrongTour)
      return { ok: false, status: 502, error: "Expected a single published iGUIDE view." };
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, error: "Couldn’t read the iGUIDE view." };
  }
}

// ---- Media helpers ----

/**
 * Return the first media entry whose category roughly matches the given
 * keyword. RESO categories aren't strictly enumerated across providers,
 * so we use a case-insensitive contains check to be tolerant of e.g.
 * "Virtual Tour Branded" vs "VirtualTour".
 */
export function findMediaByCategory(
  media: IGuideRESOMedia[] | undefined,
  needle: string,
): IGuideRESOMedia | undefined {
  if (!media) return undefined;
  const lc = needle.toLowerCase();
  return media.find((m) =>
    [m.MediaCategory, m.ResourceName, m.MediaType]
      .filter((s): s is string => !!s)
      .some((s) => s.toLowerCase().includes(lc)),
  );
}
