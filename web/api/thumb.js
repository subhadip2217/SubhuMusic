import { Readable } from "node:stream";
import { sendJson, q } from "./_lib.js";

// Same-origin artwork proxy: some networks, DNS filters and adblock
// extensions block Google's image hosts (yt3.googleusercontent.com,
// i.ytimg.com, ...). The web player retries broken artwork through this
// endpoint, so covers load from the same origin as the app itself.
// Allowlist-only: no open proxy.
const ALLOWED = /(^|\.)(yt3\.googleusercontent\.com|lh[3-6]\.googleusercontent\.com|googleusercontent\.com|ggpht\.com|(i\d?|img)\.ytimg\.com|youtube\.com)$/i;

export default async function handler(req, res) {
  try {
    const raw = q(req).get("t") || q(req).get("u") || "";
    let decoded = raw;
    // Opaque mode: base64url-encoded target (query-string blocklists match
    // plain hostnames; encoded ones pass the browser).
    if (q(req).get("t") && /^[A-Za-z0-9_-]+$/.test(raw)) {
      try { decoded = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"); } catch { decoded = raw; }
    }
    const info = q(req).get("info") === "1";
    let target;
    try { target = new URL(decoded); } catch { return sendJson(res, 400, { error: "bad url" }); }
    if (target.protocol !== "https:" || !ALLOWED.test(target.hostname)) {
      return sendJson(res, 400, { error: "host not allowed" });
    }

    const upstream = await fetch(target.href, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        "Accept": "image/*,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(10000),
      redirect: "follow",
    });

    if (info) {
      return sendJson(res, 200, {
        ok: upstream.ok,
        status: upstream.status,
        contentType: upstream.headers.get("content-type"),
        length: upstream.headers.get("content-length"),
        host: target.hostname,
      });
    }
    if (!upstream.ok || !upstream.body) {
      return sendJson(res, 502, { error: `upstream HTTP ${upstream.status}` });
    }

    res.statusCode = upstream.status;
    res.setHeader("Content-Type", upstream.headers.get("content-type") || "image/jpeg");
    res.setHeader("Cache-Control", "public, max-age=86400, immutable");
    res.setHeader("Access-Control-Allow-Origin", "*");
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
