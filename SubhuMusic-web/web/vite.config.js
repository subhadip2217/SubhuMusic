import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import search from "./api/search.js";
import browse from "./api/browse.js";
import home from "./api/home.js";
import suggestions from "./api/suggestions.js";
import next from "./api/next.js";
import streamUrl from "./api/stream-url.js";
import audio from "./api/audio.js";

// In production these same handlers run as Vercel serverless functions
// (web/api/*). This middleware mounts them in `vite dev` too, so local
// development and the preview behave exactly like the deployed site.
const routes = {
  "/api/search": search,
  "/api/browse": browse,
  "/api/home": home,
  "/api/suggestions": suggestions,
  "/api/next": next,
  "/api/stream-url": streamUrl,
  "/api/audio": audio,
};

function apiMiddleware() {
  const mounted = async (req, res, nextFn) => {
    const path = (req.url || "").split("?")[0];
    const handler = routes[path];
    if (!handler) return nextFn();
    try {
      await handler(req, res);
    } catch (e) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: String(e.message || e) }));
    }
  };
  return {
    name: "subhumusic-api",
    configureServer(server) {
      server.middlewares.use(mounted);
    },
    configurePreviewServer(server) {
      server.middlewares.use(mounted);
    },
  };
}

export default defineConfig({
  plugins: [react(), apiMiddleware()],
  server: { host: true, port: 5173, allowedHosts: true },
  preview: { host: true, port: 5173, allowedHosts: true },
});
