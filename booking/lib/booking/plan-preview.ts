import type { MediaLink } from "./listing-media";

// Read the files through the authenticated download route. Never fetch a
// manual link, an arbitrary proxy endpoint or another website's PDF in-app.
export function planDocuments(pdfs: MediaLink[]) {
  const endpoint = "/api/iguide/download?url=";
  const documents: MediaLink[] = [];
  for (const item of pdfs) {
    try {
      const proxied = item.url.startsWith(endpoint);
      const url = new URL(proxied ? decodeURIComponent(item.url.slice(endpoint.length)) : item.url);
      if (
        url.origin !== "https://youriguide.com" ||
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        !/^\/[a-z0-9_-]{3,128}\/doc\/floorplan_(imperial|metric)(_[a-z]{2})?\.pdf$/i.test(
          url.pathname,
        )
      )
        continue;
      const path = endpoint + encodeURIComponent(url.href);
      if (!documents.some((doc) => doc.url === path)) {
        documents.push({
          label: /\/floorplan_metric/i.test(url.pathname) ? "Metres" : "Feet",
          url: path,
        });
      }
    } catch {
      // External plan links stay available in the existing links section.
    }
  }
  return documents;
}
