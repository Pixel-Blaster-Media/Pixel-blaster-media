import type { MetadataRoute } from "next";
import theme from "../theme.json";

/**
 * Web app manifest — makes the platform installable from the browser
 * ("Add to Home Screen") so the admin launches full-screen like a
 * native app. start_url goes straight to the calendar: signed-in admins land
 * on today's mobile Day view, while everyone else gets the normal sign-in
 * redirect first.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Pixel Blaster Booking",
    short_name: "PB Booking",
    description:
      "Real estate media booking, delivery, and client portals.",
    start_url: "/admin/calendar",
    display: "standalone",
    background_color: theme.surfaces.bg,
    theme_color: theme.pixel.primary,
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
