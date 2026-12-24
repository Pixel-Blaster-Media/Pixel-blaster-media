import type { DeliveryLink, DeliveryLinkInput } from "./delivery-links";

export const VIDEO_ORIGIN = "https://pixelblastermedia.com";
export const VIDEO_LIMIT = 5_000_000_000;
export const VIDEO_SECONDS = 20 * 60;
export const videoId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export const privateVideo = (booking: string, id: string) =>
  VIDEO_ORIGIN + "/portal/videos/" + booking + "/" + id;
export const sharedVideo = (key: string) =>
  VIDEO_ORIGIN + "/listings/video/" + key;

export interface VideoItem {
  id: string;
  label: string;
  url: string;
  streaming: boolean;
  download: boolean;
  downloadUrl?: string;
  provider: "Pixel Blaster" | "YouTube" | "Vimeo" | "Dropbox" | "Link";
  main: boolean;
  website: boolean;
  embed?: string;
  preview?: string;
  share?: string;
  width?: number;
  height?: number;
  seconds?: number;
}

export function httpsVideoLink(value: string): URL | undefined {
  if (
    value.length > 2048 ||
    /[\s\\<>"\p{Cc}]/u.test(value) ||
    !/^https:\/\//i.test(value)
  )
    return;
  try {
    const u = new URL(value);
    if (
      u.hostname &&
      !u.username &&
      !u.password &&
      !u.port &&
      u.protocol === "https:"
    )
      return u;
  } catch {
    /* Malformed links never become frame sources. */
  }
}

// Always derive the frame from a provider ID. Never accept pasted HTML or a
// caller's iframe URL, and keep unlisted Vimeo privacy codes intact.
export function videoProvider(value: string) {
  const u = httpsVideoLink(value);
  if (!u) return;
  const { hostname: host, pathname: path } = u;
  let id: string | undefined | null;
  if (["youtu.be", "www.youtu.be"].includes(host))
    id = path.match(/^\/([\w-]{11})\/?$/)?.[1];
  else if (
    [
      "youtube.com",
      "www.youtube.com",
      "m.youtube.com",
      "music.youtube.com",
    ].includes(host)
  )
    id = /^\/watch\/?$/.test(path)
      ? u.searchParams.get("v")
      : path.match(/^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/)?.[1];
  else if (["www.youtube-nocookie.com", "youtube-nocookie.com"].includes(host))
    id = path.match(/^\/embed\/([\w-]{11})\/?$/)?.[1];
  if (id && /^[\w-]{11}$/.test(id))
    return {
      provider: "YouTube" as const,
      embed: "https://www.youtube-nocookie.com/embed/" + id,
      ...(path.startsWith("/shorts/") && { width: 9, height: 16 }),
    };
  const match = ["vimeo.com", "www.vimeo.com"].includes(host)
    ? path.match(/^\/(\d{1,15})(?:\/([a-z0-9]{6,64}))?\/?$/i)
    : host === "player.vimeo.com"
      ? path.match(/^\/video\/(\d{1,15})\/?$/)
      : null;
  if (match) {
    const hash = match[2] ?? u.searchParams.get("h");
    if (hash !== null && !/^[a-z0-9]{6,64}$/i.test(hash)) return;
    return {
      provider: "Vimeo" as const,
      embed:
        "https://player.vimeo.com/video/" +
        match[1] +
        (hash ? "?h=" + hash : ""),
    };
  }
}

const DROPBOX_FILE_HOST = "dl.dropboxusercontent.com";

export function dropboxLink(value: string) {
  const u = httpsVideoLink(value);
  if (
    !u ||
    !["www.dropbox.com", "dropbox.com", DROPBOX_FILE_HOST].includes(u.hostname) ||
    !/^\/(?:scl\/(?:fi|fo)|s|sh)\/[\w-]+\/.+/i.test(u.pathname)
  )
    return;
  const file = u.pathname.match(/^\/(?:scl\/fi|s)\/[\w-]+\/([^/]+)$/i)?.[1];
  if (u.hostname === DROPBOX_FILE_HOST) {
    if (!file) return;
    u.hostname = "www.dropbox.com";
  }
  // iPhone browsers can get Dropbox's preview page even with dl=1. Use the
  // file host only for downloads, leaving playback and folder ZIPs separate.
  u.hash = "";
  u.searchParams.delete("raw");
  const download = new URL(u);
  if (file) download.hostname = DROPBOX_FILE_HOST;
  download.searchParams.set("dl", "1");
  const downloadUrl = download.href;
  if (!file || !/\.mp4$/i.test(file))
    return { file, downloadUrl, preview: undefined };
  u.searchParams.delete("dl");
  u.searchParams.set("raw", "1");
  return { file, downloadUrl, preview: u.href };
}

export function dropboxFileTitle(value: string) {
  const file = dropboxLink(value.trim())?.file;
  if (!file) return "";
  try {
    return decodeURIComponent(file)
      .replace(/\.[a-z0-9]{2,5}$/i, "")
      .replace(/[_\s\p{Cc}]+/gu, " ")
      .trim()
      .slice(0, 100);
  } catch {
    return "";
  }
}

export function videoItems(
  rows: DeliveryLinkInput[],
  bookingId: string,
  download: boolean,
): VideoItem[] {
  const items: VideoItem[] = [];
  for (const row of rows) {
    if (!["video", "aerial"].includes(row.type) || row.source !== "manual")
      continue;
    const url = httpsVideoLink(row.url)?.href;
    if (!url || items.some((item) => item.url === url)) continue;
    const m =
      row.metadata &&
      typeof row.metadata === "object" &&
      !Array.isArray(row.metadata)
        ? row.metadata
        : {};
    const label =
      typeof m.delivery_label === "string" && m.delivery_label.trim()
        ? m.delivery_label.trim()
        : "Video";
    const main = m.video_main === true;
    const common = { id: row.id, label, main, url };
    if (m.video_source === "stream") {
      if (
        !videoId(row.id) ||
        !videoId(bookingId) ||
        url !== privateVideo(bookingId, row.id)
      )
        continue;
      const share =
        download && videoId(m.video_share)
          ? sharedVideo(m.video_share)
          : undefined;
      items.push({
        ...common,
        streaming: true,
        download: false,
        provider: "Pixel Blaster",
        width: Number(m.video_width) || 16,
        height: Number(m.video_height) || 9,
        seconds: Number(m.video_seconds) || undefined,
        website: !!share && m.video_website === true,
        ...(share ? { share, embed: share + "?embed=1" } : {}),
      });
      continue;
    }
    const db = dropboxLink(url);
    if (
      m.video_source === "dropbox" &&
      db?.preview &&
      m.delivery_kind === "streaming"
    ) {
      // The browser receives the original MP4. It is never safe for view-only proofing.
      if (download)
        items.push({
          ...common,
          provider: "Dropbox",
          preview: db.preview,
          streaming: true,
          download: m.video_download === true,
          ...(m.video_download === true && { downloadUrl: db.downloadUrl }),
          website: false,
        });
      continue;
    }
    const external = videoProvider(url);
    const known =
      /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|instagram\.com|facebook\.com|tiktok\.com)$/.test(
        new URL(url).hostname,
      );
    const viewingLink =
      download && m.video_source === "link" && m.delivery_kind === "streaming";
    const streaming = !!external || known || viewingLink;
    if (!download && !streaming) continue;
    items.push({
      ...common,
      provider: db ? "Dropbox" : "Link",
      ...external,
      streaming,
      download: !streaming,
      ...(db && !streaming && { downloadUrl: db.downloadUrl }),
      website: (!!external || known) && m.video_website !== false,
      ...((external || known) && download ? { share: url } : {}),
    });
  }
  return items.sort((a, b) => Number(b.main) - Number(a.main));
}

export function videoEmbedCode(item: VideoItem) {
  if (!item.share || !item.embed) return "";
  const title = item.label
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const vertical = (item.height ?? 9) > (item.width ?? 16);
  const aspect = (item.width || 16) + "/" + (item.height || 9);
  return (
    '<iframe title="' +
    title +
    '" src="' +
    item.embed.replaceAll("&", "&amp;") +
    '" style="display:block;width:100%;max-width:' +
    (vertical ? "480px" : "100%") +
    ";aspect-ratio:" +
    aspect +
    ';border:0" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>'
  );
}

// Legacy embedded provider videos retain their existing website setting.
// New items need an explicit release for this shoot. Neither Dropbox files
// nor private viewing URLs can ever become public listing links.
export function publishedVideos(
  rows: DeliveryLinkInput[],
  bookingId: string | null,
  released: boolean,
): DeliveryLink[] {
  const eligible = rows.filter((row) => {
    const m = row.metadata;
    return (
      !m ||
      typeof m !== "object" ||
      Array.isArray(m) ||
      !m.video_source ||
      (!!bookingId && released)
    );
  });
  return videoItems(eligible, bookingId ?? "", true).flatMap((item) =>
    item.website && item.share
      ? [
          {
            label: item.label,
            url: item.share,
            category: "video" as const,
            source: "manual" as const,
          },
        ]
      : [],
  );
}

export function publicVideoEmbed(value: string) {
  const key = value.split("/").at(-1);
  if (videoId(key) && value === sharedVideo(key)) return value + "?embed=1";
  return videoProvider(value)?.embed ?? null;
}
