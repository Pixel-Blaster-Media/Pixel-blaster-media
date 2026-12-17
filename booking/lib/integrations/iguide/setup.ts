import type { IGuideCreateInput } from "./portal-client";

export const packages = {
  standard: ["Standard", "3D tour, drafted floor plans and measurements."],
  premium: ["Premium", "Detailed floor plans with fixtures, plus a 3D tour and VR."],
  radix: ["Radix", "3D tour and point cloud without drafted floor plans."],
  photos: ["Photos", "Photo gallery only. No camera scan or floor plans."],
  "express-sketch": [
    "Express Sketch",
    "Automated plans and a 3D tour for insurance and restoration.",
  ],
} as const;
export const industries = {
  residential: "Residential",
  commercial: "Commercial",
  irc: "Insurance & restoration",
  aec: "Architecture, engineering & construction",
} as const;

export type Package = keyof typeof packages;
export type Industry = keyof typeof industries;
export type Address = {
  streetNumber: string;
  streetName: string;
  unitNumber: string;
  city: string;
  provinceState: string;
  country: string;
  postalCode: string;
  noAddress: boolean;
};
export type Banner = {
  id: string;
  name: string;
  company: string;
  emails: string[];
  phones: string[];
  social: string[];
  website: string;
};
export type Person = { id: string; name: string; hint: string };
export type Defaults = {
  type: Package;
  industry: Industry;
  measurement: "rms" | "ansi";
  protected: boolean;
  bannerId: string;
};
export type FormValues = Defaults & {
  address: Address;
  description: string;
  expires: string;
  viewers: string;
  editors: string;
  primaryContact: string;
  sendReport: boolean;
  recipients: string;
  applyDefaults: boolean;
  skipPrepublish: boolean;
  remember: boolean;
};
export type Setup = {
  revision: string;
  name: string;
  email: string;
  phone: string;
  brokerage: string;
  initial: FormValues;
  banners: Banner[];
  branding: "saved" | "matched" | "choose" | "unavailable" | "missing" | "none";
  preference: "saved" | "new" | "unavailable";
  canRemember: boolean;
};
export type Order = {
  revision: string;
  values: FormValues;
  banner: Banner | null;
  confirmed: boolean;
};
export type Property = {
  street_address: string;
  city: string | null;
  province: string | null;
  postal_code: string | null;
};

export function draftable(type: Package) {
  return type === "standard" || type === "premium";
}
export function addressFor(property: Property, unit: string | null): Address {
  const street = property.street_address.trim().replace(/\s+/g, " ");
  const parts = street.match(/^(\d+[a-zA-Z]?(?:-\d+[a-zA-Z]?)?)\s+(.+)$/);
  return {
    streetNumber: parts?.[1] ?? "",
    streetName: parts?.[2] ?? street,
    unitNumber: unit ?? "",
    city: property.city ?? "",
    provinceState: property.province ?? "ON",
    country: "CA",
    postalCode: property.postal_code ?? "",
    noAddress: false,
  };
}
export function formatAddress(a: Address) {
  return [
    a.noAddress ? "No street address" : [a.streetNumber, a.streetName].filter(Boolean).join(" "),
    a.unitNumber && "Unit " + a.unitNumber,
    a.city,
    [a.provinceState, a.postalCode].filter(Boolean).join(" "),
    a.country,
  ]
    .filter(Boolean)
    .join(", ");
}
export function defaultForm(address: Address): FormValues {
  return {
    address,
    type: "standard",
    industry: "residential",
    measurement: address.country === "US" ? "ansi" : "rms",
    protected: false,
    bannerId: "",
    description: "",
    expires: "",
    viewers: "",
    editors: "",
    primaryContact: "",
    sendReport: false,
    recipients: "",
    applyDefaults: false,
    skipPrepublish: false,
    remember: false,
  };
}
const validBanner = (id: string) => /^b_[A-Za-z0-9_-]{1,96}$/.test(id);
const email = (s: string) => s.length <= 254 && /^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(s);
const userId = (s: string) => /^u_[A-Za-z0-9_-]{1,96}$/.test(s);
function compatible(v: Defaults) {
  return (
    Object.hasOwn(packages, v.type) &&
    Object.hasOwn(industries, v.industry) &&
    typeof v.type === "string" &&
    typeof v.industry === "string" &&
    (v.type !== "express-sketch" || v.industry === "irc") &&
    (v.measurement === "rms" || v.measurement === "ansi") &&
    typeof v.protected === "boolean" &&
    typeof v.bannerId === "string" &&
    (!v.bannerId || validBanner(v.bannerId))
  );
}
// Never remember who can view, edit, publish or receive this particular listing.
export function preferences(v: Defaults): Defaults {
  return {
    type: v.type,
    industry: v.industry,
    measurement: v.measurement,
    protected: v.protected,
    bannerId: v.bannerId,
  };
}
export function savedDefaults(value: unknown): Defaults | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Defaults;
  return compatible(v) ? preferences(v) : null;
}
export function chooseBanner(banners: Banner[] | null, email: string, saved: Defaults | null) {
  if (!banners) return { id: "", reason: "unavailable" as const };
  if (saved) {
    if (!saved.bannerId) return { id: "", reason: "none" as const };
    if (banners.some((b) => b.id === saved.bannerId))
      return { id: saved.bannerId, reason: "saved" as const };
    return { id: "", reason: "missing" as const };
  }
  const matches = banners.filter(
    (b) => email && b.emails.some((e) => e.trim().toLowerCase() === email.trim().toLowerCase()),
  );
  return matches.length === 1
    ? { id: matches[0].id, reason: "matched" as const }
    : { id: "", reason: matches.length ? ("choose" as const) : ("none" as const) };
}
export function entries(text: string) {
  return [
    ...new Set(
      text
        .split(/[,;\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

type Prepared = Omit<IGuideCreateInput, "webhooks">;
export type Check = { ok: false; error: string } | { ok: true; payload: Prepared };
const invalid = (error: string) => ({ ok: false as const, error });
export function validateSetup(v: FormValues, now = new Date()): Check {
  if (
    !v ||
    typeof v !== "object" ||
    !v.address ||
    typeof v.address !== "object" ||
    [
      v.type,
      v.industry,
      v.measurement,
      v.bannerId,
      v.description,
      v.expires,
      v.editors,
      v.viewers,
      v.primaryContact,
      v.recipients,
    ].some((x) => typeof x !== "string" || x.length > 2000) ||
    [
      v.remember,
      v.protected,
      v.address.noAddress,
      v.sendReport,
      v.applyDefaults,
      v.skipPrepublish,
    ].some((b) => typeof b !== "boolean")
  )
    return invalid("Check the setup details and try again.");
  if (!compatible(v))
    return invalid(
      "Check the package, property type, branding and measurements. Express Sketch is for insurance and restoration.",
    );
  if (v.skipPrepublish && !draftable(v.type))
    return invalid("Only Standard and Premium support skipping prepublication.");
  const a = v.address;
  if (
    [
      a.country,
      a.provinceState,
      a.streetNumber,
      a.streetName,
      a.city,
      a.postalCode,
      a.unitNumber,
    ].some((x) => typeof x !== "string" || x.length > 160 || /[\u0000-\u001f\u007f]/.test(x))
  )
    return invalid("Check the address fields.");
  const country = a.country.trim().toUpperCase(),
    provinceState = a.provinceState.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country) || !provinceState || !a.city.trim())
    return invalid("Enter a city, province or state and a two-letter country code.");
  if (!a.noAddress && (!a.streetNumber.trim() || !a.streetName.trim()))
    return invalid(
      "Enter the street number and name, or select a property without a street address.",
    );
  const recipients = entries(v.recipients.toLowerCase()),
    editors = entries(v.editors),
    viewers = entries(v.viewers);
  if (v.sendReport && (!recipients.length || recipients.length > 20 || !recipients.every(email)))
    return invalid("Enter between 1 and 20 valid report email addresses.");
  if (
    v.primaryContact.trim() &&
    !userId(v.primaryContact.trim()) &&
    !email(v.primaryContact.trim())
  )
    return invalid("Select the primary contact or enter their iGUIDE account email or user ID.");
  if (editors.length > 20 || viewers.length > 20 || ![...editors, ...viewers].every(userId))
    return invalid(
      "Use iGUIDE user IDs starting with u_ for editors and viewers, up to 20 per list.",
    );
  if (!v.protected && viewers.length)
    return invalid("Choose private access to add specific viewers.");
  let expiresAt: string | undefined;
  if (v.expires) {
    const date = new Date(v.expires + "T23:59:59.999Z");
    const limit = new Date(now);
    limit.setUTCFullYear(now.getUTCFullYear() + 10);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(v.expires) ||
      isNaN(date.valueOf()) ||
      date.toISOString().slice(0, 10) !== v.expires ||
      date <= now ||
      date > limit
    )
      return invalid("Choose an expiry date in the next 10 years or leave it blank.");
    expiresAt = date.toISOString();
  }
  // Build a fresh allowlisted provider request. The browser cannot set a callback or order extras.
  return {
    ok: true,
    payload: {
      type: v.type,
      industry: v.industry,
      applyDefaults: v.applyDefaults,
      address: {
        country,
        provinceState,
        city: a.city.trim(),
        postalCode: a.postalCode.trim(),
        ...(a.noAddress
          ? { noAddress: true as const }
          : { streetNumber: a.streetNumber.trim(), streetName: a.streetName.trim() }),
        ...(a.unitNumber.trim() ? { unitNumber: a.unitNumber.trim() } : {}),
      },
      defaultView: {
        isProtected: v.protected,
        ...(v.type !== "photos" ? { measStd: v.measurement } : {}),
        ...(v.bannerId ? { bannerId: v.bannerId } : {}),
        ...(v.description.trim() ? { description: v.description.trim() } : {}),
        ...(expiresAt ? { expiresAt } : {}),
        ...(viewers.length ? { viewers } : {}),
      },
      ...(draftable(v.type) ? { skipPrepublish: v.skipPrepublish } : {}),
      ...(editors.length ? { editors } : {}),
      ...(v.primaryContact.trim() ? { primaryContact: v.primaryContact.trim() } : {}),
      ...(v.sendReport ? { reportSubscribers: recipients } : {}),
    },
  };
}
