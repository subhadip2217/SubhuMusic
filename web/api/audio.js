import { Readable } from "node:stream";
import { resolveStream, sendJson, q, EDGE_CACHE_STREAM } from "./_lib.js";

// Ad-free audio proxy: resolves the audio-only stream server-side (same
// ANDROID/IOS clients as the APK), then streams the bytes to the browser
// with Range support so seeking works. No video, no ads, no trackers.
//
// Three call shapes, all served by this one function so they share its warm
// resolve cache (a Vercel function instance keeps module state):
//   ?warm=1              boot the function only (works around cold starts)
//   ?videoId=..&resolve=1 resolve now, stream later — the prefetch the
//                        player uses so the <audio> request is a cache hit
//   ?videoId=..           the real byte stream (Range-aware)
export default async function handler(req, res) {
  try {
    const params = q(req);
    // Warm-up ping: pay the cold start while the user is still browsing.
    if (params.get("warm") === "1") {
      res.statusCode = 204;
      res.setHeader("Cache-Control", "no-store");
      return res.end();
    }
    const videoId = params.get("videoId");
    const quality = params.get("quality") || "auto";
    if (!videoId) return sendJson(res, 400, { error: "missing videoId" });

    // Resolve-only prefetch: the URL is kept server-side, so the browser's
    // media request that follows is answered from this cache in a few ms
    // instead of paying a full InnerTube player round trip on the tap path.
    if (params.get("resolve") === "1") {
      const s = await resolveStream(videoId, quality);
      const ttl = Math.min(240, Math.floor(Math.max(0, s.expiresAt - Date.now()) / 1000) - 60);
      return sendJson(res, 200, { url: s.url, mimeType: s.mimeType, bitrate: s.bitrate, expiresAt: s.expiresAt },
        ttl > 30 ? EDGE_CACHE_STREAM : "private, no-store");
    }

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

    // Buffer the body instead of piping it.
    //
    // Piping tied the response to the *request*'s close event, and in the
    // current Node runtime that fires as soon as the (empty) request stream
    // ends — so the pipe was destroyed while the response was still being
    // written. The browser saw a truncated body and reported a media error,
    // which is why deck preloads failed for every video and playback fell back
    // to tainted CDN URLs (and the Web Audio analyser read silence). An
    // audio-only stream is a few MB, so holding it in memory is cheap and
    // removes the whole failure mode.
    const declared = Number(len || 0);
    if (declared && declared > 40 * 1024 * 1024) {
      // Very long audio: keep streaming, but hang the teardown off the
      // response (client disconnected) rather than the request.
      const bodyStream = Readable.fromWeb(upstream.body);
      bodyStream.on("error", () => { try { res.end(); } catch { /* client gone */ } });
      res.on("close", () => {
        if (!res.writableEnded) { try { bodyStream.destroy(); } catch { /* noop */ } }
      });
      bodyStream.pipe(res);
      return;
    }
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.setHeader("Content-Length", String(buffer.length));
    return res.end(buffer);
  } catch (e) {
    if (!res.headersSent) return sendJson(res, 502, { error: String(e.message || e) });
    try { res.end(); } catch { /* noop */ }
  }
}
