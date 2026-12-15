// Runs only on a noncanonical host before the ordinary redirect to the
// marketing site. The canonical browser owns the PKCE cookies.
export function emailReturnUrl(source: URL, canonical: URL): URL | null {
  if (source.pathname !== "/") return null;
  const params = source.searchParams;
  const codes = params.getAll("code");
  if (!codes.length && !params.has("error_code") && !params.has("error")) return null;
  const target = new URL("/auth/recovery/callback", canonical.origin);
  target.searchParams.set("from", "site");
  if (codes.length === 1 && codes[0] && codes[0].length <= 1024 &&
      !params.has("error") && !params.has("error_code")) {
    target.searchParams.set("code", codes[0]);
  }
  return target;
}
