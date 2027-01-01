// SubhuMusic Web — server-side InnerTube helpers (Vercel functions).
// Mirrors the Android app's data layer (data/innertube): same public
// InnerTube key + WEB_REMIX / ANDROID / IOS clients that the APK uses.
// Everything here runs server-side so the browser never hits YouTube
// directly (no CORS issues, no ads ever injected — audio is proxied).

// Same public InnerTube key the Android app ships in InnerTubeClient.kt.
// Runs only inside serverless functions; override with env var if desired.
export const API_KEY = process.env.YOUTUBE_INNERTUBE_API_KEY || "AIzaSyAO_JVGg4tq4r2T5Co2t8G3oG1d1dQ";
const UA_WEB_REMIX = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"; // WEB_REMIX_UA in InnerTubeClient.kt
const UA_ANDROID = "com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip";
const UA_IOS = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
const UA_IOS_PRODUCER = "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
const UA_ANDROID_VR = "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; en_US; Quest 3) gzip";

export function webRemixCtx() {
  return { client: { clientName: "WEB_REMIX", clientVersion: "1.20260531.05.00", hl: "en", gl: "IN" } };
}
function androidCtx() {
  return { client: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 30, osName: "Android", osVersion: "11", platform: "MOBILE", hl: "en", gl: "IN" } };
}
function iosCtx() {
  // Mirrors the Android app's IOS fallback (playerWithClient extraContext).
  return { client: { clientName: "IOS", clientVersion: "20.10.4", deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82", platform: "MOBILE", hl: "en", gl: "IN" } };
}
function androidVrCtx() {
  // ANDROID_VR returns plain direct URLs (no SABR/cipher) and is notably
  // resilient against datacenter-IP bot checks (Vercel egress).
  return { client: { clientName: "ANDROID_VR", clientVersion: "1.65.10", deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32, platform: "MOBILE", hl: "en", gl: "IN" } };
}
function iosProducerCtx() {
  return { client: { clientName: "IOS_PRODUCER", clientVersion: "0.147.945", deviceMake: "Apple", deviceModel: "iPhone16,2", userAgent: UA_IOS_PRODUCER, osName: "iPhone", osVersion: "18.3.2.22D82", hl: "en", gl: "IN" } };
}
const UA_DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
function webEmbeddedCtx(videoId) {
  // Embed player context: often exempt from the datacenter bot check that
  // walls ANDROID/IOS clients; formats may be ciphered (no direct URL).
  return { client: { clientName: "WEB_EMBEDDED_PLAYER", clientVersion: "1.20240716.12.00", clientScreen: "EMBED", platform: "DESKTOP", hl: "en", gl: "IN" }, thirdParty: { embedUrl: `https://www.youtube.com/embed/${videoId}` } };
}
function tvEmbeddedCtx() {
  return { client: { clientName: "TVHTML5_SIMPLY_EMBEDDED_PLAYER", clientVersion: "2.0", clientScreen: "EMBED", platform: "TV", hl: "en", gl: "IN" } };
}

export async function innertube(path, payload, { host = "music.youtube.com", headers = {}, timeoutMs = 20000 } = {}) {
  const res = await fetch(`https://${host}/youtubei/v1/${path}?key=${API_KEY}&prettyPrint=false`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": UA_WEB_REMIX, ...headers },
    body: JSON.stringify(payload),
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
  });
  if (!res.ok) throw new Error(`InnerTube ${path} HTTP ${res.status}`);
  return res.json();
}

export function sendJson(res, status, data, cacheControl) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  // Metadata endpoints are safe to cache at the CDN edge: the same videoId
  // always yields the same recommendation list / stream descriptor, and an
  // edge hit answers in ~30ms instead of paying a function cold start plus
  // an InnerTube round trip. This is what keeps the play path instant.
  if (cacheControl) res.setHeader("Cache-Control", cacheControl);
  res.end(JSON.stringify(data));
}

// Tiny per-instance LRU so repeat requests for the same videoId never re-run
// the InnerTube work even when the edge cache is cold.
export function makeLru(limit) {
  const map = new Map();
  return {
    get(key) {
      const hit = map.get(key);
      if (hit === undefined) return undefined;
      map.delete(key);
      map.set(key, hit);
      return hit;
    },
    set(key, value) {
      map.set(key, value);
      while (map.size > limit) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
    },
  };
}

// Cache timings used by the playback-critical endpoints.
export const EDGE_CACHE_NEXT = "public, max-age=0, s-maxage=900, stale-while-revalidate=86400";
export const EDGE_CACHE_STREAM = "public, max-age=0, s-maxage=240, stale-while-revalidate=600";
export function q(req) {
  return new URL(req.url, "http://localhost").searchParams;
}

// ---------- generic renderer walking ----------
function runsText(node) {
  if (!node || typeof node !== "object") return "";
  if (Array.isArray(node.runs)) return node.runs.map((r) => r.text || "").join("");
  if (typeof node.simpleText === "string") return node.simpleText;
  return "";
}
export function parseDuration(label) {
  if (!label) return null;
  const m = String(label).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return (Number(m[1] || 0) * 3600) + (Number(m[2]) * 60) + Number(m[3]);
}
function bestThumb(node) {
  let best = null, bestScore = -1;
  const walk = (n) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (Array.isArray(n.thumbnails)) {
      for (const t of n.thumbnails) {
        if (t && t.url) {
          const score = (t.width || 0) * (t.height || 0) || t.url.length;
          if (score > bestScore) { bestScore = score; best = t.url; }
        }
      }
    }
    Object.values(n).forEach(walk);
  };
  walk(node);
  return best;
}
function findEndpoint(obj) {
  let videoId = null, browseId = null, playlistId = null;
  const walk = (n) => {
    if (!n || typeof n !== "object" || (videoId && browseId)) return;
    if (n.watchEndpoint?.videoId && !videoId) videoId = n.watchEndpoint.videoId;
    if (n.browseEndpoint?.browseId && !browseId) browseId = n.browseEndpoint.browseId;
    if (n.watchPlaylistEndpoint?.playlistId && !playlistId) playlistId = n.watchPlaylistEndpoint.playlistId;
    Object.values(n).forEach(walk);
  };
  walk(obj);
  return { videoId, browseId, playlistId };
}
function findEndpointInRuns(runsNode) {
  let browseId = null;
  const walk = (n) => {
    if (!n || typeof n !== "object" || browseId) return;
    if (n.browseEndpoint?.browseId) browseId = n.browseEndpoint.browseId;
    Object.values(n).forEach(walk);
  };
  walk(runsNode);
  return browseId;
}
function collectionKind(browseId, subtitle) {
  const s = (subtitle || "").toLowerCase();
  if (/^(album|single|ep)\b/.test(s) || s.includes("• album •") || s.includes("• single •")) return "album";
  if (browseId?.startsWith("MPRE")) return "album";
  if (s.includes("artist") || s.includes("monthly audience")) return "artist";
  if (browseId?.startsWith("UC") || browseId?.startsWith("UCu")) return "artist";
  return "playlist";
}
const cleanParts = (t) => (t || "").split("•").map((x) => x.trim()).filter(Boolean);
const TYPE_LABELS = ["song", "video", "podcast", "episode", "live", "music video", "playlist", "album"];

function parseResponsive(r) {
  const flex = r.flexColumns || [];
  const col = (i) => flex[i]?.musicResponsiveListItemFlexColumnRenderer?.text;
  const title = runsText(col(0)).trim();
  if (!title) return null;
  // Item-level navigationEndpoint wins (album MPRE… / playlist VL… /
  // watch videoId); run-level endpoints are artist/album links.
  const epNav = findEndpoint(r.navigationEndpoint);
  const epTitle = findEndpoint(col(0));
  const ep = (epNav.videoId || epNav.browseId) ? epNav
    : (epTitle.videoId || epTitle.browseId) ? epTitle : findEndpoint(r);
  const thumb = bestThumb(r);
  const colTexts = flex.map((c) => runsText(c?.musicResponsiveListItemFlexColumnRenderer?.text).trim());
  let durationLabel = null;
  for (const t of colTexts) if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) durationLabel = t;
  const explicit = JSON.stringify(r.badges || "").includes("EXPLICIT");
  if (ep.videoId) {
    // Flex columns vary by surface:
    //  songs search:  [title, "Artist • Album • 3:26", "34M plays"]
    //  all search:    [title, "Song • 5:21", "357M plays"]        (no artist!)
    //  home mixes:    [title, "Artists • 1.1B plays", "Album"]
    const textual = [];
    let isVideo = false, playsLabel;
    // Album/playlist pages put durations in fixedColumns, not flexColumns.
    const fixedTexts = (r.fixedColumns || []).map((c) => runsText(c?.musicResponsiveListItemFixedColumnRenderer?.text).trim());
    for (const colText of [...colTexts.slice(1), ...fixedTexts]) {
      for (const part of cleanParts(colText)) {
        if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(part)) { durationLabel = part; continue; }
        if (/^[\d,.]+\s*(?:[KMB]\s*)?(plays|views)$/i.test(part) || /^\d+(?:\.\d+)?[KMB]\s*(plays|views)$/i.test(part)) { playsLabel = part; continue; }
        const low = part.toLowerCase();
        if (TYPE_LABELS.includes(low)) { if (low !== "song") isVideo = true; continue; }
        textual.push(part);
      }
    }
    let artist = textual[0] || "";
    let album = textual[1] || undefined;
    if (album && album.replace(/\s+/g, " ").toLowerCase() === title.replace(/\s+/g, " ").toLowerCase()) album = undefined;
    return {
      kind: "song", id: ep.videoId, videoId: ep.videoId, title,
      artist: artist || "Unknown artist",
      artistId: findEndpointInRuns(col(1)) || findEndpointInRuns(col(2)),
      album, albumId: findEndpointInRuns(col(2)) || findEndpointInRuns(col(3)),
      durationLabel: durationLabel || undefined, duration: parseDuration(durationLabel),
      thumbnail: thumb, explicit, isVideo: isVideo || undefined, playsLabel,
    };
  }
  if (ep.browseId) {
    const subtitle = colTexts.slice(1).filter(Boolean).join(" • ");
    return { kind: collectionKind(ep.browseId, subtitle), id: ep.browseId, browseId: ep.browseId, title, subtitle, thumbnail: thumb, playlistId: ep.playlistId || undefined };
  }
  return null;
}

function parseTwoRow(r) {
  const title = runsText(r.title).trim() || r.title?.simpleText || "";
  if (!title) return null;
  const subtitle = runsText(r.subtitle).trim();
  const ep = findEndpoint(r.navigationEndpoint || r);
  const thumb = bestThumb(r);
  if (ep.videoId) {
    const parts = cleanParts(subtitle);
    const dur = parts.find((p) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(p));
    return { kind: "song", id: ep.videoId, videoId: ep.videoId, title, artist: parts.filter((p) => p !== dur).join(" • ") || "Unknown artist", durationLabel: dur, duration: parseDuration(dur), thumbnail: thumb };
  }
  if (ep.browseId) return { kind: collectionKind(ep.browseId, subtitle), id: ep.browseId, browseId: ep.browseId, title, subtitle, thumbnail: thumb, playlistId: ep.playlistId || undefined };
  return null;
}

function parsePanelVideo(r) {
  // Playlist-panel items carry videoId directly. Do not depend exclusively on
  // navigationEndpoint.watchEndpoint: newer WEB_REMIX responses can omit it.
  const title = runsText(r.title).trim() || r.title?.simpleText?.trim() || "";
  if (!title) return null;
  const ep = findEndpoint(r.navigationEndpoint || r);
  const videoId = r.videoId || ep.videoId;
  if (!videoId) return null;
  const byline = runsText(r.shortBylineText || r.byline).trim();
  const durLabel = r.lengthText?.simpleText || runsText(r.lengthText) || null;
  return { kind: "song", id: videoId, videoId, title, artist: cleanParts(byline)[0] || "Unknown artist", album: cleanParts(byline)[1], durationLabel: durLabel || undefined, duration: parseDuration(durLabel), thumbnail: bestThumb(r) };
}

const PARSERS = [
  ["musicResponsiveListItemRenderer", parseResponsive],
  ["playlistPanelVideoRenderer", parsePanelVideo],
  ["musicTwoRowItemRenderer", parseTwoRow],
  ["musicMultiRowListItemRenderer", (r) => parseTwoRow({ title: r.title, subtitle: r.subtitle, navigationEndpoint: r.navigationEndpoint, thumbnailRenderer: r.thumbnailRenderer })],
];

export function collect(node) {
  const out = [], seen = new Set();
  const walk = (n) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    for (const [key, parser] of PARSERS) {
      if (n[key]) {
        try {
          const item = parser(n[key]);
          if (item && !seen.has(item.kind + ":" + item.id)) { seen.add(item.kind + ":" + item.id); out.push(item); }
        } catch { /* skip malformed */ }
        return;
      }
    }
    Object.values(n).forEach(walk);
  };
  walk(node);
  return out;
}

function shelfTitle(carousel) {
  let title = "";
  const walk = (n) => {
    if (!n || typeof n !== "object" || title) return;
    if (n.musicCarouselShelfBasicHeaderRenderer) {
      title = runsText(n.musicCarouselShelfBasicHeaderRenderer.title).trim();
      return;
    }
    Object.values(n).forEach(walk);
  };
  walk(carousel?.header);
  if (title) return title;
  const walk2 = (n) => {
    if (!n || typeof n !== "object" || title) return;
    if (Array.isArray(n.runs) && n.runs[0]?.text) title = n.runs[0].text;
    Object.values(n).forEach(walk2);
  };
  walk2(carousel?.header);
  return title || "Explore";
}

export function collectShelves(node) {
  const shelves = [];
  const walk = (n) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.musicCarouselShelfRenderer) {
      const car = n.musicCarouselShelfRenderer;
      const items = collect(car.contents || car);
      if (items.length) shelves.push({ title: shelfTitle(car), items });
      return;
    }
    if (n.musicShelfRenderer?.contents) {
      const items = collect(n.musicShelfRenderer.contents);
      const t = runsText(n.musicShelfRenderer.title).trim() || shelfTitle({ header: n.musicShelfRenderer.header || n.musicShelfRenderer.title });
      if (items.length) shelves.push({ title: t || "Songs", items });
      return;
    }
    Object.values(n).forEach(walk);
  };
  walk(node);
  return shelves;
}

export function pageHeader(node) {
  // Priority passes: the real page header must win over look-alike
  // two-row cards deeper in the payload (related releases etc.).
  for (const key of ["musicDetailHeaderRenderer", "musicResponsiveHeaderRenderer", "musicImmersiveHeaderRenderer", "musicTwoRowItemRenderer"]) {
    let header = null;
    const walk = (n) => {
      if (!n || typeof n !== "object" || header) return;
      if (n[key]) {
        const h = n[key];
        const title = runsText(h.title).trim();
        if (title) {
          header = {
            title,
            subtitle: runsText(h.subtitle).trim(),
            artist: runsText(h.straplineTextOne).trim() || undefined,
            thumbnail: bestThumb(h),
            description: runsText(h.description).trim() || undefined,
          };
          return;
        }
      }
      Object.values(n).forEach(walk);
    };
    walk(node);
    if (header) return header;
  }
  return null;
}

// ---------- stream resolution (same clients as Android app) ----------
const streamCache = new Map();
// Share an in-flight resolve between the real player and speculative preloads.
// This prevents a hover/next-track warm-up from racing a second full set of
// InnerTube requests when the user clicks before the warm-up has completed.
const streamResolveInflight = new Map();

async function tryPlayer(ctx, ua, clientName, videoId) {
  const data = await innertube("player", {
    context: ctx, videoId,
    playbackContext: { contentPlaybackContext: { vis: 0, splay: false } },
    racyCheckOk: true, contentCheckOk: true,
  }, { host: "www.youtube.com", timeoutMs: 12000, headers: { "User-Agent": ua, "X-YouTube-Client-Name": ({ ANDROID: "3", IOS: "5", ANDROID_VR: "28", IOS_PRODUCER: "92", WEB_EMBEDDED_PLAYER: "56", TVHTML5_SIMPLY_EMBEDDED_PLAYER: "74" })[clientName] || "3", "X-YouTube-Client-Version": ctx.client.clientVersion } });
  if (data.playabilityStatus?.status !== "OK") throw new Error(data.playabilityStatus?.reason || "not playable");
  const formats = [...(data.streamingData?.adaptiveFormats || []), ...(data.streamingData?.formats || [])]
    .filter((f) => f.url && f.mimeType?.startsWith("audio/"));
  if (!formats.length) throw new Error("no audio formats");
  return { formats, expiresIn: Number(data.streamingData.expiresInSeconds || 21600), ua };
}

export function pickAudio(formats, quality) {
  const pref = {
    high: ["251", "140", "250", "249", "139", "599", "141"],
    auto: ["251", "140", "250", "249", "139"],
    low: ["249", "139", "599", "250", "251", "140"],
  }[quality] || ["251", "140", "250", "249"];
  const byItag = new Map(formats.map((f) => [String(f.itag), f]));
  for (const it of pref) if (byItag.has(it)) return byItag.get(it);
  return formats.slice().sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
}

// Diagnostic: per-client player results (status/reason/format counts, no
// stream URLs) — used by /api/stream-url?diag=1 to see why resolution
// succeeds or fails from a given egress IP (e.g. Vercel datacenter).
// ---------- PO-token minting (BgUtils, lazily imported) ----------
// Mints WebPO tokens the same way YouTube's web player does: fetch the
// BotGuard challenge from the homepage, run the interpreter VM, snapshot
// with a webPoSignalOutput collector, exchange for an integrity token,
// then mint content/session-bound PO tokens. Cached per warm instance
// (integrity tokens live ~hours); minting itself is per-binding cheap.
let _poMinterPromise = null;
async function getWebPoMinter() {
  if (_poMinterPromise) return _poMinterPromise;
  _poMinterPromise = (async () => {
    const [{ JSDOM }, { BotGuardClient }, { buildURL, parseLooseJSON, getHeaders, USER_AGENT }, { WebPoMinter }] = await Promise.all([
      import("jsdom"),
      import("bgutils-js/botguard"),
      import("bgutils-js/utils"),
      import("bgutils-js/webpo"),
    ]);
    const dom = new JSDOM("<!DOCTYPE html><html><head><title></title></head><body></body></html>", {
      url: "https://www.youtube.com", referrer: "https://www.youtube.com/", userAgent: USER_AGENT,
    });
    const pageRes = await fetch("https://www.youtube.com", {
      headers: { accept: "*/*", "accept-language": "en-US,en;q=0.7", "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(12000),
    });
    const pageHtml = await pageRes.text();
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
    const challenge = parseLooseJSON(m[1]).R;
    const bgc = challenge?.bgChallenge;
    if (!bgc) throw new Error("no bgChallenge in attestation data");
    const interpreterUrl = bgc.interpreterUrl.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
    const js = await (await fetch(`https:${interpreterUrl}`, { signal: AbortSignal.timeout(12000) })).text();
    if (!js) throw new Error("empty BotGuard interpreter");
    new Function(js)();
    const client = await BotGuardClient.create({ program: bgc.program, globalName: bgc.globalName, globalObject: globalThis });
    const webPoSignalOutput = [];
    const botguardResponse = await client.snapshot({ webPoSignalOutput });
    const itRes = await fetch(buildURL("GenerateIT", true), {
      method: "POST", headers: getHeaders(),
      body: JSON.stringify(["O43z0dpjhgX20SCx4KAo", botguardResponse]),
      signal: AbortSignal.timeout(12000),
    });
    const [integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken] = await itRes.json();
    if (!integrityToken) throw new Error("GenerateIT returned no integrityToken");
    const minter = await WebPoMinter.create({ integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken }, webPoSignalOutput);
    const visitorData = ytCfgJson.VISITOR_DATA || pageHtml.match(/"VISITOR_DATA"\s*:\s*"([^"]+)"/)?.[1] || null;
    if (!visitorData) throw new Error("VISITOR_DATA not found in homepage");
    return { minter, visitorData };
  })();
  _poMinterPromise.catch(() => { _poMinterPromise = null; });
  return _poMinterPromise;
}

export async function diagStream(videoId) {
  const clients = [
    ["ANDROID", androidCtx(), UA_ANDROID],
    ["ANDROID_VR", androidVrCtx(), UA_ANDROID_VR],
    ["IOS", iosCtx(), UA_IOS],
    ["IOS_PRODUCER", iosProducerCtx(), UA_IOS_PRODUCER],
    ["WEB_EMBEDDED_PLAYER", webEmbeddedCtx(videoId), UA_DESKTOP],
    ["TVHTML5_SIMPLY_EMBEDDED_PLAYER", tvEmbeddedCtx(), UA_DESKTOP],
  ];
  const run = async ([name, ctx, ua]) => {
    try {
      const data = await innertube("player", {
        context: ctx, videoId,
        playbackContext: { contentPlaybackContext: { vis: 0, splay: false } },
        racyCheckOk: true, contentCheckOk: true,
      }, { host: "www.youtube.com", timeoutMs: 12000, headers: { "User-Agent": ua, "X-YouTube-Client-Name": ({ ANDROID: "3", IOS: "5", ANDROID_VR: "28", IOS_PRODUCER: "92", WEB_EMBEDDED_PLAYER: "56", TVHTML5_SIMPLY_EMBEDDED_PLAYER: "74" })[name] || "3", "X-YouTube-Client-Version": ctx.client.clientVersion } });
      const formats = [...(data.streamingData?.adaptiveFormats || []), ...(data.streamingData?.formats || [])];
      return {
        client: name,
        playability: data.playabilityStatus?.status || null,
        reason: data.playabilityStatus?.reason || null,
        formats: formats.length,
        audioWithUrl: formats.filter((f) => f.url && f.mimeType?.startsWith("audio/")).length,
        audioCiphered: formats.filter((f) => f.signatureCipher && f.mimeType?.startsWith("audio/")).length,
      };
    } catch (e) {
      return { client: name, error: String(e.message || e) };
    }
  };
  const pipedRun = async (inst) => {
    const name = `PIPED:${new URL(inst).host}`;
    try {
      const res = await fetch(`${inst}/api/v1/streams/${videoId}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
      const data = await res.json().catch(() => null);
      const streams = data?.audioStreams || [];
      return { client: name, playability: `HTTP ${res.status}`, reason: data?.error ? String(data.error).slice(0, 120) : null, formats: streams.length, audioWithUrl: streams.filter((x) => x.url).length, keys: data && typeof data === "object" ? Object.keys(data).slice(0, 10).join(",") : null };
    } catch (e) {
      return { client: name, error: String(e.message || e) };
    }
  };
  const invidiousRun = async (inst) => {
    const name = `INVIDIOUS:${new URL(inst).host}`;
    try {
      const res = await fetch(`${inst}/api/v1/videos/${videoId}?fields=adaptiveFormats`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
      const data = await res.json().catch(() => null);
      const fmts = data?.adaptiveFormats || [];
      const audio = fmts.filter((x) => (x.type || "").startsWith("audio"));
      return { client: name, playability: `HTTP ${res.status}`, reason: data?.errorMessages?.[0] ? String(data.errorMessages[0]).slice(0, 120) : null, formats: fmts.length, audioWithUrl: audio.filter((x) => x.url).length };
    } catch (e) {
      return { client: name, error: String(e.message || e) };
    }
  };
  const cobaltRun = async (inst) => {
    const name = `COBALT:${new URL(inst).host}`;
    try {
      const res = await fetch(`${inst}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ url: `https://www.youtube.com/watch?v=${videoId}`, downloadMode: "audio", audioFormat: "opus", localProcessing: "disabled" }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => null);
      return {
        client: name,
        playability: `HTTP ${res.status}`,
        reason: data?.error?.code ? `error=${data.error.code}` : (data?.status ? `status=${data.status}` : null),
        formats: data?.url ? 1 : 0,
        audioWithUrl: data?.url ? 1 : 0,
      };
    } catch (e) {
      return { client: name, error: String(e.message || e) };
    }
  };
  const potRun = async (label, makeCtx, ua, headerName, version, bindingMode, host = "www.youtube.com", placement = "playback") => {
    try {
      const { minter, visitorData } = await getWebPoMinter();
      const binding = bindingMode === "session" ? visitorData : videoId;
      const poToken = await minter.mintAsWebsafeString(binding);
      const ctx = makeCtx();
      ctx.client.visitorData = visitorData;
      const payload = {
        context: ctx, videoId,
        playbackContext: { contentPlaybackContext: { vis: 0, splay: false } },
        racyCheckOk: true, contentCheckOk: true,
      };
      if (placement === "playback") payload.playbackContext.serviceIntegrityDimensions = { poToken };
      else payload.serviceIntegrityDimensions = { poToken };
      const data = await innertube("player", payload, {
        host, timeoutMs: 15000,
        headers: { "User-Agent": ua, "X-YouTube-Client-Name": headerName, "X-YouTube-Client-Version": version },
      });
      const formats = [...(data.streamingData?.adaptiveFormats || []), ...(data.streamingData?.formats || [])];
      return {
        client: label,
        playability: data.playabilityStatus?.status || null,
        reason: data.playabilityStatus?.reason || null,
        formats: formats.length,
        audioWithUrl: formats.filter((f) => f.url && f.mimeType?.startsWith("audio/")).length,
        audioCiphered: formats.filter((f) => f.signatureCipher && f.mimeType?.startsWith("audio/")).length,
      };
    } catch (e) {
      return { client: label, error: String(e.message || e).slice(0, 200) };
    }
  };
  const mintMetaRun = async () => {
    try {
      const { minter, visitorData } = await getWebPoMinter();
      const a = await minter.mintAsWebsafeString(visitorData);
      const b = await minter.mintAsWebsafeString(videoId);
      return { client: "POT-MINT(meta)", playability: `minted ok (session=${a.length} chars, content=${b.length} chars, visitorData=${visitorData.length} chars)`, reason: null, formats: 0, audioWithUrl: 0 };
    } catch (e) {
      return { client: "POT-MINT(meta)", error: String(e.message || e).slice(0, 200) };
    }
  };
  const plainRun = async (label, ctx, ua, headerName, version, host) => {
    try {
      const data = await innertube("player", {
        context: ctx, videoId,
        playbackContext: { contentPlaybackContext: { vis: 0, splay: false } },
        racyCheckOk: true, contentCheckOk: true,
      }, {
        host, timeoutMs: 15000,
        headers: { "User-Agent": ua, "X-YouTube-Client-Name": headerName, "X-YouTube-Client-Version": version },
      });
      const formats = [...(data.streamingData?.adaptiveFormats || []), ...(data.streamingData?.formats || [])];
      return {
        client: label,
        playability: data.playabilityStatus?.status || null,
        reason: data.playabilityStatus?.reason || null,
        formats: formats.length,
        audioWithUrl: formats.filter((f) => f.url && f.mimeType?.startsWith("audio/")).length,
        audioCiphered: formats.filter((f) => f.signatureCipher && f.mimeType?.startsWith("audio/")).length,
      };
    } catch (e) {
      return { client: label, error: String(e.message || e).slice(0, 200) };
    }
  };
  const vdPlainRun = async (label, makeCtx, ua, headerName, version, host) => {
    try {
      const { visitorData } = await getWebPoMinter();
      const ctx = makeCtx();
      ctx.client.visitorData = visitorData;
      const data = await innertube("player", {
        context: ctx, videoId,
        playbackContext: { contentPlaybackContext: { vis: 0, splay: false } },
        racyCheckOk: true, contentCheckOk: true,
      }, {
        host, timeoutMs: 15000,
        headers: { "User-Agent": ua, "X-YouTube-Client-Name": headerName, "X-YouTube-Client-Version": version },
      });
      const formats = [...(data.streamingData?.adaptiveFormats || []), ...(data.streamingData?.formats || [])];
      return {
        client: label,
        playability: data.playabilityStatus?.status || null,
        reason: data.playabilityStatus?.reason || null,
        formats: formats.length,
        audioWithUrl: formats.filter((f) => f.url && f.mimeType?.startsWith("audio/")).length,
        audioCiphered: formats.filter((f) => f.signatureCipher && f.mimeType?.startsWith("audio/")).length,
      };
    } catch (e) {
      return { client: label, error: String(e.message || e).slice(0, 200) };
    }
  };
  const ytjsRun = async (label, clientName) => {
    try {
      const { Innertube, UniversalCache, Platform } = await import("youtubei.js");
      Platform.shim.eval = async (data) => new Function(data.output)();
      // Non-persistent cache: writes under os.tmpdir() (/tmp) — node_modules is read-only on Vercel.
      const yt = await Innertube.create({ client: clientName, cache: new UniversalCache(false) });
      const info = await yt.getBasicInfo(videoId);
      const formats = info.streaming_data?.adaptive_formats || [];
      const audio = formats.filter((f) => f.mime_type?.startsWith("audio/"));
      return {
        client: label,
        playability: info.playability_status?.status || null,
        reason: info.playability_status?.reason || null,
        formats: formats.length,
        audioWithUrl: audio.filter((f) => f.url).length,
        audioCiphered: audio.filter((f) => !f.url).length,
      };
    } catch (e) {
      return { client: label, error: String(e.message || e).slice(0, 200) };
    }
  };
  // End-to-end playback-chain proof: resolve exactly like /api/audio
  // does (resolveStream), then fetch the first bytes with a Range
  // request from this egress. HTTP 206 + bytes>0 proves the hosted
  // play path works server-side for this videoId.
  const audioBytesRun = async (label) => {
    try {
      const stream = await resolveStream(videoId, "auto");
      const r = await fetch(stream.url, {
        headers: { "User-Agent": stream.ua, Referer: "https://music.youtube.com/", Range: "bytes=0-2047" },
        redirect: "follow",
      });
      const buf = await r.arrayBuffer();
      return {
        client: label,
        playability: `HTTP ${r.status}`,
        reason: null,
        formats: 1,
        audioWithUrl: buf.byteLength > 0 ? 1 : 0,
        bytes: buf.byteLength,
        contentRange: r.headers.get("content-range"),
        contentType: r.headers.get("content-type"),
      };
    } catch (e) {
      return { client: label, error: String(e.message || e).slice(0, 200) };
    }
  };
  return Promise.all([
    ...clients.map(run),
    plainRun("WEB_REMIX(plain)", webRemixCtx(), UA_WEB_REMIX, "67", "1.20260531.05.00", "music.youtube.com"),
    plainRun("WEB(plain)", { client: { clientName: "WEB", clientVersion: "2.20240726.03.01", platform: "DESKTOP", hl: "en", gl: "IN" } }, UA_DESKTOP, "1", "2.20240726.03.01", "www.youtube.com"),
    plainRun("MWEB(plain)", { client: { clientName: "MWEB", clientVersion: "2.20240726.03.01", hl: "en", gl: "IN" } }, UA_WEB_REMIX, "2", "2.20240726.03.01", "www.youtube.com"),
    vdPlainRun("WEB_REMIX(plain+VD)", webRemixCtx, UA_WEB_REMIX, "67", "1.20260531.05.00", "music.youtube.com"),
    vdPlainRun("WEB(plain+VD)", () => ({ client: { clientName: "WEB", clientVersion: "2.20240726.03.01", platform: "DESKTOP", hl: "en", gl: "IN" } }), UA_DESKTOP, "1", "2.20240726.03.01", "www.youtube.com"),
    ytjsRun("YTJS-WEB", "WEB"),
    ytjsRun("YTJS-YTMUSIC", "YTMUSIC"),
    potRun("ANDROID_VR+POT(session)", androidVrCtx, UA_ANDROID_VR, "28", "1.65.10", "session"),
    potRun("ANDROID_VR+POT(content)", androidVrCtx, UA_ANDROID_VR, "28", "1.65.10", "content"),
    potRun("ANDROID+POT(session)", androidCtx, UA_ANDROID, "3", "20.10.38", "session"),
    potRun("IOS+POT(session)", iosCtx, UA_IOS, "5", "20.10.4", "session"),
    potRun("WEB_REMIX+POT(content)", webRemixCtx, UA_WEB_REMIX, "67", "1.20260531.05.00", "content", "music.youtube.com"),
    potRun("WEB+POT(content)", () => ({ client: { clientName: "WEB", clientVersion: "2.20240726.03.01", platform: "DESKTOP", hl: "en", gl: "IN" } }), UA_DESKTOP, "1", "2.20240726.03.01", "content"),
    potRun("ANDROID_VR+POT(session@toplevel)", androidVrCtx, UA_ANDROID_VR, "28", "1.65.10", "session", "www.youtube.com", "toplevel"),
    potRun("ANDROID+POT(session@toplevel)", androidCtx, UA_ANDROID, "3", "20.10.38", "session", "www.youtube.com", "toplevel"),
    mintMetaRun(),
    audioBytesRun("AUDIO-PROXY(bytes)"),
    ...["https://piped.video", "https://piped.adminforge.de", "https://piped.privacy.com.de", "https://pipedapi.kavin.rocks", "https://api.piped.private.coffee", "https://pipedapi.adminforge.de"].map(pipedRun),
    ...["https://inv.nadeko.net", "https://invidious.privacyredirect.com", "https://invidious.nerdvpn.de", "https://yt.artemislena.eu", "https://yt.chocolatemoo53.com", "https://invidious.tiekoetter.com"].map(invidiousRun),
    ...["https://rue-cobalt.xenon.zone", "https://cobaltapi.cjs.nz", "https://bergung-api.hoffnungfuerdiezukunft.net", "https://download.cloudwaddie.com", "https://api.cobalt.hackclub.com", "https://cobalt-api.wbreiler.com"].map(cobaltRun),
  ]);
}

export async function resolveStream(videoId, quality = "auto", opts = {}) {
  const key = videoId + ":" + quality;
  // `fresh` skips the instance cache. googlevideo URLs are bound to the IP that
  // resolved them and expire quickly, so a cached URL is the first thing to
  // blame when the byte fetch below comes back 403.
  const hit = opts.fresh ? null : streamCache.get(key);
  if (hit && hit.expiresAt > Date.now() + 60000) return hit;

  // A speculative Range: bytes=0-0 request and the actual <audio> request
  // can arrive together. Join the same promise so a click never launches a
  // second six-client resolver race while the preload is already resolving.
  const pending = streamResolveInflight.get(key);
  if (pending) return pending;

  const request = (async () => {
    // The older ANDROID/IOS/IOS_PRODUCER clients return direct URLs from
    // trusted IPs; IOS_PRODUCER and ANDROID_VR are far less likely to hit
    // YouTube's datacenter "not a bot" check (Vercel egress). Newer clients
    // are SABR-only (no URLs). Attempts run concurrently so a blocked or
    // slow client never stalls playback behind sequential timeouts.
    const attempts = [
      () => tryPlayer(androidCtx(), UA_ANDROID, "ANDROID", videoId),
      () => tryPlayer(androidVrCtx(), UA_ANDROID_VR, "ANDROID_VR", videoId),
      () => tryPlayer(iosCtx(), UA_IOS, "IOS", videoId),
      () => tryPlayer(iosProducerCtx(), UA_IOS_PRODUCER, "IOS_PRODUCER", videoId),
      () => tryPlayer(webEmbeddedCtx(videoId), UA_DESKTOP, "WEB_EMBEDDED_PLAYER", videoId),
      () => tryPlayer(tvEmbeddedCtx(), UA_DESKTOP, "TVHTML5_SIMPLY_EMBEDDED_PLAYER", videoId),
    ];
    let lastErr;
    try {
      const { formats, expiresIn, ua } = await Promise.any(attempts.map((run) =>
        run().catch((e) => { lastErr = e; throw e; })
      ));
      const f = pickAudio(formats, quality) || pickAudio(formats, "auto");
      const out = { url: f.url, mimeType: f.mimeType, bitrate: f.bitrate || null, expiresAt: Date.now() + expiresIn * 1000, ua: ua || UA_ANDROID };
      streamCache.set(key, out);
      return out;
    } catch {
      throw lastErr || new Error("stream unavailable on all clients");
    }
  })();

  streamResolveInflight.set(key, request);
  try {
    return await request;
  } finally {
    if (streamResolveInflight.get(key) === request) streamResolveInflight.delete(key);
  }
}