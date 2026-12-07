import { DEFAULT_ORGANIZATION_ID } from "./default";

// Swap only the booking mark; the canonical organization logo stays untouched.
// To end the season, set this to null. For a future holiday, add its artwork
// to public/icons/seasonal and register its URL here.
const seasonalMarks = {
  christmas: "/icons/seasonal/pb-christmas.png",
} as const;

const activeSeason: keyof typeof seasonalMarks | null = "christmas";

export function bookingLogoUrl(
  organization: { id?: string; logoUrl: string | null },
  season: keyof typeof seasonalMarks | null = activeSeason,
): string | null {
  return organization.id === DEFAULT_ORGANIZATION_ID && season
    ? seasonalMarks[season]
    : organization.logoUrl;
}
