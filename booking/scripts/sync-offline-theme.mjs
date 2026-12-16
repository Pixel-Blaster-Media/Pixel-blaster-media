// The phone must be able to open the cached schedule without a stylesheet,
// network, database, or app runtime. Keep the static fallback self-contained.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const file = (path) => new URL("../" + path, import.meta.url);
const read = (path) => readFileSync(file(path), "utf8");
const { pixel, surfaces } = JSON.parse(read("theme.json"));

function sync(path, pattern, content) {
  const original = read(path);
  if (!pattern.test(original)) throw Error("Missing theme marker in " + path);
  const updated = original.replace(pattern, () => content);
  if (original !== updated) {
    if (process.argv.includes("--check")) throw Error("Run npm run theme:sync to refresh " + path);
    writeFileSync(file(path), updated);
  }
  return updated;
}

const swatches = {
  bg: surfaces.bg, text: surfaces.text, muted: surfaces.muted,
  surface: surfaces.surface, border: pixel.border,
  primary: pixel.primary, dark: pixel["primary-dark"],
};
const declarations = Object.entries(swatches).map(([name, value]) => {
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw Error("Invalid offline colour " + name);
  return "        --" + name + ": " + value + ";";
});
const offline = sync("public/offline.html", /<!-- theme:start -->[\s\S]*?<!-- theme:end -->/,
  `<!-- theme:start -->
    <meta name="theme-color" content="${surfaces.bg}" />
    <style>
      :root {
${declarations.join("\n")}
      }
    </style>
    <!-- theme:end -->`);

// Updating the pre-cached assets must change the installed worker's bytes.
const revision = createHash("sha256").update(offline).update(read("app/manifest.ts"))
  .digest("hex").slice(0, 12);
sync("public/sw.js", /^const CACHE_NAME = "pixel-booking-shell-[\w-]+";/m,
  'const CACHE_NAME = "pixel-booking-shell-' + revision + '";');
