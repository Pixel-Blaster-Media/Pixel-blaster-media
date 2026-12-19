"use client";

import { useRef, useState } from "react";
import { Search, X } from "lucide-react";
import SettingsHub, { type SettingsGroup } from "./SettingsHub";

function normalize(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

export function findSettings(groups: readonly SettingsGroup[], query: string) {
  const words = query.trim().split(/\s+/).map(normalize).filter(Boolean);
  return groups
    .map((group) => ({
      ...group,
      sections: group.sections.filter((item) => {
        if (!words.length) return !item.searchOnly;
        const haystack = normalize([item.title, item.description, item.keywords].join(" "));
        return words.every((word) => haystack.includes(word));
      }),
    }))
    .filter((group) => group.sections.length);
}

export default function SettingsDirectory({ groups }: { groups: readonly SettingsGroup[] }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const filtered = findSettings(groups, query);
  const count = filtered.reduce((n, group) => n + group.sections.length, 0);
  function clear() {
    setQuery("");
    input.current?.focus();
  }

  return (
    <>
      <div className="setting-search" role="search" aria-label="Settings">
        <Search aria-hidden size={19} />
        <input
          ref={input}
          type="search"
          placeholder="Find a setting…"
          aria-label="Find a setting"
          autoComplete="off"
          value={query}
          aria-controls="setting-results"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") clear();
            if (event.key === "Enter" && count === 1) results.current?.querySelector("a")?.click();
          }}
        />
        {query && (
          <button type="button" onClick={clear} aria-label="Clear search">
            <X size={17} />
          </button>
        )}
      </div>
      <div id="setting-results" ref={results}>
        <span className="sr-only" role="status">
          {query && count ? count + (count === 1 ? " setting found" : " settings found") : ""}
        </span>
        <SettingsHub groups={filtered} />
      </div>
    </>
  );
}
