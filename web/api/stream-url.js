import { resolveStream, diagStream, sendJson, q } from "./_lib.js";

// Direct (unproxied) stream URL — only used as a fallback if /api/audio fails.
export default async function handler(req, res) {
  try {
    const videoId = q(req).get("videoId");
    const quality = q(req).get("quality") || "auto";
    if (!videoId) return sendJson(res, 400, { error: "missing videoId" });
    if (q(req).get("diag") === "1") {
      const results = await diagStream(videoId);
      return sendJson(res, 200, { videoId, region: process.env.VERCEL_REGION || null, results });
    }
    const s = await resolveStream(videoId, quality);
    return sendJson(res, 200, { url: s.url, mimeType: s.mimeType, bitrate: s.bitrate, expiresAt: s.expiresAt });
  } catch (e) {
    return sendJson(res, 502, { error: String(e.message || e) });
  }
}
