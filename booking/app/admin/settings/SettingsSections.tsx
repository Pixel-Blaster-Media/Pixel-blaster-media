"use client";

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

type Panel = {
  id: string;
  title: string;
  count?: number;
  content: ReactNode;
  detail?: string;
};

function subscribe(change: () => void) {
  window.addEventListener("hashchange", change);
  window.addEventListener("popstate", change);
  return () => {
    window.removeEventListener("hashchange", change);
    window.removeEventListener("popstate", change);
  };
}
const getHash = () => location.hash.slice(1);
const serverHash = () => null;

/** Use real fragment links so direct URLs, history and the provider callbacks
 * work. Keep all editors mounted while moving between sections. */
export default function SettingsSections({
  label,
  panels,
  directory,
  initial,
}: {
  label: string;
  panels: Panel[];
  directory?: ReactNode;
  initial?: string;
}) {
  const hash = useSyncExternalStore(subscribe, getHash, serverHash);
  const selected = hash || initial;
  const current =
    panels.find((p) => p.id === selected || (p.detail && p.detail === selected)) ??
    (directory ? undefined : panels[0]);
  const invalid = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const id = current?.id;
  const detail = current?.detail;
  const isDirectory = !!directory;
  useEffect(() => {
    if (!hash || !root.current) return;
    // A fragment can point into a panel that was hidden when the link was clicked.
    const target = document.getElementById(hash);
    if (!target || !root.current.contains(target)) return;
    if (detail === hash && target instanceof HTMLDetailsElement) {
      target.open = true;
      target.querySelector("summary")?.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    } else if (isDirectory && (id === hash || hash === "connections")) {
      root.current
        .querySelector<HTMLAnchorElement>(id ? ".setting-back" : "#connections a")
        ?.focus({ preventScroll: true });
      root.current.scrollIntoView({ block: "start" });
    }
  }, [hash, id, detail, isDirectory]);
  return (
    <div className="setting-sections" ref={root}>
      {directory ? (
        <>
          <div id="connections" hidden={hash !== null && !!current}>
            {directory}
          </div>
          {current && (
            <a href="#connections" className="setting-back">
              <ArrowLeft size={16} aria-hidden />
              All connections
            </a>
          )}
        </>
      ) : (
        <nav className="setting-switch" aria-label={label}>
          {panels.map((p) => (
            <a key={p.id} href={"#" + p.id} aria-current={current === p ? "location" : undefined}>
              {p.title}
              {p.count != null && <span>{p.count}</span>}
            </a>
          ))}
        </nav>
      )}
      {panels.map((p) => (
        <div
          key={p.id}
          id={directory ? undefined : p.id}
          className="setting-area"
          hidden={hash !== null && current !== p}
          onInvalidCapture={(event) => {
            // A shared form can have an invalid input on a different panel.
            if (invalid.current) return;
            invalid.current = true;
            const field = event.target as HTMLInputElement;
            if (current !== p) {
              event.preventDefault();
              window.location.hash = p.id;
              requestAnimationFrame(() => field.focus());
            }
            requestAnimationFrame(() => {
              invalid.current = false;
            });
          }}
        >
          {p.content}
        </div>
      ))}
    </div>
  );
}
