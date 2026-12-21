import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The Android TV web bundle: the same React tree, a different entry.
//
// Paths are absolute on purpose. With root: "tv" a relative input is resolved
// against the working directory, which made the build pick up the desktop
// index.html and fail on its /src/main.jsx.
const tvRoot = fileURLToPath(new URL("./tv", import.meta.url));
const tvEntry = fileURLToPath(new URL("./tv/index.html", import.meta.url));
const tvOutDir = fileURLToPath(new URL("./build/tv-web", import.meta.url));

export default defineConfig({
  root: tvRoot,
  plugins: [react()],
  base: "./",
  build: {
    outDir: tvOutDir,
    emptyOutDir: true,
    minify: "terser",
    target: "es2020",
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: tvEntry,
    },
  },
});
