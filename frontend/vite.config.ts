/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

/** En dev, sert les fichiers des widgets Scriptable sous /widgets/ comme le fait l'image Docker (COPY du Dockerfile). */
const widgets: Plugin = {
  name: "scriptable-widgets",
  configureServer(server) {
    server.middlewares.use("/widgets", (req, res, next) => {
      const name = (req.url ?? "").split("?")[0].replace(/^\//, "");
      if (!/^[\w-]+\.js$/.test(name) || name.endsWith(".test.js")) return next();
      try {
        res.setHeader("Content-Type", "text/javascript; charset=utf-8");
        res.end(readFileSync(new URL(`../widgets/scriptable/${name}`, import.meta.url)));
      } catch {
        next();
      }
    });
  },
};

export default defineConfig({
  plugins: [react(), widgets],
  server: {
    // en dev, l'API tourne à part (uvicorn sur 8000)
    proxy: { "/api": process.env.API_URL ?? "http://127.0.0.1:8000" },
  },
  build: { outDir: "dist", sourcemap: false },
  test: { environment: "jsdom", setupFiles: ["./src/test/setup.ts"], globals: false },
});
