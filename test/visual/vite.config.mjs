import react from "@vitejs/plugin-react";

export default {
  root: "test/visual",
  publicDir: "../../public",
  base: "./",
  plugins: [react()],
  build: { outDir: "../../dist/visual", emptyOutDir: true },
};
