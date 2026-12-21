/** Retain the final separator while someone types the next word. */
export function companySlugDraft(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 60);
}

export function normalizeCompanySlug(value: string): string {
  return companySlugDraft(value).replace(/-+$/, "");
}
