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
      let s = await resolveStream(videoId, quality);

      // A resolver can return a signed googlevideo URL even when YouTube will
      // refuse the bytes from this function's egress IP. Returning that URL as
      // a successful prefetch makes the player choose /api/audio, wait for a
      // media error, and only then fall back to the browser-side resolver.
      // Verify a tiny range now, while this work is still on the background
      // prefetch path, so a blocked server stream is never advertised as ready.
      const verifyBytes = async (candidate) => {
        let reader = null;
        try {
          const response = await fetch(candidate.url, {
            headers: {
              "User-Agent": candidate.ua,
              Referer: "https://music.youtube.com/",
              Range: "bytes=0-2047",
            },
            redirect: "follow",
            signal: AbortSignal.timeout(7000),
          });
          const type = response.headers.get("content-type") || "";
          const validType = !type || type.startsWith("audio/") || type.startsWith("video/")
            || type === "application/octet-stream";
          if (!response.ok || !validType || !response.body) {
            if (response.body) await response.body.cancel().catch(() => {});
            return { ok: false, status: response.status, bytes: 0 };
          }
          reader = response.body.getReader();
          const first = await reader.read();
          const bytes = first.value?.byteLength || 0;
          await reader.cancel().catch(() => {});
          return { ok: bytes > 0, status: response.status, bytes };
        } catch (error) {
          if (reader) await reader.cancel().catch(() => {});
          return { ok: false, status: null, bytes: 0, error: String(error?.message || error) };
        }
      };

      let check = await verifyBytes(s);
      // A URL can be stale or tied to a different function instance's egress.
      // Resolve once afresh and validate that candidate before giving up.
      if (!check.ok && (check.status === 403 || check.status === 410 || check.bytes === 0)) {
        s = await resolveStream(videoId, quality, { fresh: true });
        check = await verifyBytes(s);
      }
      if (!check.ok) {
        let host = null;
        try { host = new URL(s.url).host; } catch { /* opaque URL */ }
        return sendJson(res, 502, {
          error: "server audio stream is not readable from this deployment",
          stage: "resolve-byte-check",
          upstreamStatus: check.status,
          host,
        }, "private, no-store");
      }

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
    // googlevideo refuses a large range from a datacenter egress (probe: 2KB ->
    // 206, 3MB -> 403), so a chunk stays small. 512KB is ~30s of 136kbps audio,
    // plenty for the element to keep buffering ahead while it asks for more.
    const CHUNK = 512 * 1024;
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
      const bigRange = await describe({ ...playerHeaders, Range: "bytes=0-3145727" });
      // Size sweep so the working chunk size can be measured, not guessed.
      const sizesParam = params.get("sizes");
      const sweep = sizesParam
        ? await Promise.all(sizesParam.split(",").slice(0, 8).map(async (raw) => {
          const n = Number(raw);
          if (!Number.isFinite(n) || n <= 0) return { size: raw, error: "bad size" };
          const r = await describe({ ...playerHeaders, Range: `bytes=0-${Math.max(0, Math.floor(n) - 1)}` });
          return { size: n, status: r.status, bytesRead: r.bytesRead, fetchError: r.fetchError };
        }))
        : undefined;
      return sendJson(res, 200, {
        host: (() => { try { return new URL(s.url).host; } catch { return null; } })(),
        mimeType: s.mimeType,
        bitrate: s.bitrate,
        withHeaders,
        ranged,
        rangedPlain,
        bigRange,
        sweep,
        plain: await describe({}),
      }, "private, no-store");
    }

    const emitJson = params.get("emit") === "json";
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

    // A client that asked for a range gets a 206 with the chunk's Content-Range
    // (the media element uses it to request the rest). A plain GET gets a 200
    // carrying the first chunk, flagged as incomplete for the blob preload.
    res.statusCode = range && upstream.status === 206 ? 206 : 200;
    res.setHeader("Content-Type", upstream.headers.get("content-type") || stream.mimeType || "audio/webm");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Range");
    res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
    res.setHeader("Accept-Ranges", "bytes");
    const len = upstream.headers.get("content-length");
    const cr = upstream.headers.get("content-range");
    if (range && cr) res.setHeader("Content-Range", cr);
    // A piped body has no length up front, so the blob preload is told this is
    // a chunk rather than the whole file and leaves the track to the stream.
    const total = cr ? Number(cr.split("/")[1] || 0) : 0;
    res.setHeader("X-Audio-Complete", "0");
    res.setHeader("X-Audio-Total", String(total || 0));
    res.setHeader("Cache-Control", "private, max-age=3600");

    if (emitJson) {
      // Bisect mode: read the chunk the byte path would stream and report it,
      // so a failure can be attributed to the fetch or to the response.
      let bytes = 0;
      let readError = null;
      try { bytes = (await upstream.arrayBuffer()).byteLength; } catch (e) { readError = String(e.message || e); }
      return sendJson(res, 200, {
        upstreamStatus: upstream.status,
        contentType: upstream.headers.get("content-type"),
        contentRange: cr,
        requestRange: range || null,
        upstreamRange,
        bytes,
        readError,
      }, "private, no-store");
    }

    if (req.method === "HEAD" || !upstream.body) return res.end();

    // Stream the chunk instead of reading it whole.
    //
    // The body is bounded above (3MB from the requested start), so no track
    // ever has to fit in memory. A buffered read failed here: an incomplete
    // 3MB read threw after the headers were sent, so the reply came back
    // truncated as a 500. Piping just ends the response at whatever the
    // upstream delivered.
    const bodyStream = Readable.fromWeb(upstream.body);
    // Hold the handler until the response settles, and swallow transport errors
    // on BOTH ends. An unhandled 'error' on `res` (a client that closes early,
    // which a browser does on every seek) crashed the function after the headers
    // were sent and surfaced as a bare 500.
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        try { bodyStream.destroy(); } catch { /* already ended */ }
        resolve();
      };
      bodyStream.on("error", done);
      res.on("error", done);
      res.on("finish", done);
      // Teardown hangs off the response, never the request: with an empty
      // request body its close event fires immediately and would cut the stream.
      res.on("close", done);
      try { bodyStream.pipe(res); } catch { done(); }
    });
    return;
  } catch (e) {
    const message = String((e && e.message) || e);
    if (!res.headersSent) {
      res.setHeader("X-Audio-Error", encodeURIComponent(message.slice(0, 300)));
      return sendJson(res, 502, { error: message, stage: "handler" });
    }
    try { res.end(); } catch { /* noop */ }
  }
}
