import type { MetadataRoute } from "next";

/**
 * Served at /manifest.webmanifest. The icons are built by tools/brand/build-app-icons.mjs.
 * Keep `description` in step with metadata.description in layout.tsx (a test checks).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Hypher",
    short_name: "Hypher",
    description:
      "Project memory under your coding agents. Capture the project, they read one note, they write back.",
    start_url: "/app",
    display: "standalone",
    background_color: "#EAEBE6",
    theme_color: "#EAEBE6",
    icons: [
      { src: "/brand/app-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/app-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/app-icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
