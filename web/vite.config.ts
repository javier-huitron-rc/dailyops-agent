import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  // Lee el .env de la raíz del repo (solo expone al navegador las variables VITE_*, como VITE_STEP_MS).
  envDir: fileURLToPath(new URL("..", import.meta.url)),
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    allowedHosts: [".trycloudflare.com"],
    proxy: {
      "/api": {
        target: "http://localhost:3001",
        // Si la API se cae, cierra también el stream SSE del navegador para que se entere y reconecte.
        configure: (proxy) => {
          proxy.on("proxyRes", (upstream, _req, res) => { upstream.on("close", () => res.end()); });
        },
      },
    },
  },
});
