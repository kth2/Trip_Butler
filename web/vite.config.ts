import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

// GitHub Pages serves the app from /<repo>/. The deploy workflow sets VITE_BASE.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const base = (globalThis as any).process?.env?.VITE_BASE || "/";

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: "auto",
      manifest: {
        name: "Trip Butler",
        short_name: "Trip Butler",
        description: "Flight deal radar from Malaysia, scored against real price history.",
        start_url: ".",
        scope: ".",
        display: "standalone",
        orientation: "portrait",
        background_color: "#f2f5f3",
        theme_color: "#f2f5f3",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      injectManifest: { globPatterns: ["**/*.{js,css,html,png,svg,ico,webmanifest,woff2}"] },
      devOptions: { enabled: false },
    }),
  ],
  test: { environment: "node" },
});
