"use client";
/* eslint-disable @next/next/no-img-element -- Protected stills go through the same booking grant as playback. */
import { useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Check,
  CodeXml,
  Download,
  Film,
  Link2,
  LockKeyhole,
  Play,
} from "lucide-react";
import { videoEmbedCode, type VideoItem } from "@/lib/booking/videos";
import styles from "./Videos.module.css";

function runtime(seconds?: number) {
  return seconds
    ? Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0")
    : "";
}

function Poster({ item }: { item: VideoItem }) {
  const [failed, setFailed] = useState(false);
  if (failed || item.provider !== "Pixel Blaster") return null;
  return (
    <img
      alt=""
      loading="lazy"
      src={new URL(item.url).pathname + "?poster=1"}
      onError={() => setFailed(true)}
    />
  );
}

function CopyActions({ item }: { item: VideoItem }) {
  const [mode, setMode] = useState<"link" | "embed" | null>(null);
  const [copied, setCopied] = useState("");
  const [manual, setManual] = useState(false);
  const code = videoEmbedCode(item);
  async function copy(type: "link" | "embed") {
    try {
      await navigator.clipboard.writeText(
        type === "embed" ? code : item.share!,
      );
      setCopied(type === "embed" ? "Embed code copied" : "Link copied");
      setManual(false);
    } catch {
      setMode(type);
      setManual(true);
      setCopied("");
    }
  }
  return (
    <>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.primary}
          onClick={() => void copy("link")}
        >
          <Link2 size={17} />
          Copy link
        </button>
        {code && (
          <button
            type="button"
            className={styles.secondary}
            aria-expanded={mode === "embed"}
            onClick={() => {
              setMode(mode === "embed" ? null : "embed");
              setManual(false);
              setCopied("");
            }}
          >
            <CodeXml size={18} />
            Embed video
          </button>
        )}
      </div>
      {mode && (
        <div className={styles.code}>
          <label>
            {mode === "embed" ? "Website embed code" : "Share link"}
            <textarea
              rows={mode === "embed" ? 4 : 2}
              readOnly
              spellCheck={false}
              onFocus={(e) => e.currentTarget.select()}
              value={mode === "embed" ? code : item.share}
            />
          </label>
          {manual ? (
            <p role="status">
              Select the text above and choose Copy on your device.
            </p>
          ) : (
            <button
              type="button"
              className={styles.secondary}
              onClick={() => void copy("embed")}
            >
              Copy embed code
            </button>
          )}
          <button
            type="button"
            className={styles.text}
            onClick={() => {
              setMode(null);
              setManual(false);
            }}
          >
            Close
          </button>
        </div>
      )}
      {copied && (
        <p role="status" className={styles.note}>
          {copied}
        </p>
      )}
    </>
  );
}

function Player({ item, canCopy }: { item: VideoItem; canCopy: boolean }) {
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const hosted = item.provider === "Pixel Blaster";
  const vertical = (item.height ?? 9) > (item.width ?? 16);
  const frame = hosted
    ? new URL(item.url).pathname + "?play=1"
    : item.embed
      ? item.embed + (item.embed.includes("?") ? "&" : "?") + "autoplay=1"
      : "";
  const playable = !!(frame || item.preview);
  return (
    <div className={styles.feature}>
      <div className={styles.heading}>
        <h2>{item.label}</h2>
        <a
          href={hosted ? new URL(item.url).pathname : item.url}
          className={styles.open}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={"Open " + item.label + " in a new tab"}
          title="Open in a new tab"
        >
          <ArrowUpRight size={20} />
        </a>
      </div>
      {playable ? (
        <div className={styles.screen} data-vertical={vertical || undefined}>
          {!playing ? (
            <button
              type="button"
              className={styles.play}
              aria-label={"Play " + item.label}
              onClick={() => setPlaying(true)}
            >
              <Poster item={item} />
              <span className={styles.provider}>{item.provider}</span>
              <span className={styles.disc}>
                <Play size={24} fill="currentColor" />
              </span>
              {item.seconds && (
                <span className={styles.time}>{runtime(item.seconds)}</span>
              )}
            </button>
          ) : item.preview ? (
            failed ? (
              <a
                href={item.url}
                className={styles.fallback}
                target="_blank"
                rel="noreferrer"
              >
                Playback unavailable. Open in Dropbox ↗
              </a>
            ) : (
              <video
                src={item.preview}
                aria-label={item.label}
                playsInline
                controls
                autoPlay
                onError={() => setFailed(true)}
              />
            )
          ) : (
            <iframe
              src={frame}
              title={item.label}
              referrerPolicy="strict-origin-when-cross-origin"
              allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
              allowFullScreen
            />
          )}
        </div>
      ) : (
        <a
          className={styles.secondary}
          href={item.url}
          target="_blank"
          rel="noreferrer"
        >
          <Play size={16} />
          Open video
        </a>
      )}
      {playing && !hosted && !failed && (
        <a
          href={item.url}
          target="_blank"
          rel="noreferrer"
          className={styles.text}
        >
          Watch on {item.provider} ↗
        </a>
      )}
      {canCopy && item.share ? (
        <CopyActions key={item.share} item={item} />
      ) : (
        hosted && (
          <p className={styles.note}>
            <LockKeyhole size={14} />
            Private viewing in Booking
          </p>
        )
      )}
    </div>
  );
}

export default function VideoDelivery({
  items,
  canCopy,
  manage,
}: {
  items: VideoItem[];
  canCopy: boolean;
  manage?: (item: VideoItem, isMain: boolean) => ReactNode;
}) {
  const [selected, setSelected] = useState("");
  const top = useRef<HTMLDivElement>(null);
  const films = items.filter((item) => item.streaming);
  const files = items.filter((item) => item.download);
  const current = films.find((item) => item.id === selected) ?? films[0];
  function choose(item: VideoItem) {
    setSelected(item.id);
    if (top.current && top.current.getBoundingClientRect().top < 0)
      top.current.scrollIntoView({ block: "start" });
  }
  if (!items.length) return null;
  return (
    <section className={styles.delivery} aria-label="Video delivery">
      <div className={styles.layout} data-files-only={!current || undefined}>
        {current && (
          <div ref={top} className={styles.lead}>
            <Player key={current.id} item={current} canCopy={canCopy} />
            {manage?.(current, current.id === films[0].id)}
          </div>
        )}
        <div className={styles.rail}>
          {!!films.length && (
            <div>
              <h3>
                Videos <span>{String(films.length).padStart(2, "0")}</span>
              </h3>
              {films.map((item, index) => (
                <button
                  type="button"
                  key={item.id}
                  className={styles.row}
                  aria-pressed={item.id === current.id}
                  onClick={() => choose(item)}
                >
                  <span className={styles.thumb} data-source={item.provider}>
                    <Play size={16} fill="currentColor" />
                    <Poster item={item} />
                  </span>
                  <span className={styles.caption}>
                    <b>{item.label}</b>
                    <small>
                      {[
                        !index ? "Main" : "",
                        item.provider,
                        runtime(item.seconds),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                  {item.id === current.id && <Check size={18} />}
                </button>
              ))}
            </div>
          )}
          {!!files.length && (
            <div>
              <h3>
                Downloads <span>{String(files.length).padStart(2, "0")}</span>
              </h3>
              {files.map((item) => (
                <div key={item.id}>
                  <a
                    className={styles.row}
                    href={item.downloadUrl ?? item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    download
                  >
                    <span className={styles.file}>
                      <Download size={19} />
                    </span>
                    <span className={styles.caption}>
                      <b>{item.label}</b>
                      <small>
                        {item.downloadUrl
                          ? "Download from Dropbox"
                          : "Download file"}
                      </small>
                    </span>
                    <ArrowUpRight size={17} />
                  </a>
                  {!item.streaming && manage?.(item, false)}
                </div>
              ))}
            </div>
          )}
          {!current && files.some((item) => !item.downloadUrl) && (
            <p className={styles.note}>
              <Film size={16} />
              These files open with the original provider.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
