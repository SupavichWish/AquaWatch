import type { MetadataRoute } from "next";
import { SITE_NAME } from "@/lib/config";

// Lets phones add the site to the Home Screen as an app. iPhones only accept push notifications
// for sites added this way.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE_NAME,
    short_name: SITE_NAME,
    description: "Water usage monitoring and alerts",
    start_url: "/alerts",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0b3c7a",
    icons: [{ src: "/icon.png", sizes: "any", type: "image/png" }],
  };
}
