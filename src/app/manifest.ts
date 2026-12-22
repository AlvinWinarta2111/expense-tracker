import type { MetadataRoute } from "next";

// Lets you install the app on your phone's home screen (Chrome: menu → Install app / Add to Home screen;
// Safari: Share → Add to Home Screen). Long-press the icon for the "Add entry" shortcut.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "EMS · Expense Monitor",
    short_name: "EMS",
    description: "Personal expense and income tracker",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f7f5f0",
    theme_color: "#48151f",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Add entry", short_name: "Add", url: "/add", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
      { name: "Owed to me", url: "/owed" },
      { name: "Entries", url: "/entries" },
    ],
  };
}
