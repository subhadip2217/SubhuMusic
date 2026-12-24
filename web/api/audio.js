import { Readable } from "node:stream";
import { resolveStream, sendJson, q } from "./_lib.js";

// Ad-free audio proxy: resolves the audio-only stream server-side (same
// ANDROID/IOS clients as the APK), then streams the bytes to the browser
// with Range support so seeking works. No video, no ads, no trackers.
export default async function handler(req, res) {
  try {
    const videoId = q(req).get("videoId");
    const quality = q(req).get("quality") || "auto";
    if (!videoId) return sendJson(res, 400, { error: "missing videoId" });

    const stream = await resolveStream(videoId, quality);
    const headers = { "User-Agent": stream.ua, Referer: "https://music.youtube.com/" };
    const range = req.headers.range;
    if (range) headers.Range = range;

    const upstream = await fetch(stream.url, { headers, redirect: "follow" });
    if (!upstream.ok && upstream.status !== 206) {
      return sendJson(res, 502, { error: `upstream HTTP ${upstream.status}` });
    }

    res.statusCode = upstream.status;
    res.setHeader("Content-Type", upstream.headers.get("content-type") || stream.mimeType || "audio/webm");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Range");
    res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
    res.setHeader("Accept-Ranges", "bytes");
    const len = upstream.headers.get("content-length");
    const cr = upstream.headers.get("content-range");
    if (len) res.setHeader("Content-Length", len);
    if (cr) res.setHeader("Content-Range", cr);
    res.setHeader("Cache-Control", "private, max-age=3600");

    if (req.method === "HEAD" || !upstream.body) return res.end();
    const bodyStream = Readable.fromWeb(upstream.body);
    bodyStream.on("error", () => { try { res.end(); } catch { /* client already gone */ } });
    req.on("close", () => { try { bodyStream.destroy(); } catch { /* noop */ } });
    bodyStream.pipe(res);
  } catch (e) {
    if (!res.headersSent) return sendJson(res, 502, { error: String(e.message || e) });
    try { res.end(); } catch { /* noop */ }
  }
}
