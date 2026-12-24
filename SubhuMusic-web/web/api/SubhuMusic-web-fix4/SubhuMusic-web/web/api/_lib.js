import forge from "node-forge";

// SubhuMusic Web — server-side InnerTube helpers (Vercel functions).
// Mirrors the Android app's data layer (data/innertube): same public
// InnerTube key + WEB_REMIX / ANDROID / IOS clients that the APK uses.
// Everything here runs server-side so the browser never hits YouTube
// directly (no CORS issues, no ads ever injected — audio is proxied).

export const API_KEY = "AIzaSyAO_JVGg4tq4r2T5Co2t8G3oG1d1dQ"; // same key used in InnerTubeClient.kt
const UA_ANDROID = "com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip";
const UA_IOS = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
const UA_IOS_PRODUCER = "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";

export function webRemixCtx() {
  return { client: { clientName: "WEB_REMIX", clientVersion: "1.20260531.05.00", hl: "en", gl: "IN" } };
}
function androidCtx() {
  return { client: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 30, osName: "Android", osVersion: "11", platform: "MOBILE", hl: "en", gl: "IN" } };
}
function iosCtx() {
  return { client: { clientName: "IOS", clientVersion: "20.10.4", deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone OS", osVersion: "18.3.2.22D50", hl: "en", gl: "IN" } };
}
function iosProducerCtx() {
  return { client: { clientName: "IOS_PRODUCER", clientVersion: "0.147.945", deviceMake: "Apple", deviceModel: "iPhone16,2", userAgent: UA_IOS_PRODUCER, osName: "iPhone", osVersion: "18.3.2.22D82", hl: "en", gl: "IN" } };
}

export async function innertube(path, payload, { host = "music.youtube.com", headers = {} } = {}) {
  const res = await fetch(`https://${host}/youtubei/v1/${path}?key=${API_KEY}&prettyPrint=false`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`InnerTube ${path} HTTP ${res.status}`);
  return res.json();
}

export function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.end(JSON.stringify(data));
}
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
  const title = runsText(r.title).trim();
  if (!title) return null;
  const ep = findEndpoint(r.navigationEndpoint || r);
  if (!ep.videoId) return null;
  const byline = runsText(r.byline || r.shortBylineText).trim();
  const durLabel = r.lengthText?.simpleText || runsText(r.lengthText) || null;
  return { kind: "song", id: ep.videoId, videoId: ep.videoId, title, artist: cleanParts(byline)[0] || "Unknown artist", album: cleanParts(byline)[1], durationLabel: durLabel || undefined, duration: parseDuration(durLabel), thumbnail: bestThumb(r) };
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

async function tryPlayer(ctx, ua, clientName, videoId) {
  const data = await innertube("player", {
    context: ctx, videoId,
    playbackContext: { contentPlaybackContext: { vis: 0, splay: false } },
    racyCheckOk: true, contentCheckOk: true,
  }, { host: "www.youtube.com", headers: { "User-Agent": ua, "X-YouTube-Client-Name": ({ ANDROID: "3", IOS: "5", IOS_PRODUCER: "92" })[clientName] || "3", "X-YouTube-Client-Version": ctx.client.clientVersion } });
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

// ---------- JioSaavn fallback ----------
// YouTube bot-checks datacenter IPs (Vercel) for many videos. When every
// InnerTube client is refused, resolve the same song from JioSaavn's
// catalog instead: search (__call=search.getResults), score the match,
// DES-ECB-decrypt encrypted_media_url (key "38346591") to a CDN mp3.
// The audio proxy then streams it with a jiosaavn.com Referer.
const SAAVN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

function decryptSaavn(enc) {
  const decipher = forge.cipher.createDecipher("DES-ECB", forge.util.createBuffer("38346591"));
  decipher.start();
  const bytes = Buffer.from(String(enc).replace(/_/g, "/").replace(/-/g, "+"), "base64").toString("binary");
  decipher.update(forge.util.createBuffer(bytes, "raw"));
  decipher.finish();
  return decipher.output.getBytes();
}

function normTokens(s) {
  return String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9\u0900-\u097F]+/gi, " ").split(/\s+/).filter(Boolean);
}
function tokenScore(a, b) {
  const A = new Set(a), B = new Set(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const t of A) if (B.has(t)) hit++;
  return hit / Math.max(A.size, B.size);
}

export async function resolveSaavn(title, artist, durationSec) {
  const q = encodeURIComponent(`${title} ${artist || ""}`.trim());
  const url = `https://www.jiosaavn.com/api.php?__call=search.getResults&cc=in&_format=json&ctx=web6dot0&api_version=4&_marker=0&q=${q}&n=6&p=1`;
  const res = await fetch(url, { headers: { "User-Agent": SAAVN_UA, Referer: "https://www.jiosaavn.com/" } });
  if (!res.ok) throw new Error(`saavn search HTTP ${res.status}`);
  const data = await res.json();
  const results = Array.isArray(data.results) ? data.results : [];
  if (!results.length) throw new Error("saavn: no results");

  const wantTitle = normTokens(title);
  const wantArtist = normTokens(artist);
  const badWords = ["karaoke", "instrumental", "backing", "cover", "sped", "slowed"];
  const queryHasBad = badWords.some((w) => wantTitle.includes(w) || wantArtist.includes(w));

  let best = null, bestScore = -1;
  for (const s of results) {
    const sTitle = normTokens(s.title);
    const artists = [
      ...(s.more_info?.artistMap?.primary_artists || []).map((a) => a.name),
      s.more_info?.music, s.subtitle,
    ].filter(Boolean).join(" ");
    let score = tokenScore(wantTitle, sTitle) * 70 + tokenScore(wantArtist, normTokens(artists)) * 30;
    const sDur = Number(s.more_info?.duration);
    if (durationSec && sDur) {
      const diff = Math.abs(sDur - durationSec);
      if (diff <= 2) score += 25; else if (diff <= 6) score += 12; else if (diff > 20) score -= 30;
    }
    const hay = normTokens(`${s.title} ${artists}`);
    if (!queryHasBad && badWords.some((w) => hay.includes(w))) score -= 45;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  if (!best || bestScore < 45) throw new Error("saavn: no confident match");

  const enc = best.more_info?.encrypted_media_url || best.encrypted_media_url;
  if (!enc) throw new Error("saavn: no media url");
  let media = decryptSaavn(enc).replace("http://", "https://").trim();
  const is320 = String(best.more_info?.["320kbps"]) === "true";
  if (is320) media = media.replace(/_\d+\.mp4$/, "_320.mp4");
  return {
    url: media, mimeType: "audio/mp4", bitrate: is320 ? 320000 : 96000,
    expiresAt: Date.now() + 6 * 3600 * 1000, ua: SAAVN_UA, referer: "https://www.jiosaavn.com/", source: "saavn",
  };
}

async function fetchVideoMeta(videoId) {
  try {
    const data = await innertube("player", {
      context: androidCtx(), videoId,
      playbackContext: { contentPlaybackContext: { vis: 0, splay: false } },
      racyCheckOk: true, contentCheckOk: true,
    }, { host: "www.youtube.com", headers: { "User-Agent": UA_ANDROID, "X-YouTube-Client-Name": "3", "X-YouTube-Client-Version": "20.10.38" } });
    const v = data.videoDetails || {};
    return { title: v.title, artist: v.author, durationSec: Number(v.lengthSeconds) || undefined };
  } catch { return null; }
}

export async function resolveStream(videoId, quality = "auto", hint = null) {
  const key = videoId + ":" + quality;
  const hit = streamCache.get(key);
  if (hit && hit.expiresAt > Date.now() + 60000) return hit;
  let lastErr;
  // Order matters: the older ANDROID/IOS clients return direct URLs from
  // trusted IPs; IOS_PRODUCER also returns direct URLs and is far less
  // likely to hit YouTube's datacenter "not a bot" check (Vercel egress),
  // so it rescues playback there. Newer clients are SABR-only (no URLs).
  const attempts = [
    () => tryPlayer(androidCtx(), UA_ANDROID, "ANDROID", videoId),
    () => tryPlayer(iosCtx(), UA_IOS, "IOS", videoId),
    () => tryPlayer(iosProducerCtx(), UA_IOS_PRODUCER, "IOS_PRODUCER", videoId),
  ];
  for (const attempt of attempts) {
    try {
      const { formats, expiresIn, ua } = await attempt();
      const f = pickAudio(formats, quality) || pickAudio(formats, "auto");
      const out = { url: f.url, mimeType: f.mimeType, bitrate: f.bitrate || null, expiresAt: Date.now() + expiresIn * 1000, ua: ua || UA_ANDROID };
      streamCache.set(key, out);
      return out;
    } catch (e) { lastErr = e; }
  }
  // Last resort when YouTube refuses every client (datacenter bot check):
  // same song from JioSaavn's catalog.
  try {
    const meta = hint?.title ? hint : await fetchVideoMeta(videoId);
    if (meta?.title) {
      const out = await resolveSaavn(meta.title, meta.artist, meta.durationSec);
      streamCache.set(key, out);
      return out;
    }
  } catch (e) { lastErr = e; }
  throw lastErr || new Error("stream unavailable");
}
