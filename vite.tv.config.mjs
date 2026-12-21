import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The Android TV web bundle: the same React tree, a different entry.
// Output is isolated from the desktop dist/ so the two builds never mix.
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    outDir: "build/tv-web",
    emptyOutDir: true,
    minify: "terser",
    target: "es2020",
    sourcemap: false,
    rollupOptions: {
      input: "tv/index.html",
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
          settings: ["./src/pages/SettingsPage"],
          movie: ["./src/pages/MoviePage"],
          tv: ["./src/pages/TVPage"],
        },
      },
    },
  },
});
