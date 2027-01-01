import { resolveStream, diagStream, sendJson, q, EDGE_CACHE_STREAM } from "./_lib.js";

// Direct (unproxied) stream URL — only used as a fallback if /api/audio fails.
export default async function handler(req, res) {
  try {
    const params = q(req);
    // Warm-up ping: boots the function (the expensive part of a cold start)
    // while the user is still browsing, so the first play never pays it.
    if (params.get("warm") === "1") {
      res.statusCode = 204;
      res.setHeader("Cache-Control", "no-store");
      return res.end();
    }
    const videoId = params.get("videoId");
    const quality = params.get("quality") || "auto";
    if (!videoId) return sendJson(res, 400, { error: "missing videoId" });
    if (params.get("diag") === "1") {
      const results = await diagStream(videoId);
      return sendJson(res, 200, { videoId, region: process.env.VERCEL_REGION || null, results });
    }
    const s = await resolveStream(videoId, quality);
    // Stream URLs stay valid for hours, so the edge can serve this descriptor
    // for a few minutes: prefetching a track then becomes an ~30ms CDN hit
    // instead of a resolver round trip, which is what makes the switch to the
    // next song feel instant.
    const remainingMs = Math.max(0, s.expiresAt - Date.now());
    const edgeTtl = Math.min(240, Math.floor(remainingMs / 1000) - 60);
    return sendJson(res, 200, { url: s.url, mimeType: s.mimeType, bitrate: s.bitrate, expiresAt: s.expiresAt },
      edgeTtl > 30 ? EDGE_CACHE_STREAM : "private, no-store");
  } catch (e) {
    return sendJson(res, 502, { error: String(e.message || e) });
  }
}
