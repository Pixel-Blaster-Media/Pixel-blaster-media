import {LISTING_STUDIO_CAP, type StudioIdentity} from "../../listing-studio/quota";
import {UUID} from "../finals/manifest";
import type {StudioGallery} from "./gallery-access";

const headers = {
  "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'none'", "X-Content-Type-Options": "nosniff",
};
const unavailable = (status: number) => Response.json({error: "Photo balance unavailable."}, {status, headers});

export function createPhotoBalanceHandler(
  resolve: (property: string, booking: string) => Promise<StudioGallery | null>,
  read: (identity: StudioIdentity) => Promise<number | null>,
) {
  return async (request: Request, property: string) => {
    if (request.method !== "GET") return unavailable(405);
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") return unavailable(403);
    const query = new URL(request.url).searchParams;
    const booking = query.get("bookingId");
    if (query.size !== 1 || !booking || !UUID.test(booking) || !UUID.test(property)) return unavailable(404);
    try {
      const gallery = await resolve(property, booking);
      if (!gallery || gallery.scope.bookingId !== booking || gallery.scope.propertyId !== property ||
          !gallery.sourceIds.length) return unavailable(404);
      const {actorId: userId, organizationId} = gallery.scope;
      const remaining = await read({userId, organizationId});
      if (remaining === null || !Number.isSafeInteger(remaining) || remaining < 0 || remaining > LISTING_STUDIO_CAP.photo) {
        return unavailable(503);
      }
      return Response.json({remaining}, {headers});
    } catch {
      return unavailable(503);
    }
  };
}
