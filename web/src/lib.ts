// SubhuMusic Web — shared types, API client, lyrics, local files, storage.
export type Source = "online" | "local";

export interface Track {
  id: string; // videoId for online, local:<idb id or file hash> for local
  videoId?: string;
  title: string;
  artist: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  duration?: number; // seconds
  durationLabel?: string;
  thumbnail?: string;
  source: Source;
  localId?: string;
  localUrl?: string; // object URL (session only)
  explicit?: boolean;
  isVideo?: boolean;
  isAutoplayRecommendation?: boolean;
}

export interface Collection {
  kind: "album" | "playlist" | "artist" | "podcast";
  id: string;
  browseId: string;
  title: string;
  subtitle?: string;
  thumbnail?: string;
}

export type AnyItem = (Track & { kind?: string }) | (Collection & { kind: string });

export interface Shelf { title: string; items: AnyItem[] }
export interface Playlist { id: string; name: string; tracks: Track[]; createdAt: number }
export interface HistoryEntry { track: Track; playedAt: number; plays: number }

export interface Settings {
  preset: string;
  autoPlay: boolean;
  themeMode: "System" | "Light" | "Dark";
  amoled: boolean;
  dynamicAlbum: boolean;
  density: "Compact" | "Comfortable" | "Large";
  visualizer: boolean;
  visualizerStyle: "Bars" | "Wave" | "Ring" | "Pulse" | "Glow";
  visualizerColor: "Accent" | "White" | "Cover" | "Spectrum";
  playerLayout: "Standard" | "Cover" | "Minimal" | "Vinyl" | "Cassette";
  playerBackground: "Artwork" | "Theme" | "Black" | "Gradient";
  artworkShape: "Rounded" | "Square" | "Circle" | "Squircle" | "Flower" | "Cookie" | "Arch" | "Slanted";
  miniPlayerStyle: "Card" | "Flat" | "Compact" | "Pill";
  miniPlayerControlShape: "Circle" | "Rounded" | "Pill" | "None";
  miniPlayerProgress: "Ring" | "Line" | "Fill" | "None";
  playerButtonStyle: "Pill" | "Rounded" | "Minimal";
  titleAlign: "Left" | "Centered";
  titleSize: "Small" | "Medium" | "Large";
  titleWeight: "Light" | "Regular" | "Bold";
  titleScroll: boolean;
  timeLabels: "Both" | "Elapsed" | "Time left" | "None";
  progressStyle: "Hairline" | "Bold" | "Thumb" | "Waveform";
  progressThickness: number;
  lyricsTextSize: "Small" | "Standard" | "Large";
  lyricsAlignment: "Original" | "Left" | "Center";
  lyricsFont: "Rounded" | "Sans" | "Serif" | "Mono";
  navLabels: "Always" | "Selected" | "Never";
  quality: "high" | "auto" | "low";
  displayName: string;
  sleepDefault: number; // minutes, 0 = off
  resolverUrl: string; // optional self-hosted resolver base URL (home network)
}

export const DEFAULT_SETTINGS: Settings = {
  preset: "Ocean",
  autoPlay: true,
  themeMode: "Dark",
  amoled: true,
  dynamicAlbum: false,
  density: "Comfortable",
  visualizer: true,
  visualizerStyle: "Bars",
  visualizerColor: "Accent",
  playerLayout: "Standard",
  playerBackground: "Theme",
  artworkShape: "Rounded",
  miniPlayerStyle: "Card",
  miniPlayerControlShape: "Circle",
  miniPlayerProgress: "Line",
  playerButtonStyle: "Rounded",
  titleAlign: "Left",
  titleSize: "Medium",
  titleWeight: "Bold",
  titleScroll: false,
  timeLabels: "Both",
  progressStyle: "Thumb",
  progressThickness: 1,
  lyricsTextSize: "Standard",
  lyricsAlignment: "Original",
  lyricsFont: "Rounded",
  navLabels: "Always",
  quality: "auto",
  displayName: "",
  sleepDefault: 0,
  resolverUrl: "",
};

// Exact accent presets from the Android app (ui/theme/Theme.kt)
export const PRESETS: Record<string, string> = {
  Ocean: "#6FA8FF",
  Violet: "#B69CFF",
  Emerald: "#62C9A2",
  Amber: "#FFC36F",
  Rose: "#FF8FA3",
  Monochrome: "#C9CDD4",
  Crimson: "#D94A65",
  Teal: "#36B9A8",
  Cyan: "#43B8D2",
  Indigo: "#6475E9",
  Lime: "#9FBF42",
  Graphite: "#8A939F",
};

export function fmtTime(sec?: number): string {
  if (sec == null || !isFinite(sec)) return "--:--";
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

export function timeAgo(ts: number): string {
  const d = Date.now() - ts;
  const min = Math.floor(d / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

// ---------- API client (serverless functions in web/api) ----------
async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as any).error || `Request failed (${r.status})`);
  return data as T;
}

export function apiHome() {
  return getJson<{ shelves: Shelf[]; items: AnyItem[] }>("/api/home");
}
export function apiSearch(q: string, filter = "all") {
  return getJson<{ items: AnyItem[]; top: AnyItem | null }>(`/api/search?q=${encodeURIComponent(q)}&filter=${filter}`);
}
export function apiBrowse(browseId: string) {
  return getJson<{ header: any; items: AnyItem[]; shelves: Shelf[] }>(`/api/browse?browseId=${encodeURIComponent(browseId)}`);
}
export function apiSuggestions(q: string) {
  return getJson<{ suggestions: string[]; items: AnyItem[] }>(`/api/suggestions?q=${encodeURIComponent(q)}`);
}
export function apiNext(videoId: string) {
  return getJson<{ items: AnyItem[] }>(`/api/next?videoId=${encodeURIComponent(videoId)}`);
}
export function apiStreamUrl(videoId: string, quality: string) {
  return getJson<{ url: string; mimeType?: string }>(`/api/stream-url?videoId=${encodeURIComponent(videoId)}&quality=${quality}`);
}

// Resolve-only call to the audio proxy itself. It warms that function's own
// resolve cache, so the <audio> request that follows is a few-millisecond
// cache hit rather than a cold InnerTube resolve.
export function apiAudioResolve(videoId: string, quality: string) {
  return getJson<{ url: string; mimeType?: string }>(`/api/audio?videoId=${encodeURIComponent(videoId)}&quality=${quality}&resolve=1`);
}

// Browser-side stream resolution.
//
// Serverless (Vercel/datacenter) egress is bot-checked by YouTube on every
// player client ("Sign in to confirm you're not a bot" — see the live
// /api/stream-url?diag=1 diagnostic), so the playable audio-only stream is
// normally resolved here, from the user's own connection. Several
// InnerTube clients are tried in parallel — ANDROID_VR and IOS_PRODUCER
// return direct (unciphered) URLs and are the most bot-check resistant;
// embedded-player clients are included as extra chances — followed by
// public Piped instances (which resolve the same googlevideo audio URLs
// server-side) as a last resort before the /api/audio proxy fallback.
// Requests are sent as text/plain CORS "simple requests" (no preflight);
// client identity lives in the InnerTube context body. Only the resulting
// googlevideo URL is used, in the page's own <audio> element — no
// third-party scripts, no ads.

export interface ResolveAttemptResult {
  client: string;
  ok: boolean;
  url?: string;
  error?: string;
  playability?: string | null;
  reason?: string | null;
  formats?: number;
  audioWithUrl?: number;
  ciphered?: number;
}

const RESOLVE_KEY = "AIzaSyAO_JVGg4tq4r2T5Co2t8G3oG1d1dQ"; // same public key as the Android app
const AUDIO_ITAG_PREF = ["251", "140", "250", "249", "139", "599", "141", "141"];

function pickAudioUrl(formats: any[]): string | null {
  const withUrl = formats.filter((f) => f?.url && f.mimeType?.startsWith("audio/"));
  if (!withUrl.length) return null;
  const byItag = new Map(withUrl.map((f) => [String(f.itag), f]));
  const hit = AUDIO_ITAG_PREF.map((i) => byItag.get(i)).find(Boolean)
    || withUrl.slice().sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
  return hit?.url || null;
}

async function fetchTimeout(url: string, init: RequestInit, ms = 10000): Promise<Response> {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctrl.signal }); }
  finally { window.clearTimeout(t); }
}

interface ResolveClient { name: string; ctx: Record<string, unknown>; extra?: Record<string, unknown> }

function resolveClients(): ResolveClient[] {
  const IN = { hl: "en", gl: "IN" };
  return [
    { name: "ANDROID_VR", ctx: { clientName: "ANDROID_VR", clientVersion: "1.65.10", deviceMake: "Oculus", deviceModel: "Quest 3", osName: "Android", osVersion: "12L", androidSdkVersion: 32, platform: "MOBILE", ...IN } },
    { name: "IOS_PRODUCER", ctx: { clientName: "IOS_PRODUCER", clientVersion: "0.147.945", deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82", platform: "MOBILE", ...IN } },
    { name: "ANDROID", ctx: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 30, osName: "Android", osVersion: "11", platform: "MOBILE", ...IN } },
    { name: "IOS", ctx: { clientName: "IOS", clientVersion: "20.10.4", deviceMake: "Apple", deviceModel: "iPhone16,2", osName: "iPhone", osVersion: "18.3.2.22D82", platform: "MOBILE", ...IN } },
    { name: "WEB_EMBEDDED_PLAYER", ctx: { clientName: "WEB_EMBEDDED_PLAYER", clientVersion: "1.20240716.12.00", clientScreen: "EMBED", platform: "DESKTOP", ...IN }, extra: { referer: "https://www.youtube.com/" } },
    { name: "TVHTML5_SIMPLY_EMBEDDED_PLAYER", ctx: { clientName: "TVHTML5_SIMPLY_EMBEDDED_PLAYER", clientVersion: "2.0", clientScreen: "EMBED", platform: "TV", ...IN }, extra: { referer: "https://www.youtube.com/" } },
  ];
}

export const RESOLVER_BUILD = "embed-referrer-v13";

// URL for the same-origin thumbnail proxy with an OPAQUE target: some
// client-side blocklists match URL patterns like *googleusercontent*
// even inside query strings, so the target is base64url-encoded — it
// must not contain the blocked hostname as plain text.
export function thumbProxyUrl(url: string): string {
  try {
    const b64 = btoa(unescape(encodeURIComponent(url))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `/api/thumb?t=${b64}`;
  } catch {
    return `/api/thumb?u=${encodeURIComponent(url)}`;
  }
}

// Public mirror instances (Piped / Invidious) tried straight from the
// user's browser — their stream URLs come from the instance's own network
// (or its proxy), so they don't hit the datacenter bot-wall that blocks
// resolution from Vercel egress. All hosts are CORS-open API endpoints.
const CLIENT_STREAM_HOSTS: [string, "piped" | "invidious"][] = [
  ["https://pipedapi.kavin.rocks", "piped"],
  ["https://api.piped.private.coffee", "piped"],
  ["https://pipedapi.adminforge.de", "piped"],
  ["https://inv.nadeko.net", "invidious"],
  ["https://invidious.privacyredirect.com", "invidious"],
  ["https://invidious.tiekoetter.com", "invidious"],
];

export async function clientResolveStream(videoId: string, onProbe?: (label: string, ok: boolean, detail: string) => void, requireCors = false): Promise<string | null> {
  // Discover live instances through our own API (registries are reachable
  // from Vercel; individual instances often aren't). Prefer Invidious' local
  // playback proxy URLs: direct googlevideo URLs frequently play without CORS,
  // which makes the Web Audio analyser output silence.
  const hosts: [string, "piped" | "invidious"][] = [];
  try {
    const m = await fetch("/api/mirrors", { signal: AbortSignal.timeout(3000) });
    const d: any = await m.json();
    for (const h of d.invidious || []) hosts.push([h, "invidious"]);
    for (const h of d.piped || []) hosts.push([h, "piped"]);
  } catch { /* fall through to static list */ }
  if (!hosts.length) {
    hosts.push(...CLIENT_STREAM_HOSTS.filter(([, kind]) => kind === "invidious"));
    hosts.push(...CLIENT_STREAM_HOSTS.filter(([, kind]) => kind === "piped"));
  }

  type Candidate = { url: string; bitrate: number; host: string; kind: "piped" | "invidious"; proxy: boolean };
  // Large public registries can return dozens of instances. Keep the browser
  // fallback bounded: local Invidious proxies are the most useful for CORS,
  // with a few Piped instances retained as alternates.
  const checkedHosts: typeof hosts = [
    ...hosts.filter(([, kind]) => kind === "invidious").slice(0, 8),
    ...hosts.filter(([, kind]) => kind === "piped").slice(0, 4),
  ];
  const attempts = checkedHosts.map(async ([host, kind]): Promise<Candidate> => {
    const label = `${kind}:${new URL(host).host}`;
    const endpoint = kind === "piped" ? `/streams/${videoId}` : `/api/v1/videos/${videoId}?local=true`;
    try {
      const r = await fetch(`${host}${endpoint}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6500) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d: any = await r.json();
      const streams: any[] = kind === "piped" ? (d.audioStreams || []) : (d.adaptiveFormats || []);
      const usable = streams
        .filter((s) => s?.url && String(s.mimeType || s.type || "").startsWith("audio"))
        .map((s) => ({ url: String(s.url), bitrate: Number(s.bitrate) || 0 }))
        .sort((a, b) => b.bitrate - a.bitrate);
      const best = usable[0];
      if (!best) throw new Error("no audio stream");
      const streamHost = new URL(best.url).host;
      const proxy = streamHost === new URL(host).host;
      onProbe?.(label, true, `bitrate ${(best.bitrate / 1000).toFixed(0)}kbps${proxy ? " · local proxy" : ""}`);
      return { ...best, host, kind, proxy };
    } catch (e: any) {
      onProbe?.(label, false, String(e?.message || e));
      throw e;
    }
  });

  const settled = await Promise.allSettled(attempts);
  const candidates = settled
    .filter((r): r is PromiseFulfilledResult<Candidate> => r.status === "fulfilled")
    .map((r) => r.value)
    .sort((a, b) => {
      const score = (c: Candidate) => c.proxy && c.kind === "invidious" ? 0 : c.proxy ? 1 : c.kind === "invidious" ? 2 : 3;
      return score(a) - score(b) || b.bitrate - a.bitrate;
    });
  if (!candidates.length) return null;

  // Normal playback returns the best stream immediately: CORS probing must
  // never add latency to the user's Play gesture. The visualizer recovery
  // path opts into a separate parallel check and only returns a stream that
  // Web Audio can actually sample. Invidious local-proxy URLs are preferred
  // by the sort above, but we still verify CORS instead of assuming it.
  if (requireCors) {
    const checked = await Promise.all(candidates.map(async (candidate) => ({
      candidate,
      cors: await probeCorsSupport(candidate.url).catch(() => false),
    })));
    for (const item of checked) {
      onProbe?.(
        `mirror:${new URL(item.candidate.url).host}`,
        item.cors,
        item.cors ? "CORS-readable audio stream" : "stream plays, but CORS blocks the analyser"
      );
    }
    const readable = checked.find((item) => item.cors)?.candidate;
    if (!readable) return null;
    return readable.url;
  }

  const best = candidates[0];
  onProbe?.(`mirror:${new URL(best.url).host}`, true, `bitrate ${(best.bitrate / 1000).toFixed(0)}kbps${best.proxy ? " · local proxy" : ""}`);
  return best.url;
}
// Browser->YouTube CORS behavior varies by host/request shape, so each
// client tries variants in order until one returns a readable response
// (any HTTP status): googleapis text/plain (simple request), googleapis
// application/json (triggers a CORS preflight), then www.youtube.com both
// ways. A variant only counts as readable when fetch resolves; TypeErrors
// (CORS/CSP/network blocks) and timeouts fall through to the next variant.
const RESOLVER_VARIANTS: { host: string; json: boolean }[] = [
  { host: "youtubei.googleapis.com", json: false },
  { host: "youtubei.googleapis.com", json: true },
  { host: "www.youtube.com", json: false },
  { host: "www.youtube.com", json: true },
];

interface VariantAttempt extends ResolveAttemptResult { readable?: boolean }

async function innertubeAttemptVariant(c: ResolveClient, videoId: string, v: { host: string; json: boolean }): Promise<VariantAttempt> {
  const label = `${c.name}@${v.host}${v.json ? "/json" : ""}`;
  try {
    const r = await fetchTimeout(`https://${v.host}/youtubei/v1/player?key=${RESOLVE_KEY}&prettyPrint=false`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": v.json ? "application/json" : "text/plain;charset=UTF-8" },
      body: JSON.stringify({
        context: { client: c.ctx }, videoId,
        playbackContext: { contentPlaybackContext: { vis: 0, splay: false } },
        racyCheckOk: true, contentCheckOk: true,
        ...(c.extra || {}),
      }),
    }, 5000);
    if (!r.ok) return { client: label, ok: false, readable: true, error: `player HTTP ${r.status}` };
    const data: any = await r.json().catch(() => null);
    const formats = [...(data?.streamingData?.adaptiveFormats || []), ...(data?.streamingData?.formats || [])];
    const audio = formats.filter((f: any) => f?.mimeType?.startsWith("audio/"));
    const base: VariantAttempt = {
      client: label, ok: false, readable: true,
      playability: data?.playabilityStatus?.status || null,
      reason: data?.playabilityStatus?.reason || null,
      formats: formats.length,
      audioWithUrl: audio.filter((f: any) => f.url).length,
      ciphered: audio.filter((f: any) => !f.url && f.signatureCipher).length,
    };
    if (data?.playabilityStatus?.status !== "OK") return { ...base, error: data?.playabilityStatus?.reason || "not playable" };
    const url = pickAudioUrl(formats);
    if (!url) return { ...base, error: base.ciphered ? "only ciphered formats (no direct URL)" : "no playable audio formats" };
    return { ...base, ok: true, url };
  } catch (e: any) {
    return { client: label, ok: false, readable: false, error: e?.name === "AbortError" ? "timeout" : `fetch failed (${e?.message || e})` };
  }
}

// CORS variants that cannot trigger a preflight ("simple requests"). They are
// the only ones a cross-origin player POST can normally read a response from,
// so they are tried first — and the JSON variants (which cost an extra
// OPTIONS round trip) only run if every simple request came back unreadable.
const SIMPLE_VARIANTS = RESOLVER_VARIANTS.filter((v) => !v.json);
const PREFLIGHT_VARIANTS = RESOLVER_VARIANTS.filter((v) => v.json);

function bestVariantResult(results: VariantAttempt[]): VariantAttempt {
  return (results.find((r) => r.ok) || results.find((r) => r.readable) || results[0]) as VariantAttempt;
}

async function innertubeAttempt(c: ResolveClient, videoId: string): Promise<ResolveAttemptResult> {
  // Resolve in two waves instead of firing all four variants at once. A
  // speculative prefetch used to cost 4 POSTs per client (6 clients = 24
  // requests) and several pagefuls of prefetches saturated the browser's
  // connection pool — which is exactly what pushed the *wanted* track's
  // resolve behind ~200 other requests and made the next song take seconds.
  // Wave 1 is the two simple requests; wave 2 only runs on a CORS block.
  const first = bestVariantResult(await Promise.all(
    SIMPLE_VARIANTS.map((v) => innertubeAttemptVariant(c, videoId, v))
  ));
  if (first.ok || first.readable) return first;
  const second = bestVariantResult(await Promise.all(
    PREFLIGHT_VARIANTS.map((v) => innertubeAttemptVariant(c, videoId, v))
  ));
  return second.ok || second.readable ? second : first;
}

// Optional user-hosted resolver (see /resolver in the repo): runs on the
// user's home network, where resolution egresses from a residential IP —
// the only egress YouTube doesn't hard-block for walled tracks. Set via
// Settings → Playback → "Self-hosted resolver URL".
let customResolverBase = "";
export function setCustomResolver(url: string): void {
  customResolverBase = (url || "").trim().replace(/\/+$/, "");
}

export function isCustomResolverConfigured(): boolean {
  return !!customResolverBase;
}

// Home-resolver-only resolution for the playback path. Returns null fast
// when no resolver is configured; otherwise tries it with a short timeout
// so playback never stalls waiting on a powered-off home PC.
export async function resolveViaCustomResolver(videoId: string, timeoutMs = 6000): Promise<string | null> {
  if (!customResolverBase) return null;
  const r = await customResolverAttempt(videoId, timeoutMs);
  return r.ok && r.url ? r.url : null;
}

async function customResolverAttempt(videoId: string, timeoutMs = 20000): Promise<ResolveAttemptResult> {
  const name = "CUSTOM_RESOLVER";
  try {
    const r = await fetchTimeout(`${customResolverBase}/resolve`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ videoId }),
    }, timeoutMs);
    if (!r.ok) return { client: name, ok: false, error: `resolver HTTP ${r.status}` };
    const d: any = await r.json().catch(() => null);
    if (!d?.url) return { client: name, ok: false, error: d?.error || "no url in resolver response" };
    return { client: name, ok: true, url: d.url, formats: 1, audioWithUrl: 1 };
  } catch (e: any) {
    return { client: name, ok: false, error: e?.name === "AbortError" ? "timeout" : `fetch failed (${e?.message || e})` };
  }
}

const PIPED_INSTANCES = ["https://piped.video", "https://piped.adminforge.de", "https://piped.privacy.com.de"];

async function pipedAttempt(inst: string, videoId: string): Promise<ResolveAttemptResult> {
  const name = `PIPED:${new URL(inst).host}`;
  try {
    const r = await fetchTimeout(`${inst}/api/v1/streams/${videoId}`, { credentials: "omit", headers: { Accept: "application/json" } }, 8000);
    if (!r.ok) return { client: name, ok: false, error: `HTTP ${r.status}` };
    const d: any = await r.json().catch(() => null);
    const streams = (d?.audioStreams || []).filter((s: any) => s?.url && (!s.mimeType || String(s.mimeType).startsWith("audio")));
    if (!streams.length) return { client: name, ok: false, error: "no audioStreams" };
    const best = streams.slice().sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0))[0];
    return { client: name, ok: true, url: best.url, formats: streams.length, audioWithUrl: streams.length };
  } catch (e: any) {
    return { client: name, ok: false, error: e?.name === "AbortError" ? "timeout" : `fetch failed (${e?.message || e})` };
  }
}

// Race all attempts: resolves with the first working URL (unless waitAll,
// used by the playback diagnostic page, which collects every result).
export async function browserResolveDetailed(videoId: string, waitAll = false): Promise<{ url: string | null; results: ResolveAttemptResult[] }> {
  const attempts: Promise<ResolveAttemptResult>[] = [
    ...(customResolverBase ? [customResolverAttempt(videoId)] : []),
    ...resolveClients().map((c) => innertubeAttempt(c, videoId)),
    ...PIPED_INSTANCES.map((i) => pipedAttempt(i, videoId)),
  ];
  const results: ResolveAttemptResult[] = [];
  const url = await new Promise<string | null>((resolve) => {
    let settled = 0;
    let finished = false;
    if (!attempts.length) { resolve(null); return; }
    for (const p of attempts) {
      p.then((r) => {
        results.push(r);
        if (!waitAll && r.ok && r.url && !finished) { finished = true; resolve(r.url); return; }
        settled += 1;
        if (settled === attempts.length && !finished) {
          finished = true;
          resolve(results.find((x) => x.ok && x.url)?.url || null);
        }
      });
    }
  });
  return { url, results };
}

export async function browserResolveStream(videoId: string): Promise<string | null> {
  return (await browserResolveDetailed(videoId)).url;
}

// ---------- Instant-playback stream URL cache ----------
//
// Root cause of slow first play: every tap used to pay a full server-side
// InnerTube resolve (6 parallel player calls) plus a Vercel cold start plus
// a proxied byte hop before the first byte could reach the <audio> element.
// Spotify / YouTube Music avoid this by resolving once, caching the CDN URL
// for hours, and letting the browser fetch directly from the CDN edge.
//
// This cache mirrors that: resolved googlevideo URLs are valid for ~6h
// (expiresInSeconds), so we keep them per videoId+quality for the session.
// `direct` means the URL was resolved from the browser's own IP (browser
// InnerTube / home resolver / mirror) and can be played straight from the
// CDN with no Vercel hop. Server-resolved URLs are tied to Vercel egress
// and must still go through /api/audio, but the server cache is warm after
// a prefetch, so the proxy resolve is a cache hit. `cors` marks URLs that
// send CORS headers (Invidious local proxies) and can feed the analyser;
// raw googlevideo URLs cannot, so they play without CORS for instant music
// (analyser degrades to flat bars instead of delaying playback).

export interface CachedStream {
  url: string;
  expiresAt: number;
  direct: boolean;
  cors: boolean;
  mimeType?: string;
}

const streamUrlCache = new Map<string, CachedStream>();
const streamUrlInflight = new Map<string, Promise<CachedStream | null>>();
const STREAM_CACHE_MAX = 300;

// Warm the CDN origin (DNS + TLS) as soon as a URL is known, so the
// <audio> element's first request skips a cold handshake — the same trick
// streaming sites use to shave 100-300ms off first sound.
const preconnectedOrigins = new Set<string>();
function warmOrigin(url: string): void {
  try {
    const origin = new URL(url).origin;
    if (preconnectedOrigins.has(origin)) return;
    preconnectedOrigins.add(origin);
    for (const rel of ["preconnect", "dns-prefetch"]) {
      const link = document.createElement("link");
      link.rel = rel;
      link.href = rel === "preconnect" ? origin : new URL(url).hostname;
      document.head.appendChild(link);
    }
  } catch { /* not a valid URL — nothing to warm */ }
}

// Does this CDN URL let the page read bytes (CORS)? Only CORS-readable
// media can feed the Web Audio analyser. Probed during prefetch — never on
// the tap path — so playback can pick the right mode without a failed
// load. A 2-byte Range request is all it takes.
const corsSupportCache = new Map<string, boolean>();
const corsProbeInflight = new Map<string, Promise<boolean>>();
function probeCorsSupport(url: string): Promise<boolean> {
  let host = "";
  try { host = new URL(url).host; } catch { return Promise.resolve(false); }
  const known = corsSupportCache.get(host);
  if (known !== undefined) return Promise.resolve(known);
  const pending = corsProbeInflight.get(host);
  if (pending) return pending;
  const request = probeCorsSupportOnce(url, host);
  corsProbeInflight.set(host, request);
  void request.finally(() => { if (corsProbeInflight.get(host) === request) corsProbeInflight.delete(host); });
  return request;
}
async function probeCorsSupportOnce(url: string, host: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 1200);
  let ok = false;
  try {
    const response = await fetch(url, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      headers: { Range: "bytes=0-1" },
      signal: controller.signal,
    });
    const type = response.headers.get("content-type") || "";
    ok = (response.status === 200 || response.status === 206)
      && (!type || type.startsWith("audio/") || type.startsWith("video/") || type === "application/octet-stream");
    try { await response.body?.cancel(); } catch { /* probe only */ }
  } catch {
    ok = false;
  } finally {
    window.clearTimeout(timer);
  }
  corsSupportCache.set(host, ok);
  return ok;
}

function streamCacheKey(videoId: string, quality: string): string {
  return `${quality}:${videoId}`;
}

function cacheStream(key: string, entry: CachedStream): void {
  streamUrlCache.set(key, entry);
  if (streamUrlCache.size > STREAM_CACHE_MAX) {
    const oldest = streamUrlCache.keys().next().value;
    if (oldest && oldest !== key) streamUrlCache.delete(oldest);
  }
}

// Speculative warms (a screenful of rows, the next few queue entries) are
// useful but must never compete with the song the user is switching to.
// Every resolve costs a few InnerTube requests, so more than two in flight at
// once only slowed the queue down.
const SPECULATIVE_CONCURRENCY = 2;
let activeSpeculative = 0;
const speculativeQueue: Array<{
  run: () => Promise<CachedStream | null>;
  deliver: (value: CachedStream | null) => void;
}> = [];

function pumpSpeculative(): void {
  while (activeSpeculative < SPECULATIVE_CONCURRENCY && speculativeQueue.length) {
    const task = speculativeQueue.shift() as (typeof speculativeQueue)[number];
    activeSpeculative += 1;
    let request: Promise<CachedStream | null>;
    try {
      request = task.run();
    } catch {
      request = Promise.resolve(null);
    }
    request
      .then((value) => task.deliver(value), () => task.deliver(null))
      .finally(() => {
        activeSpeculative -= 1;
        pumpSpeculative();
      });
  }
}

function queueSpeculative(run: () => Promise<CachedStream | null>): Promise<CachedStream | null> {
  return new Promise((deliver) => {
    speculativeQueue.push({ run, deliver });
    pumpSpeculative();
  });
}

/**
 * Boot the playback serverless functions while the user is still browsing.
 * A cold Vercel start (Node boot + module init) is the single biggest chunk of
 * the "next song takes seconds" complaint, and it is paid exactly once here
 * instead of on the first tap.
 */
let backendWarmed = false;
export function warmPlaybackBackend(): void {
  if (backendWarmed) return;
  backendWarmed = true;
  const ping = (url: string) => {
    try {
      void fetch(url, { cache: "no-store", credentials: "omit", keepalive: true }).catch(() => null);
    } catch { /* warm-up is best effort */ }
  };
  const run = () => { ping("/api/audio?warm=1"); ping("/api/next?warm=1"); };
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
  if (idle) idle(run, { timeout: 1200 });
  else window.setTimeout(run, 500);
}

/** Synchronous cache lookup — the instant-playback hot path. Returns null on miss/expiry. */
export function getCachedStreamUrl(videoId: string, quality: string): CachedStream | null {
  const hit = streamUrlCache.get(streamCacheKey(videoId, quality));
  if (!hit) return null;
  if (hit.expiresAt <= Date.now() + 30_000) {
    streamUrlCache.delete(streamCacheKey(videoId, quality));
    return null;
  }
  return hit;
}

/**
 * Resolve (or return the cached) stream URL for a track, racing every
 * resolver in parallel and taking the first success. Direct (browser-IP)
 * results are preferred over server results because they skip the proxy
 * hop entirely; if the server wins first we give direct resolvers a short
 * grace window to overtake it. Deduped: concurrent prefetches and the
 * actual play share one in-flight promise per track.
 */
// Speculative prefetch must stay cheap: two proven bot-resistant clients,
// one request each, raced. If they both fail we escalate to the full
// six-client browser race inside prefetchStreamUrl, so accuracy is kept
// without firing a burst of requests per hovered song.
async function fastDirectResolve(videoId: string): Promise<string | null> {
  // Must be a CORS "simple request" (text/plain): the JSON variant triggers a
  // preflight that the InnerTube host does not answer for this origin, so
  // picking it made the fast path fail and fell every play back onto the slow
  // proxied resolver.
  const variant = SIMPLE_VARIANTS[0];
  const clients = resolveClients().slice(0, 2);
  try {
    return await Promise.any(clients.map((c) =>
      innertubeAttemptVariant(c, videoId, variant).then((r) => {
        if (r.ok && r.url) return r.url;
        throw new Error(r.error || "no url");
      })
    ));
  } catch {
    return null;
  }
}

export function prefetchStreamUrl(videoId: string, quality: string, opts?: { urgent?: boolean }): Promise<CachedStream | null> {
  if (!videoId) return Promise.resolve(null);
  const hit = getCachedStreamUrl(videoId, quality);
  if (hit) return Promise.resolve(hit);
  const key = streamCacheKey(videoId, quality);
  const pending = streamUrlInflight.get(key);
  if (pending) return pending;
  // The play path resolves immediately; speculative browsing warms are queued
  // behind a small concurrency limit so a screenful of prefetches can never
  // starve the track the user actually tapped.
  if (opts?.urgent) return startStreamResolve(key, videoId, quality);
  return queueSpeculative(() => {
    const cachedNow = getCachedStreamUrl(videoId, quality);
    if (cachedNow) return Promise.resolve(cachedNow);
    const nowPending = streamUrlInflight.get(key);
    if (nowPending) return nowPending;
    return startStreamResolve(key, videoId, quality);
  });
}

function startStreamResolve(key: string, videoId: string, quality: string): Promise<CachedStream | null> {
  const request = (async (): Promise<CachedStream | null> => {
    const directFrom = (url: string | null): Promise<CachedStream | null> =>
      url
        ? (warmOrigin(url), probeCorsSupport(url)).then((cors) => ({
            url,
            expiresAt: Date.now() + 5 * 60 * 60 * 1000,
            direct: true,
            cors,
          })).catch(() => ({ url, expiresAt: Date.now() + 5 * 60 * 60 * 1000, direct: true, cors: false }))
        : Promise.resolve(null);

    const directAttempts: Promise<CachedStream | null>[] = [
      fastDirectResolve(videoId)
        .then((url) => (url ? directFrom(url) : null))
        .then((entry) => entry || browserResolveStream(videoId).then((url) => directFrom(url)))
        .catch(() => null),
    ];
    if (customResolverBase) {
      directAttempts.push(
        resolveViaCustomResolver(videoId, 4000)
          .then((url) => directFrom(url))
          .catch(() => null)
      );
    }
    // Warm the function that actually streams the bytes (/api/audio) instead
    // of the sibling /api/stream-url: separate serverless functions keep
    // separate module state, so resolving through stream-url left the audio
    // proxy to re-resolve from scratch on the tap path.
    const serverAttempt = apiAudioResolve(videoId, quality).then((d) =>
      d?.url ? { url: d.url, expiresAt: Date.now() + 5 * 60 * 60 * 1000, direct: false, cors: true, mimeType: d.mimeType } : null
    ).catch(() => null);

    // First direct win resolves immediately (fastest playback path).
    const firstDirect = Promise.any(directAttempts.map((p) => p.then((v) => {
      if (v) return v;
      throw new Error("no direct url");
    }))).catch(() => null);

    // Race: prefer direct, but never wait longer than the server for it.
    const serverFirst = await Promise.race([
      serverAttempt.then((v) => ({ kind: "server" as const, value: v })),
      firstDirect.then((v) => ({ kind: "direct" as const, value: v })),
    ]);
    // A server entry is provisional: it means every play and every preload has
    // to go through the /api/audio hop, which resolves from the function's IP
    // and is refused by YouTube for some videos. Keep the slower browser
    // resolve running and swap the cache to the direct URL the moment it
    // lands, so the proxy is only ever a fallback.
    const upgradeToDirect = (entry: CachedStream | null) => {
      if (!entry?.direct) return;
      const now = getCachedStreamUrl(videoId, quality);
      // A tainted URL must stay replaceable: only a CORS-readable entry (which
      // the visualiser can read) may displace it.
      if (now?.direct && (now.cors || !entry.cors)) return;
      warmOrigin(entry.url);
      cacheStream(key, entry);
    };
    if (serverFirst.kind === "direct" && serverFirst.value) {
      cacheStream(key, serverFirst.value);
      // Tainted (no CORS) direct URLs play but read as silence in the
      // analyser. Keep looking for a CORS-readable mirror in the background so
      // the next preload/play for this video feeds the visualiser.
      if (!serverFirst.value.cors && !customResolverBase) {
        void browserResolveStream(videoId)
          .then((url) => (url ? directFrom(url) : null))
          .then(upgradeToDirect)
          .catch(() => null);
      }
      return serverFirst.value;
    }
    if (serverFirst.kind === "server" && serverFirst.value) {
      // Server won the race. Give direct resolvers a brief grace window — 
      // a direct URL saves a full proxy hop on every play — then fall back
      // to the (already warm) server entry.
      const grace = await Promise.race([
        firstDirect,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 900)),
      ]);
      if (grace) {
        cacheStream(key, grace);
        return grace;
      }
      cacheStream(key, serverFirst.value);
      void firstDirect.then(upgradeToDirect).catch(() => null);
      return serverFirst.value;
    }
    // Neither won yet (both still in flight or failed): wait for whichever
    // lands first so a slow-but-healthy resolve still populates the cache.
    const [direct, server] = await Promise.all([firstDirect, serverAttempt]);
    const winner = direct || server;
    if (winner) cacheStream(key, winner);
    if (server && !direct) void firstDirect.then(upgradeToDirect).catch(() => null);
    return winner;
  })();

  streamUrlInflight.set(key, request);
  void request.finally(() => {
    if (streamUrlInflight.get(key) === request) streamUrlInflight.delete(key);
  });
  return request;
}

/** Alias for the play path: cache hit resolves in a microtask, miss resolves via prefetch. */
export function resolveInstantStream(videoId: string, quality: string): Promise<CachedStream | null> {
  return prefetchStreamUrl(videoId, quality, { urgent: true });
}

/**
 * Force a browser-side resolve for one video, discarding whatever is cached.
 *
 * A server entry means "play through /api/audio", and that proxy resolves from
 * Vercel's IP: for some videos YouTube refuses it, so the stream 502s no matter
 * how often it is retried. The browser's own IP is the one that actually plays,
 * so when the proxy is known to fail this replaces the cached entry with a
 * direct (or mirror) URL that the media element can load by itself.
 */
export async function resolveDirectNow(
  videoId: string,
  quality: string,
  opts?: { requireCors?: boolean }
): Promise<CachedStream | null> {
  if (!videoId) return null;
  const key = streamCacheKey(videoId, quality);
  const cached = getCachedStreamUrl(videoId, quality);
  // A cached tainted URL is useless when the caller needs analysable media.
  if (cached?.direct && (cached.cors || !opts?.requireCors)) return cached;
  streamUrlCache.delete(key);
  // Reuse a resolve that is already in flight rather than racing a second one.
  const pending = streamUrlInflight.get(key);
  if (pending) {
    const entry = await pending.catch(() => null);
    if (entry?.direct && (entry.cors || !opts?.requireCors)) return entry;
  }
  const urlProbes: Promise<string | null>[] = [
    fastDirectResolve(videoId),
    browserResolveStream(videoId),
  ];
  // YouTube's own CDN URLs frequently have no CORS headers. When the caller
  // needs a live spectrum, include the existing browser-side Invidious/Piped
  // local-proxy resolver as an analyser-only candidate. It is not on the
  // normal Play path, so the instant-start behaviour stays unchanged.
  if (opts?.requireCors) {
    urlProbes.push(clientResolveStream(videoId, undefined, true));
  }
  const candidates = urlProbes.map((probe) =>
    probe.then(async (url) => {
      if (!url) throw new Error("no url");
      const cors = await probeCorsSupport(url).catch(() => false);
      if (opts?.requireCors && !cors) throw new Error("stream is not CORS-readable");
      return { url, cors };
    })
  );
  // A CORS-readable URL is the only kind the Web Audio analyser can read, so it
  // is preferred; a tainted one still plays, just with a flat spectrum.
  const corsFirst = Promise.any(candidates.map((candidate) => candidate.then((result) => {
    if (!result.cors) throw new Error("tainted");
    return result;
  }))).catch(() => null);
  const anyFirst = Promise.any(candidates).catch(() => null);
  let chosen = opts?.requireCors
    ? await corsFirst
    : await Promise.race([
      corsFirst,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1200)),
    ]);
  if (!chosen) {
    if (opts?.requireCors) return null;
    chosen = await anyFirst;
  }
  if (!chosen) return null;
  warmOrigin(chosen.url);
  const entry: CachedStream = {
    url: chosen.url,
    expiresAt: Date.now() + 5 * 60 * 60 * 1000,
    direct: true,
    cors: chosen.cors,
  };
  const now = getCachedStreamUrl(videoId, quality);
  if (!now?.direct || (!now.cors && entry.cors)) cacheStream(key, entry);
  return entry;
}

/* ---------- deterministic next-track byte preload ----------
   An <audio preload="auto"> is only a hint: Chrome stops after a cushion and
   Safari barely buffers an element that is not playing, so the deck that was
   supposed to make the next track instant is sometimes still empty when the
   transition happens — which is exactly the multi-second gap. Downloading the
   bytes into a blob takes the browser's buffering heuristics out of the
   picture: switching to a blob URL costs zero network. Being same-origin it
   also keeps Web Audio (the visualizer) working, unlike a raw CDN URL. */
const blobUrls = new Map<string, string>();
const blobInflight = new Map<string, AbortController>();
const BLOB_CACHE_MAX = 2;

/** Blob URL already downloaded for this track, if any (synchronous hot path). */
export function getPreloadedBlob(videoId: string, quality: string): string | null {
  return blobUrls.get(streamCacheKey(videoId, quality)) || null;
}

// Blobs handed to a media element must stay alive while that element may
// still read them (seeking re-reads the resource), so they are released in
// small batches instead of immediately — bounded to a few MB of audio.
const usedBlobs: string[] = [];

/** Throw away a preloaded blob that will not be used (frees its memory now). */
export function discardPreloadedBlob(videoId: string, quality: string): void {
  const key = streamCacheKey(videoId, quality);
  const url = blobUrls.get(key);
  if (!url) return;
  blobUrls.delete(key);
  try { URL.revokeObjectURL(url); } catch { /* already released */ }
}

/** Drop a blob that has been handed to a media element (it keeps its bytes). */
export function takePreloadedBlob(videoId: string, quality: string): string | null {
  const key = streamCacheKey(videoId, quality);
  const url = blobUrls.get(key) || null;
  if (!url) return null;
  blobUrls.delete(key);
  usedBlobs.push(url);
  while (usedBlobs.length > 3) {
    const oldest = usedBlobs.shift();
    if (oldest) { try { URL.revokeObjectURL(oldest); } catch { /* already released */ } }
  }
  return url;
}

function evictBlob(): void {
  while (blobUrls.size > BLOB_CACHE_MAX) {
    const oldest = blobUrls.keys().next().value as string | undefined;
    if (!oldest) return;
    const url = blobUrls.get(oldest);
    blobUrls.delete(oldest);
    if (url) { try { URL.revokeObjectURL(url); } catch { /* already gone */ } }
  }
}

/**
 * Download a whole track in the background so the next transition needs no
 * network at all. `shouldStart` is evaluated after `delayMs`; callers use it to
 * skip the download when the media element is already buffering happily (so
 * this never doubles bandwidth in the normal case).
 */
export function preloadTrackBytes(
  videoId: string,
  quality: string,
  opts: { delayMs?: number; shouldStart?: () => boolean } = {}
): void {
  if (!videoId) return;
  const key = streamCacheKey(videoId, quality);
  if (blobUrls.has(key) || blobInflight.has(key)) return;
  const controller = new AbortController();
  blobInflight.set(key, controller);
  const finish = () => { if (blobInflight.get(key) === controller) blobInflight.delete(key); };
  const start = async () => {
    try {
      if (opts.shouldStart && !opts.shouldStart()) return;
      // Same-origin proxy: the only source whose bytes this page may read
      // (raw googlevideo URLs send no CORS headers, so fetch() can't be used).
      const res = await fetch(`/api/audio?videoId=${encodeURIComponent(videoId)}&quality=${encodeURIComponent(quality)}`, {
        signal: controller.signal,
        credentials: "omit",
      });
      if (!res.ok || !res.body) return;
      // The proxy answers in bounded chunks (a function response cannot hold a
      // whole long track), so a body is only usable as a blob when it is the
      // complete file. Otherwise the streaming path plays it from the proxy —
      // still same-origin, so the analyser keeps working.
      if (res.headers.get("x-audio-complete") !== "1") return;
      // Guard against pathological file sizes (a long video's audio can be
      // tens of MB); the streaming path handles those fine.
      const length = Number(res.headers.get("content-length") || 0);
      if (length > 16 * 1024 * 1024) return;
      const blob = await res.blob();
      if (blob.size < 32 * 1024) return; // error page or a stub, not audio
      if (controller.signal.aborted) return;
      blobUrls.set(key, URL.createObjectURL(blob));
      evictBlob();
    } catch {
      /* best effort: the streaming path still plays this track */
    } finally {
      finish();
    }
  };
  const delay = opts.delayMs ?? 0;
  if (delay > 0) window.setTimeout(() => { void start(); }, delay);
  else void start();
}

export function isSong(item: AnyItem | null | undefined): item is Track {
  return !!item && ((item as any).kind === "song" || !!(item as any).videoId);
}

export function toTrack(item: AnyItem): Track {
  const i: any = item;
  return {
    id: i.videoId || i.id,
    videoId: i.videoId,
    title: i.title,
    artist: i.artist || "Unknown artist",
    artistId: i.artistId,
    album: i.album,
    albumId: i.albumId,
    duration: i.duration,
    durationLabel: i.durationLabel,
    thumbnail: i.thumbnail,
    source: "online",
    explicit: i.explicit,
    isVideo: i.isVideo,
  };
}

// ---------- Lyrics (LRCLIB — same idea as Android LyricsRepository) ----------
export interface LyricLine { time: number | null; text: string }

export function parseLrc(text: string): LyricLine[] {
  const lines: LyricLine[] = [];
  let offsetSeconds = 0;
  for (const raw of text.split(/\r?\n/)) {
    const offset = raw.match(/^\s*\[offset:([+-]?\d+)\]\s*$/i);
    if (offset) { offsetSeconds = Number(offset[1]) / 1000; continue; }
    const tagPattern = /\[(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?\]/g;
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = tagPattern.exec(raw)) !== null) {
      const fraction = match[3] ? Number(`0.${match[3]}`) : 0;
      timestamps.push(Math.max(0, Number(match[1]) * 60 + Number(match[2]) + fraction + offsetSeconds));
    }
    const lyricText = raw.replace(tagPattern, "").trim();
    if (timestamps.length && lyricText) {
      for (const time of timestamps) lines.push({ time, text: lyricText });
    } else if (!timestamps.length && raw.trim() && !/^\s*\[(?:ar|ti|al|by|re|ve|length):/i.test(raw)) {
      lines.push({ time: null, text: raw.trim() });
    }
  }
  return lines.sort((a, b) => (a.time ?? -1) - (b.time ?? -1));
}

function cleanForLyrics(title: string): string {
  return title
    .replace(/\s*[|–—-]\s*(official\s*)?(audio|video|lyrics?|music\s*video|visualizer)(\s*\|.*)?$/i, "")
    .replace(/\((official|lyrics?|audio|video|music|visualizer|hd|4k)[^)]*\)/gi, "")
    .replace(/\[(official|lyrics?|audio|video|music)[^\]]*\]/gi, "")
    .replace(/official\s+(audio|video|music\s*video|lyrics?)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeLyricsMatch(value: string): string {
  // Retain combining marks: removing them deletes Bengali and other Indic
  // vowel signs and can change the words being matched.
  return value.normalize("NFC").toLocaleLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenSimilarity(a: string, b: string): number {
  const left = new Set(a.split(" ").filter(Boolean));
  const right = new Set(b.split(" ").filter(Boolean));
  if (!left.size || !right.size) return 0;
  let common = 0;
  for (const token of left) if (right.has(token)) common += 1;
  return common / (left.size + right.size - common);
}

function lyricsMatchScore(candidate: any, title: string, artist: string, duration?: number): number {
  const wantedTitle = normalizeLyricsMatch(title);
  const candidateTitle = normalizeLyricsMatch(cleanForLyrics(String(candidate?.trackName || "")));
  if (!wantedTitle || !candidateTitle) return -1;
  const similarity = tokenSimilarity(wantedTitle, candidateTitle);
  const titleScore = candidateTitle === wantedTitle ? 8 : similarity >= 0.78 ? 6 : 0;
  if (!titleScore) return -1;

  const wantedArtist = normalizeLyricsMatch(artist);
  const candidateArtist = normalizeLyricsMatch(String(candidate?.artistName || ""));
  let artistScore = 0;
  if (wantedArtist && candidateArtist) {
    if (candidateArtist === wantedArtist) artistScore = 4;
    else if (candidateArtist.includes(wantedArtist) || wantedArtist.includes(candidateArtist) || tokenSimilarity(wantedArtist, candidateArtist) >= 0.72) artistScore = 2;
    else artistScore = -5;
  } else if (wantedArtist) {
    artistScore = -1;
  }

  const candidateDuration = Number(candidate?.duration);
  let durationScore = 0;
  if (duration && Number.isFinite(candidateDuration) && candidateDuration > 0) {
    const delta = Math.abs(candidateDuration - duration);
    if (delta <= 4) durationScore = 2;
    else if (delta <= 9) durationScore = 1;
    else if (delta >= 18) durationScore = -2;
  }
  return titleScore + artistScore + durationScore;
}

function lyricsFromEntry(entry: any): { lines: LyricLine[]; synced: boolean } | null {
  if (typeof entry?.syncedLyrics === "string" && entry.syncedLyrics.trim()) {
    const lines = parseLrc(entry.syncedLyrics);
    if (lines.length) return { lines, synced: true };
  }
  if (typeof entry?.plainLyrics === "string" && entry.plainLyrics.trim()) {
    const lines = parseLrc(entry.plainLyrics);
    if (lines.length) return { lines, synced: false };
  }
  return null;
}

export async function fetchLyrics(track: Track): Promise<{ lines: LyricLine[]; synced: boolean } | null> {
  const title = cleanForLyrics(track.title);
  const artist = (track.artist || "").split("•")[0].trim();
  const usableArtist = !/^(unknown|unknown artist|various artists)$/i.test(artist) ? artist : "";
  const timeoutSignal = () =>
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(7000)
      : undefined;

  try {
    const qs = new URLSearchParams({ track_name: title });
    if (usableArtist) qs.set("artist_name", usableArtist);
    if (track.duration) qs.set("duration", String(Math.round(track.duration)));
    const r = await fetch(`https://lrclib.net/api/get?${qs}`, { signal: timeoutSignal() });
    if (r.ok) {
      const entry: any = await r.json();
      const score = lyricsMatchScore(entry, title, usableArtist, track.duration);
      const lyrics = lyricsFromEntry(entry);
      if (lyrics && score >= (usableArtist ? 10 : 8)) return lyrics;
    }
  } catch { /* search endpoint below is the fallback */ }

  const search = async (withArtist: boolean) => {
    const qs = new URLSearchParams({ track_name: title });
    if (withArtist && usableArtist) qs.set("artist_name", usableArtist);
    const r = await fetch(`https://lrclib.net/api/search?${qs}`, { signal: timeoutSignal() });
    if (!r.ok) return null;
    const entries: any[] = await r.json();
    const ranked = entries
      .map((entry) => ({ entry, score: lyricsMatchScore(entry, title, usableArtist, track.duration), lyrics: lyricsFromEntry(entry) }))
      .filter((item) => item.lyrics && item.score >= (usableArtist ? 8 : 6))
      .sort((a, b) => b.score - a.score);
    return ranked.find((item) => item.lyrics?.synced)?.lyrics || ranked[0]?.lyrics || null;
  };

  try {
    const artistMatch = await search(true);
    if (artistMatch) return artistMatch;
  } catch { /* title-only search below */ }

  try {
    return await search(false);
  } catch { /* offline, timeout or rate limit */ }
  return null;
}

// ---------- localStorage ----------
export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch { return fallback; }
}
export function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
}

// ---------- IndexedDB for local music files (persist like Android's Room/local library) ----------
const DB_NAME = "subhumusic-web";
const STORE = "localFiles";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: "id" }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export interface StoredLocal { id: string; file: Blob; name: string; size: number; addedAt: number; meta?: Partial<Track> }

export async function idbAll(): Promise<StoredLocal[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as StoredLocal[]).sort((a, b) => a.addedAt - b.addedAt));
      req.onerror = () => reject(req.error);
    });
  } catch { return []; }
}
export async function idbPut(rec: StoredLocal): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* private mode etc. — file still plays this session */ }
}
export async function idbDelete(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch { /* noop */ }
}

// ---------- minimal ID3v2 reader for local files (title/artist/album/cover) ----------
export async function parseLocalFile(file: File | Blob, name: string): Promise<Partial<Track>> {
  const meta: Partial<Track> = {};
  try {
    const buf = new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer());
    if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) { // "ID3"
      const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
      let p = 10;
      const end = Math.min(buf.length, 10 + size);
      const decodeText = (bytes: Uint8Array, enc: number): string => {
        if (enc === 1) { // UTF-16 with BOM
          try { return new TextDecoder("utf-16").decode(bytes).replace(/\0/g, "").trim(); } catch { return ""; }
        }
        if (enc === 2) { // UTF-16BE
          try { return new TextDecoder("utf-16be" as any).decode(bytes).replace(/\0/g, "").trim(); } catch { return ""; }
        }
        return new TextDecoder("latin1").decode(bytes).replace(/\0/g, "").trim();
      };
      while (p + 10 <= end) {
        const id = String.fromCharCode(buf[p], buf[p + 1], buf[p + 2], buf[p + 3]);
        if (!id.trim()) break;
        const fsize = ((buf[p + 4]) << 24) | (buf[p + 5] << 16) | (buf[p + 6] << 8) | buf[p + 7];
        const data = buf.subarray(p + 10, p + 10 + fsize);
        if (id === "TIT2" && data[0] !== undefined) meta.title = decodeText(data.subarray(1), data[0]);
        else if (id === "TPE1" && data[0] !== undefined) meta.artist = decodeText(data.subarray(1), data[0]);
        else if (id === "TALB" && data[0] !== undefined) meta.album = decodeText(data.subarray(1), data[0]);
        else if (id === "APIC" && data[0] !== undefined) {
          const enc = data[0];
          let mimeEnd = p + 11;
          while (mimeEnd < buf.length && buf[mimeEnd] !== 0) mimeEnd++;
          const mime = new TextDecoder().decode(buf.subarray(p + 11, mimeEnd)) || "image/jpeg";
          const picTypePos = mimeEnd + 1;
          let imgStart = picTypePos + 1 + (enc === 1 || enc === 2 ? 1 : 0); // skip picture type + separator (approx for UTF-16 descriptions)
          imgStart = picTypePos + 1;
          // find description terminator conservatively: skip until double-zero for utf16, single for latin1
          let i = imgStart;
          if (enc === 1 || enc === 2) { while (i + 1 < buf.length && !(buf[i] === 0 && buf[i + 1] === 0)) i += 2; imgStart = i + 2; }
          else { while (i < buf.length && buf[i] !== 0) i++; imgStart = i + 1; }
          const frameEnd = p + 10 + fsize;
          if (imgStart < frameEnd && frameEnd - imgStart < 1024 * 1024) {
            const blob = new Blob([buf.subarray(imgStart, frameEnd).buffer as ArrayBuffer], { type: mime.includes("image") ? mime : "image/jpeg" });
            meta.thumbnail = URL.createObjectURL(blob);
          }
        }
        if (fsize <= 0) break;
        p += 10 + fsize;
      }
    }
  } catch { /* filename fallback below */ }
  if (!meta.title) {
    meta.title = name.replace(/\.[^.]+$/, "").replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim() || "Unknown title";
    // "Artist - Title" filename convention
    const m = meta.title.split(" - ");
    if (m.length >= 2 && !meta.artist) { meta.artist = m[0].trim(); meta.title = m.slice(1).join(" - ").trim(); }
  }
  return meta;
}

export async function probeDuration(url: string): Promise<number | undefined> {
  return new Promise((resolve) => {
    const a = new Audio();
    a.preload = "metadata";
    a.src = url;
    const done = () => resolve(isFinite(a.duration) ? a.duration : undefined);
    a.onloadedmetadata = done;
    a.onerror = () => resolve(undefined);
    setTimeout(() => resolve(isFinite(a.duration) ? a.duration : undefined), 4000);
  });
}

// Average dominant colour of artwork (for the Android app's dynamic album theme)
const colorCache = new Map<string, string>();
export function extractDominantColor(url: string): Promise<string | null> {
  if (colorCache.has(url)) return Promise.resolve(colorCache.get(url) || null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 24; c.height = 24;
        const ctx = c.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, 24, 24);
        const d = ctx.getImageData(0, 0, 24, 24).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
        if (!n) return resolve(null);
        const hex = "#" + [r / n, g / n, b / n].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
        colorCache.set(url, hex);
        resolve(hex);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    // Route through the same-origin /api/thumb proxy (opaque target — see
    // thumbProxyUrl): direct fetches of Google image hosts are commonly
    // blocked by network-level adblock DNS, the proxied same-origin one works.
    img.src = thumbProxyUrl(url);
  });
}

export function greeting(name: string): string {
  const h = new Date().getHours();
  const g = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : h < 21 ? "Good evening" : "Good night";
  return name ? `${g}, ${name}` : g;
}

export function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
