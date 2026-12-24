// SubhuMusic self-hosted resolver — run this on YOUR home network.
//
// Why: YouTube hard-blocks stream resolution from most data-center IPs
// (all Vercel regions, public instances) for many tracks, and browsers
// can't call YouTube's API directly (no CORS grant). This little server
// resolves from your residential IP instead: it mints a real PO token
// (BgUtils + BotGuard, same flow the web player's server diag uses) and
// requests the ANDROID_VR player response with it, returning the direct
// audio URL for the web app to play. No ads, no tracking — it only ever
// talks to youtube.com / googlevideo.com and the WAA token endpoints.
//
// API:
//   POST /resolve { "videoId": "XXXXXXXXXXX" } -> { url, mimeType, bitrate, expiresAt }
//   GET  /resolve?videoId=XXXXXXXXXXX          (handy for testing in a browser)
//   GET  /health                                -> { ok: true, build }

import http from "node:http";

const API_KEY = "AIzaSyAO_JVGg4tq4r2T5Co2t8G3oG1d1dQ"; // same public key as the Android app
const UA_ANDROID_VR = "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; en_US; Quest 3) gzip";
const UA_ANDROID = "com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip";
const UA_IOS = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";

function vrCtx() {
  return { client: { clientName: "ANDROID_VR", clientVersion: "1.65.10", deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32, platform: "MOBILE", hl: "en", gl: "IN" } };
}
function androidCtx() {
  return { client: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 30, osName: "Android", osVersion: "11", platform: "MOBILE", hl: "en", gl: "IN" } };
}
function iosCtx() {
  return { client: { clientName: "IOS", clientVersion: "20.10.4", deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82", platform: "MOBILE", hl: "en", gl: "IN" } };
}

async function innertubePlayer(ctx, ua, headerName, version, videoId, poToken) {
  const res = await fetch(`https://www.youtube.com/youtubei/v1/player?key=${API_KEY}&prettyPrint=false`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": ua, "X-YouTube-Client-Name": headerName, "X-YouTube-Client-Version": version },
    body: JSON.stringify({
      context: ctx, videoId,
      playbackContext: { contentPlaybackContext: { vis: 0, splay: false }, serviceIntegrityDimensions: { poToken } },
      racyCheckOk: true, contentCheckOk: true,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`player HTTP ${res.status}`);
  return res.json();
}

// ---------- PO-token minter (BgUtils; same flow as web/api/_lib.js) ----------
let minterPromise = null;
async function getMinter() {
  if (minterPromise) return minterPromise;
  minterPromise = (async () => {
    const [{ JSDOM }, { BotGuardClient }, { buildURL, parseLooseJSON, getHeaders, USER_AGENT }, { WebPoMinter }] = await Promise.all([
      import("jsdom"),
      import("bgutils-js/botguard"),
      import("bgutils-js/utils"),
      import("bgutils-js/webpo"),
    ]);
    const dom = new JSDOM("<!DOCTYPE html><html><head><title></title></head><body></body></html>", {
      url: "https://www.youtube.com", referrer: "https://www.youtube.com/", userAgent: USER_AGENT,
    });
    const pageHtml = await (await fetch("https://www.youtube.com", {
      headers: { accept: "*/*", "accept-language": "en-US,en;q=0.7", "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(15000),
    })).text();
    const ytConfig = pageHtml.match(/ytcfg\.set\(({.+?})\);/s)?.[1];
    if (!ytConfig) throw new Error("ytcfg not found in homepage");
    const ytCfgJson = JSON.parse(ytConfig);
    dom.window.yt = { config_: ytCfgJson };
    Object.assign(globalThis, {
      yt: dom.window.yt, window: dom.window, document: dom.window.document,
      location: dom.window.location, origin: dom.window.origin,
    });
    if (!("navigator" in globalThis)) Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator });
    const m = pageHtml.match(/window\.ytAtN\(\s*({[\s\S]*?})\s*\)/);
    if (!m) throw new Error("BotGuard challenge not found in homepage");
    const bgc = parseLooseJSON(m[1]).R?.bgChallenge;
    if (!bgc) throw new Error("no bgChallenge in attestation data");
    const interpreterUrl = bgc.interpreterUrl.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
    const js = await (await fetch(`https:${interpreterUrl}`, { signal: AbortSignal.timeout(15000) })).text();
    if (!js) throw new Error("empty BotGuard interpreter");
    new Function(js)();
    const client = await BotGuardClient.create({ program: bgc.program, globalName: bgc.globalName, globalObject: globalThis });
    const webPoSignalOutput = [];
    const botguardResponse = await client.snapshot({ webPoSignalOutput });
    const itRes = await fetch(buildURL("GenerateIT", true), {
      method: "POST", headers: getHeaders(),
      body: JSON.stringify(["O43z0dpjhgX20SCx4KAo", botguardResponse]),
      signal: AbortSignal.timeout(15000),
    });
    const [integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken] = await itRes.json();
    if (!integrityToken) throw new Error("GenerateIT returned no integrityToken");
    const minter = await WebPoMinter.create({ integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken }, webPoSignalOutput);
    const visitorData = ytCfgJson.VISITOR_DATA || pageHtml.match(/"VISITOR_DATA"\s*:\s*"([^"]+)"/)?.[1] || null;
    if (!visitorData) throw new Error("VISITOR_DATA not found in homepage");
    return { minter, visitorData };
  })();
  minterPromise.catch(() => { minterPromise = null; });
  return minterPromise;
}

// ---------- resolution ----------
const ITAG_PREF = ["251", "140", "250", "249", "139", "599", "141"];
const streamCache = new Map();

async function resolveVideo(videoId) {
  const hit = streamCache.get(videoId);
  if (hit && hit.expiresAt > Date.now() + 60000) return hit;
  const { minter, visitorData } = await getMinter();
  const poToken = await minter.mintAsWebsafeString(visitorData);
  const attempts = [
    () => { const c = vrCtx(); c.client.visitorData = visitorData; return innertubePlayer(c, UA_ANDROID_VR, "28", "1.65.10", videoId, poToken); },
    () => { const c = androidCtx(); c.client.visitorData = visitorData; return innertubePlayer(c, UA_ANDROID, "3", "20.10.38", videoId, poToken); },
    () => { const c = iosCtx(); c.client.visitorData = visitorData; return innertubePlayer(c, UA_IOS, "5", "20.10.4", videoId, poToken); },
  ];
  let lastErr = null;
  for (const run of attempts) {
    try {
      const data = await run();
      if (data.playabilityStatus?.status !== "OK") {
        lastErr = new Error(data.playabilityStatus?.reason || "not playable");
        continue;
      }
      const formats = [...(data.streamingData?.adaptiveFormats || []), ...(data.streamingData?.formats || [])]
        .filter((f) => f.url && f.mimeType?.startsWith("audio/"));
      if (!formats.length) { lastErr = new Error("no direct audio formats"); continue; }
      const byItag = new Map(formats.map((f) => [String(f.itag), f]));
      const f = ITAG_PREF.map((i) => byItag.get(i)).find(Boolean)
        || formats.slice().sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
      const out = {
        url: f.url, mimeType: f.mimeType, bitrate: f.bitrate || null,
        expiresAt: Date.now() + Math.min(Number(data.streamingData.expiresInSeconds || 21600), 6 * 3600) * 1000,
      };
      streamCache.set(videoId, out);
      return out;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("resolution failed on all clients");
}

// ---------- HTTP server ----------
const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  const send = (code, obj) => {
    res.statusCode = code;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(obj));
  };
  if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(); }
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname === "/health") return send(200, { ok: true, build: "subhu-resolver-1" });
    let videoId = url.searchParams.get("videoId");
    if (req.method === "POST" && url.pathname === "/resolve") {
      const chunks = [];
      for await (const ch of req) chunks.push(ch);
      try {
        videoId = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}").videoId;
      } catch {
        return send(400, { error: "invalid JSON body" });
      }
    } else if (!(req.method === "GET" && url.pathname === "/resolve")) {
      return send(404, { error: "not found (use POST /resolve {videoId}, GET /resolve?videoId=..., or GET /health)" });
    }
    if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return send(400, { error: "missing/invalid videoId" });
    return send(200, await resolveVideo(videoId));
  } catch (e) {
    return send(502, { error: String(e.message || e) });
  }
});

const PORT = process.env.PORT || 8080;
server.listen(PORT, "0.0.0.0", () => console.log(`SubhuMusic resolver listening on http://0.0.0.0:${PORT}`));
