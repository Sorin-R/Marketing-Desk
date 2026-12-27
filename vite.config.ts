import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "src/web",
  plugins: [react()],
  // These know light-dark(). For older browsers it would be rewritten in a way that ignores what is chosen in "Appearance".
  build: { outDir: "../../dist", emptyOutDir: true, cssTarget: ["chrome125", "edge125", "firefox128", "safari17.5"], license: { fileName: "licences.md" } },
  // "npm run dev:web" shows changes at once and passes data requests to the running app.
  server: { port: 5173, proxy: { "/api": { target: "http://127.0.0.1:4600", changeOrigin: false } } },
});
