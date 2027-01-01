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

    const range = req.headers.range;
    // Always ask googlevideo for a range. A full-body request from a datacenter
    // IP is answered with 403 (empty body) — which is why every proxy-backed
    // preload failed and playback fell back to tainted CDN URLs; the same URL
    // served `Range: bytes=0-2047` returns 206 with real bytes. The browser only
    // sends Range on some media requests, and fetch() never does, so the proxy
    // must add one itself.
    //
    // The range is bounded: a function response cannot exceed a few MB, so an
    // unbounded `bytes=0-` on a long track would be cut off mid-body and the
    // media element would stop there. A bounded chunk carries Content-Range, so
    // the element keeps asking for the rest as it plays.
    const CHUNK = 3 * 1024 * 1024;
    let start = 0;
    let end = start + CHUNK - 1;
    if (range) {
      const m = /bytes\s*=\s*(\d+)\s*-\s*(\d*)/i.exec(range);
      if (m) {
        start = Number(m[1]) || 0;
        end = start + CHUNK - 1;
        if (m[2]) end = Math.min(end, Number(m[2]));
      }
    }
    const upstreamRange = `bytes=${start}-${end}`;
    const fetchUpstream = (s) => {
      const headers = { "User-Agent": s.ua, Referer: "https://music.youtube.com/", Range: upstreamRange };
      return fetch(s.url, { headers, redirect: "follow" });
    };

    // ?probe=1 answers "can this deployment actually read the bytes?" without a
    // browser: it resolves, fetches a slice and reports what came back. The
    // media element only ever says "error", which hides the real cause.
    if (params.get("probe") === "1") {
      const s = await resolveStream(videoId, quality, { fresh: true });
      const describe = async (headers) => {
        try {
          const r = await fetch(s.url, { headers, redirect: "follow", signal: AbortSignal.timeout(20000) });
          let got = 0;
          let readError = null;
          try { got = (await r.arrayBuffer()).byteLength; } catch (e) { readError = String(e.message || e); }
          return { status: r.status, len: r.headers.get("content-length"), bytesRead: got, readError };
        } catch (e) { return { fetchError: String(e.message || e) }; }
      };
      const playerHeaders = { "User-Agent": s.ua, Referer: "https://music.youtube.com/" };
      const withHeaders = await describe(playerHeaders);
      const ranged = await describe({ ...playerHeaders, Range: "bytes=0-2047" });
      const rangedPlain = await describe({ Range: "bytes=0-2047" });
      return sendJson(res, 200, {
        host: (() => { try { return new URL(s.url).host; } catch { return null; } })(),
        mimeType: s.mimeType,
        bitrate: s.bitrate,
        withHeaders,
        ranged,
        rangedPlain,
        plain: await describe({}),
      }, "private, no-store");
    }

    let stream = await resolveStream(videoId, quality);
    let upstream = await fetchUpstream(stream);
    if (upstream.status === 403 || upstream.status === 410) {
      // A cached URL resolved by another instance (different egress IP) is the
      // usual reason for this. Re-resolve once and try again.
      stream = await resolveStream(videoId, quality, { fresh: true });
      upstream = await fetchUpstream(stream);
    }
    if (!upstream.ok && upstream.status !== 206) {
      let host = null;
      try { host = new URL(stream.url).host; } catch { /* opaque */ }
      return sendJson(res, 502, { error: `upstream HTTP ${upstream.status}`, host, range: range || null });
    }

    // A ranged upstream answer is passed through as 206 with its Content-Range,
    // even when the client asked for everything: this response holds one chunk.
    res.statusCode = upstream.status === 206 ? 206 : 200;
    res.setHeader("Content-Type", upstream.headers.get("content-type") || stream.mimeType || "audio/webm");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Range");
    res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
    res.setHeader("Accept-Ranges", "bytes");
    const len = upstream.headers.get("content-length");
    const cr = upstream.headers.get("content-range");
    if (len) res.setHeader("Content-Length", len);
    if (cr) res.setHeader("Content-Range", cr);
    // Callers that want the whole file (the blob preload) need to know whether
    // this body is all of it, or only the first chunk.
    const total = cr ? Number((/\/(\d+)\s*$/.exec(cr) || [])[1] || 0) : Number(len || 0);
    const complete = !total || (cr ? upstream.status === 206 && end - start + 1 >= total : true);
    res.setHeader("X-Audio-Complete", complete ? "1" : "0");
    res.setHeader("X-Audio-Total", String(total || 0));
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
