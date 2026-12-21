import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The Android TV web bundle: the same React tree, a different entry.
// `root` is tv/ so the built index.html lands at the top of the output
// directory; the app modules live in ../src and are imported from there.
export default defineConfig({
  root: "tv",
  plugins: [react()],
  base: "./",
  build: {
    outDir: "../build/tv-web",
    emptyOutDir: true,
    minify: "terser",
    target: "es2020",
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: "index.html",
    },
  },
});
