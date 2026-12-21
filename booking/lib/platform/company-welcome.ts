export const COMPANY_WELCOME_PATH = "/admin/settings/business?welcome=1";

/** Sign-in instructions only. This URL never authenticates the visitor. */
export function companySignInPath(
  setup?: "created" | "unconfirmed" | "retry" | "requested",
) {
  const params = new URLSearchParams({
    audience: "company",
    next: COMPANY_WELCOME_PATH,
  });
  if (setup) params.set("setup", setup);
  return "/auth/magic?" + params.toString();
}
