import type { Config } from "tailwindcss";

import plugin from "tailwindcss/plugin";
import theme from "./theme.json";

// Generate both formats at build time so opacity utilities and plain CSS
// use the same swatch. Only marked application surfaces opt into Pixel.
function variables(prefix: string, colors: Record<string, string>) {
  const entries: Record<string, string> = {};
  for (const [name, hex] of Object.entries(colors)) {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error("Invalid theme colour " + name);
    const key = "--" + prefix + "-" + name;
    entries[key] = hex;
    entries[key + "-rgb"] = [1, 3, 5]
      .map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
      .join(" ");
  }
  return entries;
}

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: "rgb(var(--brand-rgb) / <alpha-value>)",
          light: "rgb(var(--brand-light-rgb) / <alpha-value>)",
          dark: "rgb(var(--brand-dark-rgb) / <alpha-value>)",
        },
        ink: {
          DEFAULT: "rgb(var(--ink-rgb) / <alpha-value>)",
          soft: "rgb(var(--ink-soft-rgb) / <alpha-value>)",
          muted: "rgb(var(--ink-muted-rgb) / <alpha-value>)",
        },
        realtor: {
          bg: "rgb(var(--realtor-bg-rgb) / <alpha-value>)",
          soft: "rgb(var(--realtor-bg-soft-rgb) / <alpha-value>)",
          surface: "rgb(var(--realtor-surface-rgb) / <alpha-value>)",
          muted: "rgb(var(--realtor-muted-rgb) / <alpha-value>)",
          text: "rgb(var(--realtor-text-rgb) / <alpha-value>)",
          primary: "rgb(var(--realtor-primary-rgb) / <alpha-value>)",
          "primary-light": "rgb(var(--realtor-primary-light-rgb) / <alpha-value>)",
          "primary-dark": "rgb(var(--realtor-primary-dark-rgb) / <alpha-value>)",
          "surface-muted": "rgb(var(--realtor-surface-muted-rgb) / <alpha-value>)",
          accent: "rgb(var(--realtor-accent-rgb) / <alpha-value>)",
          blush: "rgb(var(--realtor-blush-rgb) / <alpha-value>)",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
      },
      boxShadow: {
        glow: "0 0 0 1px rgb(var(--brand-light-rgb) / 0.3), 0 10px 40px -10px rgb(var(--brand-light-rgb) / 0.25)",
      },
    },
  },
  plugins: [
    plugin(({ addBase }) => {
      addBase({
        ":root": {
          ...variables("pixel", theme.pixel),
          ...variables("realtor", theme.surfaces),
          ...variables("realtor", theme.tenantFallback),
        },
      });
    }),
  ],
};

export default config;
