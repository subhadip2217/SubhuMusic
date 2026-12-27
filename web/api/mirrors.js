import { sendJson } from "./_lib.js";

// Live public-mirror instance discovery for the web player's client-side
// fallback: the BROWSER races these instances for audio streams (their
// proxied URLs play from any network). Vercel can reach the instance
// registries (they are plain JSON APIs, not YouTube), while individual
// instances often block datacenter IPs — so discovery happens here, the
// stream race happens on the user's device. Results cached for 10 minutes.
const LIST_SOURCES = [
  { kind: "piped", url: "https://piped-instances.kavin.rocks/" },
  { kind: "invidious", url: "https://api.invidious.io/instances.json?sort_by=health" },
];
const FALLBACK = {
  piped: ["https://pipedapi.kavin.rocks", "https://api.piped.private.coffee", "https://pipedapi.adminforge.de"],
  invidious: ["https://inv.nadeko.net", "https://invidious.privacyredirect.com", "https://invidious.tiekoetter.com"],
};
let cache = null;

export default async function handler(req, res) {
  if (cache && Date.now() - cache.at < 10 * 60 * 1000) {
    return sendJson(res, 200, cache.data);
  }
  const out = { piped: [], invidious: [] };
  await Promise.all(LIST_SOURCES.map(async ({ kind, url }) => {
    try {
      const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6000) });
      const d = await r.json().catch(() => null);
      if (!Array.isArray(d)) return;
      for (const item of d) {
        if (kind === "piped") {
          const api = typeof item?.api_url === "string" ? item.api_url : "";
          if (api.startsWith("https://") && out.piped.length < 12) out.piped.push(api.replace(/\/$/, ""));
        } else {
          const info = Array.isArray(item) ? item[1] : item;
          const uri = typeof info?.uri === "string" ? info.uri : "";
          const t = typeof info?.type === "string" ? info.type : "";
          if (uri.startsWith("https://") && (t === "https" || t === "") && out.invidious.length < 12) out.invidious.push(uri.replace(/\/$/, ""));
        }
      }
    } catch { /* registry unreachable — static fallback still applies */ }
  }));
  out.piped = [...new Set([...out.piped, ...FALLBACK.piped])].slice(0, 12);
  out.invidious = [...new Set([...out.invidious, ...FALLBACK.invidious])].slice(0, 12);
  cache = { at: Date.now(), data: out };
  return sendJson(res, 200, out);
}
