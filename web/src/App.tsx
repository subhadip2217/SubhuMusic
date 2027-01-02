import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AnyItem, Collection, DEFAULT_SETTINGS, HistoryEntry, PRESETS, Playlist, Settings, Track,
  apiBrowse, apiHome, apiNext, apiSearch, apiSuggestions, browserResolveDetailed, clientResolveStream, getCachedStreamUrl, discardPreloadedBlob, getPreloadedBlob, isCustomResolverConfigured, prefetchStreamUrl, preloadTrackBytes, resolveDirectNow, resolveViaCustomResolver, takePreloadedBlob, RESOLVER_BUILD, setCustomResolver, warmPlaybackBackend,
  downloadJson, extractDominantColor, fetchLyrics, fmtTime, greeting,
  idbAll, idbDelete, idbPut, isSong, load, parseLocalFile, parseLrc, probeDuration,
  rgba, save, thumbProxyUrl, timeAgo, toTrack,
} from "./lib";

/* ---------------- icons (inline SVG, no assets/no trackers) ---------------- */
/* ---------------- artwork (with same-origin proxy fallback) ----------------
   Some networks / adblock setups block Google's image hosts entirely, so
   every cover shows as a broken image. Thumb retries once through our own
   /api/thumb proxy (the server can always reach Google), then falls back to
   the same placeholder used when there is no thumbnail at all. */
function Thumb({ src, fallback, style }: { src: string; fallback?: React.ReactNode; style?: React.CSSProperties }) {
  const [triedProxy, setTriedProxy] = useState(false);
  const [dead, setDead] = useState(false);
  useEffect(() => { setTriedProxy(false); setDead(false); }, [src]);
  if (dead) return <>{fallback ?? <div className="fallback"><Ic n="note" s={44} /></div>}</>;
  return (
    <img
      src={triedProxy ? thumbProxyUrl(src) : src}
      alt="" loading="lazy" style={style}
      onError={() => { if (!triedProxy) setTriedProxy(true); else setDead(true); }}
    />
  );
}

function Ic({ n, s = 22 }: { n: string; s?: number }) {
  const p: Record<string, React.ReactNode> = {
    play: <polygon points="7,4.5 20,12 7,19.5" fill="currentColor" stroke="none" />,
    pause: <><rect x="6" y="4.5" width="4.2" height="15" rx="1.2" fill="currentColor" stroke="none" /><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2" fill="currentColor" stroke="none" /></>,
    next: <><polygon points="5,5 16,12 5,19" fill="currentColor" stroke="none" /><rect x="17" y="5" width="2.6" height="14" rx="1" fill="currentColor" stroke="none" /></>,
    prev: <><polygon points="19,5 8,12 19,19" fill="currentColor" stroke="none" /><rect x="4.4" y="5" width="2.6" height="14" rx="1" fill="currentColor" stroke="none" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><line x1="15.8" y1="15.8" x2="21" y2="21" /></>,
    explore: <><circle cx="12" cy="12" r="8.6" /><polygon points="15.5,8.5 13.2,13.2 8.5,15.5 10.8,10.8" fill="currentColor" stroke="none" /></>,
    library: <><path d="M4 4v16" /><path d="M8.5 4v15" /><path d="M13 5.2 8.6 4v15.4L13 20.4" /><path d="M13.5 5.6 20 4v15.2l-6.5 1.5" /></>,
    note: <><path d="M9 18.5V6l10-2v11.5" /><circle cx="6.4" cy="18.4" r="2.6" fill="currentColor" stroke="none" /><circle cx="16.4" cy="15.4" r="2.6" fill="currentColor" stroke="none" /></>,
    tune: <><line x1="4" y1="7" x2="20" y2="7" /><circle cx="9" cy="7" r="2.1" fill="var(--bg)" /><line x1="4" y1="12" x2="20" y2="12" /><circle cx="15" cy="12" r="2.1" fill="var(--bg)" /><line x1="4" y1="17" x2="20" y2="17" /><circle cx="7.5" cy="17" r="2.1" fill="var(--bg)" /></>,
    heart: <path d="M12 20.2C7.2 16.6 3.4 13.5 3.4 9.6 3.4 7 5.4 5 7.8 5c1.7 0 3.3.9 4.2 2.3C12.9 5.9 14.5 5 16.2 5c2.4 0 4.4 2 4.4 4.6 0 3.9-3.8 7-8.6 10.6z" />,
    heartFill: <path d="M12 20.2C7.2 16.6 3.4 13.5 3.4 9.6 3.4 7 5.4 5 7.8 5c1.7 0 3.3.9 4.2 2.3C12.9 5.9 14.5 5 16.2 5c2.4 0 4.4 2 4.4 4.6 0 3.9-3.8 7-8.6 10.6z" fill="currentColor" stroke="none" />,
    queue: <><line x1="8.5" y1="6.5" x2="20.5" y2="6.5" /><line x1="8.5" y1="12" x2="20.5" y2="12" /><line x1="8.5" y1="17.5" x2="14" y2="17.5" /><circle cx="4.6" cy="6.5" r="1" fill="currentColor" stroke="none" /><circle cx="4.6" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="4.6" cy="17.5" r="1" fill="currentColor" stroke="none" /></>,
    mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0" /><line x1="12" y1="17.5" x2="12" y2="21" /></>,
    lyrics: <><path d="M6 3.5h8l4 4v13H6z" /><path d="M14 3.5v4h4" /><path d="M9 11h6M9 14h6M9 17h3.5" strokeLinecap="round" /></>,
    pip: <><rect x="3" y="4.5" width="18" height="15" rx="2" /><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor" stroke="none" /></>,
    video: <><rect x="3.5" y="5.5" width="17" height="13" rx="2.2" /><path d="m10 9 5 3-5 3z" fill="currentColor" stroke="none" /></>,
    audio: <><path d="M4 9.5v5h3.5L12 18.6V5.4L7.5 9.5H4z" fill="currentColor" stroke="none" /><path d="M15 9.2a4.2 4.2 0 0 1 0 5.6M17.6 6.8a7.8 7.8 0 0 1 0 10.4" /></>,
    timer: <><circle cx="12" cy="13.2" r="7.2" /><path d="M12 9.6v3.8l2.6 1.6" /><path d="M9.5 2.8h5" /><path d="M12 5.8v.4" /></>,
    more: <><circle cx="12" cy="5" r="1.5" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" /><circle cx="12" cy="19" r="1.5" fill="currentColor" stroke="none" /></>,
    close: <><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></>,
    refresh: <><path d="M20 7v5h-5" /><path d="M4 17v-5h5" /><path d="M5.6 9a7 7 0 0 1 11.7-2L20 12M4 12l2.7 5a7 7 0 0 0 11.7-2" /></>,
    chevDown: <path d="M5 9.5 12 16.5 19 9.5" />,
    back: <><path d="M14.5 5 8 12l6.5 7" /></>,
    share: <><circle cx="6" cy="12" r="2.4" /><circle cx="17.5" cy="5.5" r="2.4" /><circle cx="17.5" cy="18.5" r="2.4" /><path d="M8.2 10.8 15.4 6.6M8.2 13.2l7.2 4.2" /></>,
    download: <><path d="M12 4v10.5" /><path d="M7.5 10.8 12 15.3l4.5-4.5" /><path d="M4.5 19.5h15" /></>,
    volume: <><path d="M4 9.5v5h3.5L12 18.6V5.4L7.5 9.5H4z" fill="currentColor" stroke="none" /><path d="M15 9.2a4.2 4.2 0 0 1 0 5.6M17.6 6.8a7.8 7.8 0 0 1 0 10.4" /></>,
    shuffle: <><path d="M3.5 6.5h4l2.5 3 2.5-3h8" /><path d="M13.5 3.8l3 2.7-3 2.7" /><path d="M3.5 17.5h4l2.4-2.9" /><path d="M20.5 13.2v4.3h-6" /><path d="M17.7 14.6l2.8 2.8-2.8 2.9" /></>,
    repeat: <><path d="M17 3.5 20 6.5 17 9.5V7H9.5a3 3 0 0 0-3 3v.5" /><path d="M7 20.5 4 17.5 7 14.5V17h7.5a3 3 0 0 0 3-3v-.5" /></>,
    repeatOne: <><path d="M17 3.5 20 6.5 17 9.5V7H9.5a3 3 0 0 0-3 3v.5" /><path d="M7 20.5 4 17.5 7 14.5V17h7.5a3 3 0 0 0 3-3v-.5" /><path d="M10.6 13.2v2.6h-1.5" strokeWidth="1.4" /></>,
    plus: <><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>,
    trash: <><path d="M4.5 6.5h15" /><path d="M9.5 6V4.2h5V6" /><path d="M6.5 6.5 7.4 20h9.2l.9-13.5" /></>,
    upload: <><path d="M12 16V4.5" /><path d="M7 9.5 12 4.5l5 5" /><path d="M4.5 19.5h15" /></>,
    folder: <path d="M3.5 6a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 8.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5V6z" />,
    check: <path d="M4.5 12.5 9.5 17.5 19.5 6.5" />,
    clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
    shield: <path d="M12 3.2 5 5.8v5.4c0 4.6 3 7.8 7 9.6 4-1.8 7-5 7-9.6V5.8L12 3.2z" />,
    bars: <><rect x="4" y="10" width="3" height="9" rx="1.2" fill="currentColor" stroke="none" /><rect x="10.5" y="4.5" width="3" height="14.5" rx="1.2" fill="currentColor" stroke="none" /><rect x="17" y="7.5" width="3" height="11.5" rx="1.2" fill="currentColor" stroke="none" /></>,
    grip: <><circle cx="9" cy="6" r="1.3" fill="currentColor" stroke="none" /><circle cx="15" cy="6" r="1.3" fill="currentColor" stroke="none" /><circle cx="9" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="15" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="9" cy="18" r="1.3" fill="currentColor" stroke="none" /><circle cx="15" cy="18" r="1.3" fill="currentColor" stroke="none" /></>,
  };
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{p[n] || p.note}</svg>
  );
}

function setPipVolumeIcon(button: HTMLButtonElement, silent: boolean) {
  button.innerHTML = silent
    ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="m17 9 5 6m0-6-5 6"/></svg>'
    : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M18.5 6.5a9 9 0 0 1 0 11"/></svg>';
}

function pipBackgroundStyle(mode: Settings["playerBackground"], thumbnail: string | undefined, accent: string) {
  if (mode === "Black") return "#000000";
  if (mode === "Artwork" && thumbnail) return "linear-gradient(180deg, rgba(8,8,14,.78), rgba(0,0,0,.94)), url(" + JSON.stringify(thumbnail) + ")";
  if (mode === "Gradient") return "radial-gradient(900px 520px at 50% -8%, " + rgba(accent, 0.28) + ", transparent 62%), linear-gradient(180deg, #171523, #050508 76%)";
  return "radial-gradient(900px 520px at 50% -8%, " + rgba(accent, 0.20) + ", transparent 62%), linear-gradient(180deg, #171523, #050508 76%)";
}

type View = "explore" | "library" | "local" | "settings" | "search" | "detail";

interface DetailState {
  title: string; subtitle?: string; thumbnail?: string; round?: boolean; kindLabel?: string;
  songs: Track[]; shelves: { title: string; items: AnyItem[] }[];
  browseId?: string; customPlaylistId?: string;
}

const SEARCH_FILTERS = [
  { id: "all", label: "All" }, { id: "songs", label: "Songs" }, { id: "videos", label: "Videos" },
  { id: "albums", label: "Albums" }, { id: "artists", label: "Artists" }, { id: "playlists", label: "Playlists" },
];
const MOOD_CHIPS = ["Feel good", "Workout", "Energize", "Party hits", "Lo-fi beats", "Romantic", "Top hits"];
const SPEEDS = [1, 1.25, 1.5, 2, 0.75, 0.5];

function sanitizeTrack(t: Track): Track {
  return {
    ...t,
    localUrl: undefined,
    thumbnail: t.thumbnail && t.thumbnail.startsWith("blob:") ? undefined : t.thumbnail,
  };
}
function shuffleArr<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function PlaybackDiag() {
  const params = new URLSearchParams(window.location.search);
  const videoId = params.get("videoId") || "fsiPzT50ZiM";
  const [text, setText] = useState("Running playback diagnostics from this browser/network…");
  useEffect(() => {
    let alive = true;
    (async () => {
      const lines: string[] = [`Playback diagnostic — videoId ${videoId}`, `Resolver build: ${RESOLVER_BUILD} (attempt labels show host/mode that answered)`, "", "Browser resolution attempts (this device/network):"];
      const det = await browserResolveDetailed(videoId, true);
      for (const r of det.results) {
        lines.push(r.ok
          ? `- ${r.client}: OK formats=${r.formats ?? ""} audioWithUrl=${r.audioWithUrl ?? ""} url=${(r.url || "").slice(0, 70)}…`
          : `- ${r.client}: FAIL ${r.error || ""} | playability=${r.playability || ""} reason=${r.reason || ""} formats=${r.formats ?? ""} audioWithUrl=${r.audioWithUrl ?? ""} ciphered=${r.ciphered ?? ""}`);
      }
      lines.push("", `Browser result: ${det.url ? "SUCCESS — this network can resolve streams" : "FAILED — all attempts failed (see above)"}`);
      try {
        const sr = await fetch(`/api/stream-url?videoId=${encodeURIComponent(videoId)}&diag=1`);
        const sd: any = await sr.json().catch(() => null);
        lines.push("", "Server (Vercel) diagnostic:", JSON.stringify(sd?.results || sd, null, 1));
      } catch (e: any) {
        lines.push("", `Server diag fetch failed: ${e?.message || e}`);
      }
      if (alive) setText(lines.join("\n"));
    })();
    return () => { alive = false; };
  }, [videoId]);
  return (
    <div style={{ padding: 20, maxWidth: 920, margin: "0 auto", fontFamily: "system-ui, sans-serif" }}>
      <h1>SubhuMusic playback diagnostic</h1>
      <p style={{ color: "#a7a5b8", lineHeight: 1.55 }}>This page tests every stream-resolution method from <b>your</b> browser/network and shows exactly why each succeeds or fails. It contains no playable stream URLs — safe to share a screenshot.</p>
      <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", background: "#111119", border: "1px solid rgba(255,255,255,.12)", borderRadius: 16, padding: 16, fontSize: 13, lineHeight: 1.6 }}>{text}</pre>
      <p><a href="/">← Back to SubhuMusic</a></p>
    </div>
  );
}

export default function App() {
  const diag = new URLSearchParams(window.location.search).get("diag");
  if (diag === "playback") return <PlaybackDiag />;
  if (diag === "embed") return <EmbedDiag />;
  return <AppMain />;
}

/* Self-test: answers in ~12s whether YouTube's embedded player can work
   on this device/network at all. Uses "Me at the zoo" (jNQXAC9IVRw) —
   the first YouTube video ever, worldwide-available and embeddable — so
   if THIS won't play, no song can, and the cause is the network, not the
   app. Also probes the image hosts (to mirror the artwork problem). */
function EmbedDiag() {
  const VID = "jNQXAC9IVRw";
  const [log, setLog] = useState<string[]>(["Self-test running — results appear below."]);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [imgTest, setImgTest] = useState<{ ytimg?: boolean; gusercontent?: boolean }>({});
  const [mirrors, setMirrors] = useState<string[]>([]);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const mirrorOkRef = useRef(0);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const playingRef = useRef(false);
  const iframeLoadedRef = useRef(false);
  const add = useCallback((m: string) => setLog((l) => [...l, `${new Date().toLocaleTimeString()} — ${m}`]), []);
  const send = useCallback((func: string, args: unknown[] = []) => {
    const w = frameRef.current?.contentWindow;
    if (!w) return;
    try { w.postMessage(JSON.stringify({ event: "command", func, args }), "https://www.youtube.com"); } catch { /* gone */ }
  }, []);
  useEffect(() => {
    add(`Testing with "Me at the zoo" (${VID}) — always embeddable.`);
    const imgTestRef: { ytimg?: boolean; gusercontent?: boolean } = {};
    const verdictShownRef = { current: false };
    const verdict = () => {
      if (playingRef.current) return "✅ VERDICT: YouTube playback works on this network — the app is fine; individual blocked songs get alternate uploads automatically.";
      if (mirrorOkRef.current > 0) return "✅ VERDICT: Mirror playback works on this network — songs will play in the app even though YouTube's own embed is unreliable here.";
      const ytBlocked = imgTestRef.ytimg === false, gBlocked = imgTestRef.gusercontent === false;
      if (!iframeLoadedRef.current && ytBlocked && gBlocked) {
        return [
          "❌ VERDICT: every YouTube-related domain (image CDNs, mirrors, even this page's youtube.com iframe) is unreachable from this device, while this site's own API works.",
          "That pattern = blocking DNS or a filtering VPN/adblocker on THIS device/network — not an app bug. Fixes (2 minutes):",
          "  1. Disable any VPN app and adblocker extension (or test in a private window with extensions off), then re-run this page.",
          "  2. Switch DNS to 1.1.1.1 or 8.8.8.8 — Windows: Settings → Network & internet → DNS; Android: Private DNS = one.one.one.one.",
          "  3. Prove it: connect to your phone's hotspot and re-run this page — if everything works there, the block lives in your main network/DNS.",
          "  4. Your Android app plays fine because it isn't behind that filter — for the web player, a Termux home resolver on the phone (Settings → Playback) is the guaranteed permanent fix.",
        ].join("\n");
      }
      if (iframeLoadedRef.current) {
        return "❌ VERDICT: youtube.com loaded but the player never started — Google's media CDN or required endpoints are blocked on this network. Same fixes apply: disable VPN/adblock, switch DNS to 1.1.1.1 or 8.8.8.8, or test with a phone hotspot. A Termux home resolver on your phone is the permanent fix.";
      }
      return "❌ VERDICT: YouTube playback is not reachable from this network. Disable VPN/adblock, switch DNS to 1.1.1.1 or 8.8.8.8, or test with a phone hotspot — then re-run this page.";
    };
    const showVerdict = () => {
      if (verdictShownRef.current) return;
      verdictShownRef.current = true;
      setLog((l) => [...l, "", verdict()]);
      if (!playingRef.current && mirrorOkRef.current === 0) setFailed(true);
    };
    // Mirror reachability: the client-side Piped/Invidious fallback is the
    // path that can work even when YouTube blocks embeds on this network.
    (async () => {
      add("Probing mirror instances from this device…");
      const url = await clientResolveStream(VID, (label, ok, detail) => { if (ok) mirrorOkRef.current += 1; setMirrors((m) => [...m, `${ok ? "✅" : "❌"} ${label} — ${detail}`]); });
      if (url) add("✅ MIRROR PLAYBACK WORKS on this network — songs can play even if YouTube refuses embeds!");
      else add("❌ No mirror instance answered from this network.");
      showVerdict();
    })();
    const img = new Image();
    img.onload = () => { imgTestRef.ytimg = true; setImgTest((s) => ({ ...s, ytimg: true })); };
    img.onerror = () => { imgTestRef.ytimg = false; setImgTest((s) => ({ ...s, ytimg: false })); };
    img.src = `https://i.ytimg.com/vi/${VID}/hqdefault.jpg`;
    const img2 = new Image();
    img2.onload = () => { imgTestRef.gusercontent = true; setImgTest((s) => ({ ...s, gusercontent: true })); };
    img2.onerror = () => { imgTestRef.gusercontent = false; setImgTest((s) => ({ ...s, gusercontent: false })); };
    img2.src = "https://yt3.googleusercontent.com/ytc/unknown=w120-h120-l90-rj";
    let listens = 0;
    const iv = window.setInterval(() => {
      if (playingRef.current || ++listens > 6) { window.clearInterval(iv); return; }
      try { frameRef.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: "diag", channel: "widget" }), "https://www.youtube.com"); } catch { /* gone */ }
      send("unMute"); send("playVideo");
    }, 2000);
    const iframeTimeout = window.setTimeout(() => {
      if (!iframeLoadedRef.current) add("❌ 10s: the youtube.com iframe never even loaded — www.youtube.com is unreachable from this network (blocked).");
    }, 10000);
    const timeout = window.setTimeout(() => {
      if (!playingRef.current) add("❌ 15s: still not playing. YouTube's embedded player does NOT work on this network.");
      showVerdict();
    }, 15000);
    return () => { window.clearInterval(iv); window.clearTimeout(timeout); window.clearTimeout(iframeTimeout); };
  }, [add, send]);
  const onMsg = useCallback((e: MessageEvent) => {
    if (e.origin !== "https://www.youtube.com" && e.origin !== "https://www.youtube-nocookie.com") return;
    let d: any; try { d = JSON.parse(String(e.data)); } catch { return; }
    if (!d || typeof d !== "object" || !d.event) return;
    if (d.event === "onReady") { add("✅ Player ready — sending play…"); send("unMute"); send("setVolume", [100]); send("playVideo"); }
    else if (d.event === "onStateChange") {
      const st = Number(d.info);
      add(`state: ${st === -1 ? "unstarted" : st === 0 ? "ended" : st === 1 ? "PLAYING ✅" : st === 2 ? "paused" : st === 3 ? "buffering" : st === 5 ? "cued" : st}`);
      if (st === 1 || st === 3) { playingRef.current = true; setPlaying(true); }
    } else if (d.event === "onError") {
      add(`❌ onError code=${d.info} (2=id, 5=player, 100=removed, 101/150=embed blocked, 153=player configuration)`);
      if (Number(d.info) === 153) {
        add("153 = player configuration error. Common causes: the embedding page strips the Referer header (fixed in this build — hard-refresh with Ctrl+Shift+R), or the player's config endpoints are blocked by a VPN/adblocker/DNS filter.");
      }
      setFailed(true);
    }
  }, [add, send]);
  useEffect(() => {
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [onMsg]);
  return (
    <div style={{ padding: 20, maxWidth: 760, margin: "0 auto", fontFamily: "system-ui, sans-serif", color: "#eee", background: "#0a0a13", minHeight: "100vh" }}>
      <h1 style={{ marginTop: 0 }}>SubhuMusic playback self-test</h1>
      <p style={{ color: "#a7a5b8", lineHeight: 1.5 }}>If the video below plays, YouTube embeds work here — the app is fine and specific songs were the problem. If it doesn't, your network is blocking YouTube playback itself and no web app can stream through it.</p>
      <iframe
        ref={frameRef}
        src={`https://www.youtube.com/embed/${VID}?enablejsapi=1&autoplay=1&origin=${encodeURIComponent(window.location.origin)}&playsinline=1`}
        title="Self-test video"
        allow="autoplay; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={() => { iframeLoadedRef.current = true; setIframeLoaded(true); add("iframe loaded — www.youtube.com IS reachable from this network ✅"); }}
        style={{ width: 480, maxWidth: "100%", aspectRatio: "16/9", border: 0, borderRadius: 12, background: "#111" }}
      />
      <ul style={{ color: "#a7a5b8", fontSize: 14, lineHeight: 1.7, margin: "14px 0" }}>
        <li>i.ytimg.com reachable: {imgTest.ytimg === undefined ? "testing…" : imgTest.ytimg ? "✅ yes" : "❌ blocked"}</li>
        <li>yt3.googleusercontent.com reachable: {imgTest.gusercontent === undefined ? "testing…" : imgTest.gusercontent ? "✅ yes" : "❌ blocked"}</li>
        {mirrors.map((m) => <li key={m}>{m}</li>)}
      </ul>
      <pre style={{ whiteSpace: "pre-wrap", background: "#111119", border: "1px solid rgba(255,255,255,.12)", borderRadius: 12, padding: 14, fontSize: 13, lineHeight: 1.6 }}>{log.join("\n")}</pre>
      {playing && <p style={{ color: "#7ee2a8", fontWeight: 600 }}>✅ Playback works on this network! Go back to <a href="/" style={{ color: "#7ee2a8" }}>SubhuMusic</a> — if a song still fails there, it's that video, and the app will find another upload automatically.</p>}
      {failed && <p style={{ color: "#ff9d9d", fontWeight: 600 }}>❌ YouTube itself can't play here — this network blocks it. Use the home resolver (Settings → Playback in <a href="/" style={{ color: "#ff9d9d" }}>SubhuMusic</a>) or try a different network (mobile hotspot). No code change can fix this.</p>}
      <p><a href="/" style={{ color: "#a7a5b8" }}>← Back to SubhuMusic</a></p>
    </div>
  );
}

function AppMain() {
  // audioRef always points to the deck that is currently audible. The other
  // mounted decks are filled ahead of time and promoted on a song tap, so
  // playback does not throw away the already-buffered media request.
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const primaryAudioRef = useRef<HTMLAudioElement | null>(null);
  const secondaryAudioRef = useRef<HTMLAudioElement | null>(null);
  const tertiaryAudioRef = useRef<HTMLAudioElement | null>(null);
  const attachPrimaryAudio = useCallback((element: HTMLAudioElement | null) => {
    const previousPrimary = primaryAudioRef.current;
    primaryAudioRef.current = element;
    if (element && (!audioRef.current || audioRef.current === previousPrimary)) audioRef.current = element;
    if (!element && audioRef.current === previousPrimary) audioRef.current = null;
  }, []);
  const playbackGenerationRef = useRef(0);
  const lastAutoAdvanceGenerationRef = useRef<number | null>(null);
  const gestureStartedTrackRef = useRef<string | null>(null);
  const advanceRequestRef = useRef(0);
  const [settings, setSettings] = useState<Settings>(() => ({ ...DEFAULT_SETTINGS, ...load("sm_settings", DEFAULT_SETTINGS) }));
  const [systemTheme, setSystemTheme] = useState<"Light" | "Dark">(() => window.matchMedia?.("(prefers-color-scheme: light)").matches ? "Light" : "Dark");
  const themeMode = settings.themeMode === "System" ? systemTheme : settings.themeMode;
  const [view, setView] = useState<View>("explore");
  const [queue, setQueue] = useState<Track[]>([]);
  const [qIndex, setQIndex] = useState(0);
  const current: Track | undefined = queue[qIndex];
  const currentRef = useRef<Track | undefined>(undefined);
  currentRef.current = current;
  const queueRef = useRef<Track[]>(queue); queueRef.current = queue;
  const qIndexRef = useRef(qIndex); qIndexRef.current = qIndex;

  const [isPlaying, setIsPlaying] = useState(false);
  const [visualizerLive, setVisualizerLive] = useState(false);
  const [visualizerDiag, setVisualizerDiag] = useState("visualiser off");
  const [visualizerSignal, setVisualizerSignal] = useState(false);
  const visualizerSignalRef = useRef(false);
  const lastVisualizerSignalAtRef = useRef(0);
  const [curTime, setCurTime] = useState(0);
  const [duration, setDuration] = useState<number | undefined>(undefined);
  const [volume, setVolume] = useState(() => load("sm_volume", 0.85));
  const [muted, setMuted] = useState(false);
  const [repeat, setRepeat] = useState<"off" | "all" | "one">("off");
  const repeatRef = useRef(repeat); repeatRef.current = repeat;
  const [shuffle, setShuffle] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [embedSrc, setEmbedSrc] = useState<string | null>(null);
  const [videoMode, setVideoMode] = useState(false);
  const videoModeRef = useRef(false);
  videoModeRef.current = videoMode;
  const videoFrameRef = useRef<HTMLDivElement | null>(null);
  const videoFrameTrackRef = useRef<string | null>(null);
  const [videoFrameRect, setVideoFrameRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [visualizerPipOpen, setVisualizerPipOpen] = useState(false);

  const [playerOpen, setPlayerOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [actionTrack, setActionTrack] = useState<Track | null>(null);
  const [playlistTarget, setPlaylistTarget] = useState<Track | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState("");

  const [homeShelves, setHomeShelves] = useState<{ title: string; items: AnyItem[] }[]>([]);
  const [homeLoading, setHomeLoading] = useState(true);
  const [homeError, setHomeError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFilter, setSearchFilter] = useState("all");
  const [searchItems, setSearchItems] = useState<AnyItem[]>([]);
  const [searchTop, setSearchTop] = useState<AnyItem | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestItems, setSuggestItems] = useState<AnyItem[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);
  const [suggestSel, setSuggestSel] = useState(-1);

  const [detail, setDetail] = useState<DetailState | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [favs, setFavs] = useState<Track[]>(() => load("sm_favs", []));
  const [playlists, setPlaylists] = useState<Playlist[]>(() => load("sm_playlists", []));
  const [history, setHistory] = useState<HistoryEntry[]>(() => load("sm_history", []));
  const [libTab, setLibTab] = useState<"playlists" | "liked" | "history">("playlists");

  const [localTracks, setLocalTracks] = useState<Track[]>([]);
  const [localLoading, setLocalLoading] = useState(true);
  const [dragLocal, setDragLocal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const [lyricLines, setLyricLines] = useState<{ time: number | null; text: string }[] | null>(null);
  const [lyricsSynced, setLyricsSynced] = useState(false);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsRetry, setLyricsRetry] = useState(0);
  const lyricForRef = useRef<string | null>(null);
  const lyricRequestRef = useRef(0);
  const lyricLoadedRef = useRef<string | null>(null);
  const lyricsPanelRef = useRef<HTMLDivElement>(null);

  const [sleep, setSleep] = useState<{ mode: "off" | "minutes" | "track"; endsAt: number | null; minutes: number }>({ mode: "off", endsAt: null, minutes: 0 });
  const [nowTick, setNowTick] = useState(Date.now());

  // Keep the persistent YouTube iframe aligned with the artwork viewport while
  // the full player scrolls or the mobile viewport changes size.
  useEffect(() => {
    if (!playerOpen || !videoMode) {
      setVideoFrameRect(null);
      return;
    }
    let frame = 0;
    const updateRect = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = videoFrameRef.current?.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        setVideoFrameRect((old) =>
          old &&
          Math.abs(old.left - rect.left) < 0.5 &&
          Math.abs(old.top - rect.top) < 0.5 &&
          Math.abs(old.width - rect.width) < 0.5 &&
          Math.abs(old.height - rect.height) < 0.5
            ? old
            : { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        );
      });
    };
    updateRect();
    window.addEventListener("resize", updateRect);
    document.addEventListener("scroll", updateRect, true);
    window.visualViewport?.addEventListener("resize", updateRect);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateRect);
      document.removeEventListener("scroll", updateRect, true);
      window.visualViewport?.removeEventListener("resize", updateRect);
    };
  }, [playerOpen, videoMode, current?.id]);

  useEffect(() => {
    if (videoMode && (!current || current.source !== "online" || !current.videoId)) {
      videoModeRef.current = false;
      videoFrameTrackRef.current = null;
      setVideoMode(false);
      setEmbedSrc(null);
      return;
    }
    if (!videoMode || !current?.videoId || videoFrameTrackRef.current === current.id) return;
    // The audio queue may advance while video mode is active. Load the new
    // song in the video layer without replacing the native audio element.
    videoFrameTrackRef.current = current.id;
    const audio = audioRef.current;
    const startAt = audio && !audio.paused ? audio.currentTime : 0;
    embedStateRef.current = -1;
    embedTimeRef.current = startAt;
    lastVideoSyncAtRef.current = 0;
    setEmbedSrc(`https://www.youtube.com/embed/${current.videoId}?enablejsapi=1&autoplay=${audio && !audio.paused ? 1 : 0}&controls=0&mute=1&start=${Math.floor(startAt)}&origin=${encodeURIComponent(window.location.origin)}&playsinline=1&modestbranding=1&rel=0`);
  }, [videoMode, current?.id, current?.source, current?.videoId]);

  const [dynamicColor, setDynamicColor] = useState<string | null>(null);
  const playIntentRef = useRef(false);
  const resumePlaybackInFlightRef = useRef(false);
  const fallbackTriedRef = useRef(false);
  // Recovery depth for the current track (0 = first fallback). Bounded so a
  // permanently broken track can't cycle proxy→mirror→proxy forever.
  const fallbackStageRef = useRef(0);
  const embedModeRef = useRef(false);
  const embedStateRef = useRef(-1);
  const embedTimeRef = useRef(0);
  const lastVideoSyncAtRef = useRef(0);
  const embedTriedRef = useRef(false);
  const embedIframeRef = useRef<HTMLIFrameElement | null>(null);
  // Track changes handled inside the existing YouTube iframe must not let the
  // normal audio-source effect tear that iframe down and recreate it.
  const embedTransitionTrackRef = useRef<string | null>(null);
  const embedPollRef = useRef<number | null>(null);
  const embedPlaybackRetryRef = useRef<number | null>(null);
  const audioPlaybackRetryRef = useRef<number | null>(null);
  const embedWatchdogRef = useRef<number | null>(null);
  const mirrorRacingRef = useRef(false);
  const [playbackHelp, setPlaybackHelp] = useState(false);
  // Video IDs that already failed to embed for the current track (the
  // original upload + any alternates we tried). Reset on track change.
  const embedAltsRef = useRef<Set<string>>(new Set());
  const volumeRef = useRef(volume); volumeRef.current = volume;
  const mutedRef = useRef(muted); mutedRef.current = muted;
  const speedRef = useRef(speed); speedRef.current = speed;
  const qualityRef = useRef(settings.quality); qualityRef.current = settings.quality;
  const resolveErrorRef = useRef<string | null>(null);
  const consecErrorsRef = useRef(0);
  const origQueueRef = useRef<Track[] | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const mediaSourceRef = useRef<AudioNode | null>(null);
  const mediaSourceElementRef = useRef<HTMLAudioElement | null>(null);
  const mediaElementSourcesRef = useRef<WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>>(new WeakMap());
  // Mobile audio always stays on the native HTMLMediaElement output. Its
  // captureStream is used only as a read-only tap for the visualizer. Desktop
  // can safely route the media element through Web Audio.
  const mediaSourceKindRef = useRef<"capture" | "element" | null>(null);
  // Zero-gain analyser output used only for the mobile captureStream tap.
  const visualizerGainRef = useRef<GainNode | null>(null);
  // Mobile capture streams can replace their audio track after a media element
  // changes source. Keep the stream and reconnect the analyser to the newest
  // live track instead of retaining a stale track until a page reload.
  const mobileCaptureStreamRef = useRef<MediaStream | null>(null);
  const mobileCaptureTrackIdRef = useRef<string | null>(null);
  const mobileCaptureStreamCleanupRef = useRef<(() => void) | null>(null);
  const mobileCaptureTrackCleanupRef = useRef<(() => void) | null>(null);
  const ensureAnalyserRef = useRef<() => void>(() => {});
  // Latest next-track preloader, callable from the embed message listener that
  // is bound once (stale closures otherwise).
  const preloadNextRef = useRef<() => void>(() => {});
  const recoverAnalyserRef = useRef<() => void>(() => {});
  const embedAudioRecoveryRef = useRef<string | null>(null);
  // Last time the draw-loop watchdog rebuilt the analyser graph, so a
  // genuinely silent intro/outro can't trigger rebuild churn.
  const visualizerRecoverAtRef = useRef(0);
  // Single pending retry for "capture stream has no live track yet".
  const captureRetryTimerRef = useRef<number | null>(null);
  // Next-track preload (instant skip/transition): id of the track already
  // seeded into the throwaway preload element, and that element itself.
  const preloadedNextIdRef = useRef<string | null>(null);
  // Timer for the pre-roll handoff: swaps a prepared deck in a fraction of a
  // second before the media element would report "ended".
  const preRollTimerRef = useRef<number | null>(null);
  // Opt-in transition timing (?perf=1 or localStorage.smPerf = "1"): prints
  // "track switch → sound: Nms" so a slow handoff can be attributed instead
  // of guessed at.
  const switchStartedAtRef = useRef(0);
  const switchTriggerRef = useRef("tap");
  // Preload attempts that failed ('quality:videoId' -> attempts). A failed
  // preload used to be final, so the transition fell back to a cold resolve;
  // these are retried while the current song is still playing.
  const preloadRetryRef = useRef<Map<string, number>>(new Map());
  // Videos whose /api/audio stream failed in this tab. The proxy resolves from
  // the function's IP, which YouTube refuses for some videos; those must go
  // straight to a browser-resolved CDN URL instead of being retried.
  const proxyFailedRef = useRef<Set<string>>(new Set());
  // Once two separate videos have been refused by the proxy, stop offering it
  // as the preload source: resolving in the background is cheap, but a failed
  // preload costs the whole transition.
  const proxySuspectRef = useRef(false);
  const [perfLines, setPerfLines] = useState<string[]>([]);
  const perfDebug = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).has("perf")
        || window.localStorage.getItem("smPerf") === "1";
    } catch { return false; }
  }, []);
  // On-screen transition timeline (`?perf=1`): readable straight off a screen
  // recording, unlike a console that is awkward to reach on a phone.
  const pushPerf = (line: string) => {
    if (!perfDebug) return;
    setPerfLines((lines) => [...lines.slice(-6), line]);
  };
  // The /api/audio proxy resolves from the function's IP, which YouTube refuses
  // for some videos. Remember that per video (and, after two videos, for the
  // whole tab) so preloads and plays stop spending a request on it.
  const markProxyRefused = (videoId?: string) => {
    if (!videoId) return;
    proxyFailedRef.current.add(videoId);
    if (!proxySuspectRef.current && proxyFailedRef.current.size >= 2) proxySuspectRef.current = true;
    pushPerf(`proxy refused ${videoId.slice(0, 6)}… → direct`);
  };
  // Preloads give up on the proxy after two refusals when speed is the goal.
  // With the visualiser on it stays in play: a same-origin stream is the only
  // audio the analyser can read for certain, so only a per-video refusal (not
  // a tab-wide suspicion) may skip it.
  const proxyUsable = useCallback((videoId?: string) =>
    !!videoId
    && !proxyFailedRef.current.has(videoId)
    && (settings.visualizer || !proxySuspectRef.current), [settings.visualizer]);
  const proxyRefusedFor = (videoId?: string) =>
    !!videoId && proxyFailedRef.current.has(videoId);
  // Keep likely first-play choices in the two inactive, mounted audio decks.
  // Selecting a prepared song promotes that exact element instead of issuing
  // a second request and discarding its existing media buffer.
  const playbackPreloadAudioRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  // Track/quality pairs warmed on pointer intent or as the queue advances.
  // A short TTL avoids stale session entries while keeping repeat clicks fast.
  const warmedStreamAtRef = useRef<Map<string, number>>(new Map());
  const autoNextCacheRef = useRef<Map<string, Promise<Track[]>>>(new Map());
  const autoNextItemsRef = useRef<Map<string, Track[]>>(new Map());
  const directCorsAttemptRef = useRef(false);
  const directNoCorsTriedRef = useRef(false);
  const directAudioUrlRef = useRef<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const visualizerPipWindowRef = useRef<Window | null>(null);
  const visualizerPipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const visualizerPipTitleRef = useRef<HTMLElement | null>(null);
  const visualizerPipArtistRef = useRef<HTMLElement | null>(null);
  const visualizerPipStatusRef = useRef<HTMLElement | null>(null);
  const visualizerPipLyricsStatusRef = useRef<HTMLElement | null>(null);
  const visualizerPipPreviousLyricRef = useRef<HTMLElement | null>(null);
  const visualizerPipCurrentLyricRef = useRef<HTMLElement | null>(null);
  const visualizerPipNextLyricRef = useRef<HTMLElement | null>(null);
  const visualizerPipPlayButtonRef = useRef<HTMLButtonElement | null>(null);
  const visualizerPipVolumeRef = useRef<HTMLInputElement | null>(null);
  const visualizerPipMuteButtonRef = useRef<HTMLButtonElement | null>(null);
  const visualizerPipVolumeLabelRef = useRef<HTMLElement | null>(null);
  const visualizerPipSeekRef = useRef<HTMLInputElement | null>(null);
  const visualizerPipElapsedRef = useRef<HTMLElement | null>(null);
  const visualizerPipDurationRef = useRef<HTMLElement | null>(null);
  const togglePlayRef = useRef<() => void>(() => {});
  const dragIdxRef = useRef<number | null>(null);
  const defaultSleepAppliedRef = useRef(false);
  const lastProgressUiAtRef = useRef(0);
  const setPlaybackUi = useCallback((playing: boolean) => {
    // NOTE: do not kill the retry interval here. A single play() rejection
    // used to call setPlaybackUi(false), which cleared playIntentRef and
    // stopped retryAudioPlayback for good — the song then stayed paused
    // until the user tapped Play many times, and the analyser (which is
    // only built while play intent is on) stayed flat until a refresh.
    // The retry loop already self-clears on its next tick when intent is
    // off, so a deliberate pause still stops it within 500ms.
    playIntentRef.current = playing;
    try {
      if ("mediaSession" in navigator) {
        navigator.mediaSession.playbackState = playing ? "playing" : "paused";
      }
    } catch { /* Media Session is optional */ }
    setIsPlaying(playing);
  }, []);
  const retryAudioPlayback = useCallback((trackId: string) => {
    if (audioPlaybackRetryRef.current != null) window.clearInterval(audioPlaybackRetryRef.current);
    let attempts = 0;
    const retry = () => {
      const audio = audioRef.current;
      if (!audio || currentRef.current?.id !== trackId || !playIntentRef.current || embedModeRef.current) {
        if (audioPlaybackRetryRef.current != null) window.clearInterval(audioPlaybackRetryRef.current);
        audioPlaybackRetryRef.current = null;
        return;
      }
      if (!audio.paused && !audio.ended) {
        if (audioPlaybackRetryRef.current != null) window.clearInterval(audioPlaybackRetryRef.current);
        audioPlaybackRetryRef.current = null;
        return;
      }
      // While the server is still resolving/streaming the first bytes
      // (cold Vercel start can take many seconds), calling play() every
      // 500ms just churns AbortError rejections and can abort the load
      // in some browsers. Wait for data instead — canplay/playing events
      // and onPlaying start the song; this loop only needs to act once
      // the element has something to play or has failed. These waits run
      // BEFORE the attempt counter so a slow-but-healthy load doesn't
      // burn the retry budget while it's still in flight.
      const NETWORK_LOADING = 2; // HTMLMediaElement.NETWORK_LOADING
      if (audio.networkState === NETWORK_LOADING && audio.readyState < 2 && !audio.error) return;
      if (audio.error) return; // onError fallback owns source replacement
      if (attempts++ >= 40) {
        if (audioPlaybackRetryRef.current != null) window.clearInterval(audioPlaybackRetryRef.current);
        audioPlaybackRetryRef.current = null;
        setIsPlaying(false);
        return;
      }
      void audio.play().catch(() => {
        // Keep intent + UI alive across rejections (AbortError from a
        // racing load(), NotAllowedError before activation, etc.).
        // Flipping the icon to Play here made users tap repeatedly and
        // each tap aborted the previous attempt. The loop retries.
      });
    };
    audioPlaybackRetryRef.current = window.setInterval(retry, 500);
  }, []);

  // Boot the playback functions once, off the critical path: a cold Vercel
  // start is the largest single delay on the first (and next) song, and it
  // costs nothing to pay it while the user is still browsing.
  useEffect(() => { warmPlaybackBackend(); }, []);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: light)");
    if (!media) return;
    const update = () => setSystemTheme(media.matches ? "Light" : "Dark");
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  /* ---------- persisted state ---------- */
  useEffect(() => { save("sm_settings", settings); setCustomResolver(settings.resolverUrl); }, [settings]);
  useEffect(() => { save("sm_favs", favs.map(sanitizeTrack)); }, [favs]);
  useEffect(() => { save("sm_playlists", playlists.map((p) => ({ ...p, tracks: p.tracks.map(sanitizeTrack) }))); }, [playlists]);
  useEffect(() => { save("sm_history", history.slice(0, 200).map((h) => ({ ...h, track: sanitizeTrack(h.track) }))); }, [history]);
  useEffect(() => { save("sm_volume", volume); if (audioRef.current) { audioRef.current.volume = volume; } if (embedModeRef.current) embedSend("setVolume", [Math.round((mutedRef.current ? 0 : volume) * 100)]); }, [volume]);

  const accent = settings.dynamicAlbum && dynamicColor ? dynamicColor : (PRESETS[settings.preset] || PRESETS.Ocean);
  const lightTheme = themeMode === "Light";
  const rootStyle = {
    "--accent": accent,
    "--accent-soft": rgba(accent, 0.16),
    "--accent-rgb": accent.replace("#", "").match(/.{2}/g)?.map((x) => parseInt(x, 16)).join(",") || "111,168,255",
    "--bg": lightTheme ? "#f4f5f9" : settings.amoled ? "#000000" : "#0a0a13",
    "--surface": lightTheme ? "#ffffff" : "#13131b",
    "--surface-2": lightTheme ? "#eff0f5" : "#1b1b25",
    "--surface-3": lightTheme ? "#e5e7ef" : "#232330",
    "--text": lightTheme ? "#171923" : "#f2f1f8",
    "--text-dim": lightTheme ? "#555969" : "#a7a5b8",
    "--text-faint": lightTheme ? "#777d8f" : "#6f6d82",
    "--line": lightTheme ? "rgba(18,24,40,.12)" : "rgba(255,255,255,.08)",
    "--font-scale": settings.density === "Compact" ? 0.92 : settings.density === "Large" ? 1.1 : 1,
  } as React.CSSProperties;

  /* ---------- helpers ---------- */
  const resolveLocal = useCallback((t: Track, locals: Track[] = localTracks): Track => {
    if (t.source !== "local") return t;
    const found = locals.find((l) => l.localId === t.localId) || locals.find((l) => l.id === t.id);
    return found ? { ...t, localUrl: found.localUrl, thumbnail: found.thumbnail || t.thumbnail, duration: t.duration || found.duration } : t;
  }, [localTracks]);

  const isFav = useCallback((t: Track) => favs.some((f) => f.id === t.id), [favs]);
  const toggleFav = useCallback((t: Track) => {
    setFavs((prev) => {
      if (prev.some((f) => f.id === t.id)) { showToast("Removed from Liked songs"); return prev.filter((f) => f.id === t.id ? false : true); }
      showToast("Added to Liked songs");
      return [{ ...t }, ...prev];
    });
  }, [showToast]);

  const recordHistory = useCallback((t: Track) => {
    setHistory((prev) => {
      const now = Date.now();
      if (prev[0] && prev[0].track.id === t.id && now - prev[0].playedAt < 10 * 60 * 1000) {
        const copy = [...prev];
        copy[0] = { ...copy[0], playedAt: now, plays: copy[0].plays + 1 };
        return copy;
      }
      return [{ track: sanitizeTrack(t), playedAt: now, plays: 1 }, ...prev.filter((h) => h.track.id !== t.id)].slice(0, 200);
    });
  }, []);

  // Reuse one MediaElementAudioSourceNode for the lifetime of the audio
  // element, and route it to either the analyser or speakers as the stream
  // origin changes. Browsers do not allow a second source node per element.

  // One AudioContext for the page. Created lazily (ideally inside a user
  // gesture via primeAudioAnalyser) and wired so a system interruption
  // (Android Chrome "interrupted", Safari focus loss, tab backgrounding)
  // is surfaced immediately instead of leaving a frozen, silent graph.
  const ensureAudioContext = useCallback((): AudioContext | null => {
    let ctx = audioCtxRef.current;
    if (ctx && ctx.state !== "closed") return ctx;
    if (ctx) {
      // A closed context's nodes are all dead. Previously this returned
      // null forever, so the visualizer could never come back without a
      // page refresh. Drop the dead graph and create a fresh context.
      audioCtxRef.current = null;
      analyserRef.current = null;
      mediaSourceRef.current = null;
      mediaSourceKindRef.current = null;
      visualizerGainRef.current = null;
      mediaSourceElementRef.current = null;
      mediaElementSourcesRef.current = new WeakMap();
      mobileCaptureStreamRef.current = null;
      mobileCaptureTrackIdRef.current = null;
    }
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return null;
    ctx = new Ctx({ latencyHint: "playback" }) as AudioContext;
    audioCtxRef.current = ctx;
    ctx.addEventListener?.("statechange", () => {
      if (!ctx) return;
      if (ctx.state === "running") {
        setVisualizerLive(!!analyserRef.current);
        // The graph may need rewiring after the browser froze it.
        if (playIntentRef.current) ensureAnalyserRef.current();
      } else if (ctx.state !== "closed") {
        setVisualizerLive(false);
        if (playIntentRef.current) void ctx.resume().catch(() => { /* retried on next gesture/visibility */ });
      }
    });
    return ctx;
  }, []);

  // Resume from ANY non-running state. Checking only "suspended" missed
  // Android Chrome's "interrupted" state, which left the analyser (and, on
  // desktop, the audible output routed through it) frozen until reload.
  const resumeAudioContext = useCallback((ctx: AudioContext | null = audioCtxRef.current): Promise<boolean> => {
    if (!ctx || ctx.state === "closed") return Promise.resolve(false);
    if (ctx.state === "running") return Promise.resolve(true);
    return ctx.resume().then(() => ctx.state === "running").catch(() => false);
  }, []);

  // Detach only the analyser graph. Capture-stream mode leaves the HTML audio
  // element on its native path; element-source mode reconnects directly to
  // speakers so disabling the visualiser never mutes playback.
  const detachAnalyser = useCallback(() => {
    try {
      const source = mediaSourceRef.current;
      const context = audioCtxRef.current;
      if (source && context) {
        source.disconnect();
        if (mediaSourceKindRef.current === "element") source.connect(context.destination);
      }
    } catch { /* keep playback available if WebAudio is unavailable */ }
    // Disconnect the old analyser too — otherwise every detach/reattach
    // cycle leaks a node that stays wired to the destination/silent gain.
    try { analyserRef.current?.disconnect(); } catch { /* already disconnected */ }
    analyserRef.current = null;
    visualizerSignalRef.current = false;
    lastVisualizerSignalAtRef.current = 0;
    setVisualizerSignal(false);
    setVisualizerLive(false);
  }, []);

  const resetMobileCapture = useCallback(() => {
    const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    if (!mobile) return;
    if (captureRetryTimerRef.current != null) {
      window.clearTimeout(captureRetryTimerRef.current);
      captureRetryTimerRef.current = null;
    }
    mobileCaptureTrackCleanupRef.current?.();
    mobileCaptureTrackCleanupRef.current = null;
    mobileCaptureStreamCleanupRef.current?.();
    mobileCaptureStreamCleanupRef.current = null;
    mobileCaptureStreamRef.current = null;
    mobileCaptureTrackIdRef.current = null;
    if (mediaSourceKindRef.current === "capture") {
      try { mediaSourceRef.current?.disconnect(); } catch { /* old capture track may already be ended */ }
      mediaSourceRef.current = null;
      mediaSourceKindRef.current = null;
      mediaSourceElementRef.current = null;
    }
    visualizerSignalRef.current = false;
    lastVisualizerSignalAtRef.current = 0;
    setVisualizerSignal(false);
    setVisualizerLive(false);
  }, []);

  const ensureAnalyser = useCallback(() => {
    const audio = audioRef.current;
    const diag = (text: string) => setVisualizerDiag(text);
    if (!audio) return diag("no audio element");
    // The YouTube iframe fallback owns the audio output; nothing in this
    // page can sample it, and building a graph here would only fight it.
    if (embedModeRef.current) return diag("youtube embed owns the audio");
    // Keep the media element on its native playback path until it is actually
    // playing. Building/rewiring Web Audio while buffering delays first sound.
    if (audio.paused || audio.ended) {
      setVisualizerLive(false);
      return diag("waiting for playback");
    }
    // The spectrum is only visible in the expanded player or floating player.
    // Do not create an audio graph while the user is listening in the mini player.
    if (!playerOpen && !visualizerPipOpen) {
      if (analyserRef.current) detachAnalyser();
      return diag("open the player to see the spectrum");
    }
    // Skip analyser creation and sampling when the visualizer is disabled.
    // Keep an existing desktop media-source output route alive so turning the
    // spectrum off never mutes the actual song.
    if (!settings.visualizer) {
      resetMobileCapture();
      if (analyserRef.current) detachAnalyser();
      return diag("visualiser off");
    }
    const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

    // Mobile browsers with media-element captureStream (Chrome/Android,
    // Firefox/Android) keep audio on the native path and tap a copy.
    // Safari — including iOS — has no captureStream, so those fall back to
    // routing the element through WebAudio like desktop instead of never
    // showing a visualizer at all.
    const mediaCapture = audio as HTMLAudioElement & {
      captureStream?: () => MediaStream;
      mozCaptureStream?: () => MediaStream;
      webkitCaptureStream?: () => MediaStream;
    };
    const captureFn = mobile
      ? mediaCapture.captureStream || mediaCapture.mozCaptureStream || mediaCapture.webkitCaptureStream
      : undefined;
    const captureMode = Boolean(captureFn);

    const srcUrl = audio.currentSrc || audio.src;
    const sameOrigin = !srcUrl || srcUrl.startsWith(window.location.origin) || srcUrl.startsWith("blob:");
    const corsReadable = audio.crossOrigin === "anonymous";
    // Element-source routing only yields samples for same-origin/blob or
    // CORS-enabled loads; anything else is tainted and reads as silence.
    if (!captureMode && !sameOrigin && !corsReadable) {
      detachAnalyser();
      let host = "this source";
      try { host = new URL(srcUrl, window.location.origin).host; } catch { /* opaque source */ }
      return setVisualizerDiag(`cannot read ${host} (no CORS) — the spectrum needs the proxy or a blob`);
    }

    try {
      const ctx = ensureAudioContext();
      if (!ctx) { setVisualizerLive(false); return; }

      let source = mediaSourceRef.current;
      if (captureMode) {
        // Keep one captured stream for this media resource. Android Chrome may
        // replace its audio track after load()/source changes; reconnect the
        // MediaStreamAudioSourceNode whenever the live track ID changes.
        let stream = mobileCaptureStreamRef.current;
        if (!stream || !stream.active) {
          mobileCaptureTrackCleanupRef.current?.();
          mobileCaptureTrackCleanupRef.current = null;
          mobileCaptureStreamCleanupRef.current?.();
          mobileCaptureStreamCleanupRef.current = null;
          try {
            if (!captureFn) {
              setVisualizerLive(false);
              return;
            }
            stream = captureFn.call(audio);
            mobileCaptureStreamRef.current = stream;
            const scheduleReconnect = () => {
              if (mobileCaptureStreamRef.current !== stream) return;
              window.setTimeout(() => {
                if (mobileCaptureStreamRef.current === stream) ensureAnalyserRef.current();
              }, 0);
            };
            stream.addEventListener("addtrack", scheduleReconnect);
            stream.addEventListener("removetrack", scheduleReconnect);
            stream.addEventListener("inactive", scheduleReconnect);
            mobileCaptureStreamCleanupRef.current = () => {
              stream?.removeEventListener("addtrack", scheduleReconnect);
              stream?.removeEventListener("removetrack", scheduleReconnect);
              stream?.removeEventListener("inactive", scheduleReconnect);
            };
          } catch {
            // Keep native mobile playback untouched if stream capture is unavailable.
            setVisualizerLive(false);
            return;
          }
        }

        const liveTracks = stream.getAudioTracks().filter((track) => track.readyState === "live");
        const liveTrack = liveTracks[liveTracks.length - 1];
        if (!liveTrack) {
          // No track yet (element still loading, or this stream object went
          // stale). Drop it so the next attempt captures a fresh stream
          // instead of re-checking a dead one forever, and retry shortly —
          // previously this just returned and the visualizer stayed flat
          // until the next track or a page reload.
          mobileCaptureTrackCleanupRef.current?.();
          mobileCaptureTrackCleanupRef.current = null;
          mobileCaptureStreamCleanupRef.current?.();
          mobileCaptureStreamCleanupRef.current = null;
          mobileCaptureStreamRef.current = null;
          mobileCaptureTrackIdRef.current = null;
          visualizerSignalRef.current = false;
          lastVisualizerSignalAtRef.current = 0;
          setVisualizerSignal(false);
          setVisualizerLive(false);
          if (captureRetryTimerRef.current == null && (audio.currentSrc || audio.src)) {
            captureRetryTimerRef.current = window.setTimeout(() => {
              captureRetryTimerRef.current = null;
              ensureAnalyserRef.current();
            }, 200);
          }
          return;
        }

        const needsReconnect =
          !source ||
          mediaSourceKindRef.current !== "capture" ||
          mobileCaptureTrackIdRef.current !== liveTrack.id;
        if (needsReconnect) {
          try { source?.disconnect(); } catch { /* replaced or ended source */ }
          source = ctx.createMediaStreamSource(stream);
          mediaSourceRef.current = source;
          mediaSourceKindRef.current = "capture";
          mobileCaptureTrackIdRef.current = liveTrack.id;

          // A track can stay "live" while Chrome marks it muted after a
          // source switch or background/foreground transition. Re-capture
          // the media element instead of leaving the analyser attached to a
          // silent track until the next page reload.
          mobileCaptureTrackCleanupRef.current?.();
          const recoverCaptureTrack = () => {
            if (mobileCaptureStreamRef.current !== stream) return;
            if (liveTrack.readyState === "live" && !liveTrack.muted) {
              window.setTimeout(() => {
                if (mobileCaptureStreamRef.current === stream) ensureAnalyserRef.current();
              }, 0);
              return;
            }
            visualizerSignalRef.current = false;
            lastVisualizerSignalAtRef.current = 0;
            setVisualizerSignal(false);
            setVisualizerLive(false);
            if (!playIntentRef.current || captureRetryTimerRef.current != null) return;
            captureRetryTimerRef.current = window.setTimeout(() => {
              captureRetryTimerRef.current = null;
              if (mobileCaptureStreamRef.current !== stream) return;
              resetMobileCapture();
              ensureAnalyserRef.current();
            }, 750);
          };
          liveTrack.addEventListener("mute", recoverCaptureTrack);
          liveTrack.addEventListener("unmute", recoverCaptureTrack);
          liveTrack.addEventListener("ended", recoverCaptureTrack);
          mobileCaptureTrackCleanupRef.current = () => {
            liveTrack.removeEventListener("mute", recoverCaptureTrack);
            liveTrack.removeEventListener("unmute", recoverCaptureTrack);
            liveTrack.removeEventListener("ended", recoverCaptureTrack);
          };
        }
      } else {
        if (mediaSourceKindRef.current === "capture") {
          try { source?.disconnect(); } catch { /* replaced capture source */ }
          source = null;
          mediaSourceRef.current = null;
          mediaSourceKindRef.current = null;
          mediaSourceElementRef.current = null;
        }
        // A prepared deck becomes the active media element on a song tap.
        // Keep one MediaElementAudioSourceNode per deck (the browser forbids
        // creating a second node for the same element) and reconnect only the
        // newly active deck to the existing analyser.
        if (mediaSourceElementRef.current !== audio) {
          try { source?.disconnect(); } catch { /* previous deck is inactive */ }
          source = null;
          mediaSourceRef.current = null;
          mediaSourceKindRef.current = null;
        }
        if (!source || mediaSourceKindRef.current !== "element") {
          try {
            source = mediaElementSourcesRef.current.get(audio) || ctx.createMediaElementSource(audio);
            mediaElementSourcesRef.current.set(audio, source as MediaElementAudioSourceNode);
          } catch {
            setVisualizerLive(false);
            return;
          }
          mediaSourceRef.current = source;
          mediaSourceKindRef.current = "element";
          mediaSourceElementRef.current = audio;
        }
      }

      let analyser = analyserRef.current;
      if (!analyser) {
        analyser = ctx.createAnalyser();
        analyser.fftSize = 4096;
        analyser.smoothingTimeConstant = 0.48;
        analyser.minDecibels = -92;
        analyser.maxDecibels = -20;
        analyserRef.current = analyser;
      }

      // Rewire deterministically on EVERY call instead of only when we
      // believe something changed. disconnect()+connect() inside the same
      // synchronous task is atomic for the render quantum (no audible
      // gap), and it repairs any edge dropped by a detach/reset/track
      // replacement — previously an existing-but-disconnected graph was
      // never reconnected because "nothing changed" on our side.
      try { analyser.disconnect(); } catch { /* fresh analyser */ }
      if (mediaSourceKindRef.current === "capture") {
        // The captured stream is analysed silently; the real audio element
        // remains on Android's native output path for reliable background play.
        let silentGain = visualizerGainRef.current;
        if (!silentGain) {
          silentGain = ctx.createGain();
          silentGain.gain.value = 0;
          silentGain.connect(ctx.destination);
          visualizerGainRef.current = silentGain;
        }
        analyser.connect(silentGain);
      } else {
        // Element-source audio reaches the speakers through the analyser.
        analyser.connect(ctx.destination);
      }

      if (source && analyser) {
        try { source.disconnect(); } catch { /* fresh source has no prior edge */ }
        source.connect(analyser);
      }

      const activeContext = ctx;
      const srcKind = captureMode ? "captured stream"
        : srcUrl.startsWith("blob:") ? "blob"
        : sameOrigin ? "proxy"
        : "cdn (cors)";
      diag(`analyser on ${srcKind}`);
      void resumeAudioContext(activeContext).then(
        (running) => {
          setVisualizerLive(running && analyserRef.current === analyser);
          if (!running) setVisualizerDiag("audio graph suspended — tap the page");
        },
        () => setVisualizerLive(false)
      );
    } catch {
      setVisualizerLive(false);
    }
  }, [detachAnalyser, ensureAudioContext, resumeAudioContext, resetMobileCapture, playerOpen, settings.visualizer, visualizerPipOpen]);
  ensureAnalyserRef.current = ensureAnalyser;

  // Last-resort recovery used by the draw-loop watchdog: resume a frozen
  // context, or tear the whole source→analyser graph down and rebuild it
  // (fresh capture stream on mobile, fresh analyser everywhere). Throttled
  // so a legitimately silent passage can't cause rebuild churn.
  const recoverAnalyser = useCallback(() => {
    const now = performance.now();
    if (visualizerRecoverAtRef.current > 0 && now - visualizerRecoverAtRef.current < 6000) return;
    visualizerRecoverAtRef.current = now;
    if (embedModeRef.current) return;
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state !== "running" && ctx.state !== "closed") {
      void resumeAudioContext(ctx);
      // Fall through and rebuild too: a suspended context alone doesn't
      // explain a silent graph (dropped edge / stale capture track), and
      // resume-only recovery left the visualizer flat until reload when
      // resume() needed a user gesture the watchdog doesn't have.
    }
    detachAnalyser();
    resetMobileCapture();
    ensureAnalyserRef.current();
  }, [detachAnalyser, resetMobileCapture, resumeAudioContext]);
  recoverAnalyserRef.current = recoverAnalyser;

  // Prime AudioContext inside the user's original play gesture. Mobile audio
  // remains native; the analyser connects only to the captured media stream.
  const primeAudioAnalyser = useCallback(() => {
    if (!settings.visualizer || (!playerOpen && !visualizerPipOpen)) return;
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      // Unlock the context during the original gesture, but defer source and
      // analyser wiring until the media element emits its real "playing" event.
      void resumeAudioContext(ctx).then((running) => {
        if (!running) setVisualizerLive(false);
      });
    } catch {
      setVisualizerLive(false);
    }
  }, [ensureAudioContext, resumeAudioContext, settings.visualizer, playerOpen, visualizerPipOpen]);

  // Promote a prepared audio element instead of copying its URL into a
  // different element. This preserves the request and its buffered bytes
  // from the moment the user browses/touches a song row.
  const selectAudioDeckForTrack = useCallback((track: Track): { audio: HTMLAudioElement; preloaded: boolean } | null => {
    const cache = playbackPreloadAudioRef.current;
    const key = track.source === "online" && track.videoId ? qualityRef.current + ":" + track.videoId : null;
    let audio = key ? cache.get(key) || null : null;
    let preloaded = false;
    if (audio && key) {
      preloaded = audio.dataset.smPreloadKey === key && !!(audio.currentSrc || audio.src) && !audio.error;
      cache.delete(key);
      delete audio.dataset.smPreloadKey;
      if (!preloaded) audio = null;
    }

    const previous = audioRef.current;
    if (!audio) {
      const reserved = new Set(cache.values());
      const decks = [primaryAudioRef.current, secondaryAudioRef.current, tertiaryAudioRef.current];
      audio = decks.find((deck): deck is HTMLAudioElement => !!deck && deck !== previous && !reserved.has(deck)) || null;
      // All inactive decks may already be preparing other songs. Reclaim the
      // oldest one rather than making this tap wait for a fresh resolver.
      if (!audio && cache.size) {
        const oldest = cache.entries().next().value as [string, HTMLAudioElement] | undefined;
        if (oldest) { cache.delete(oldest[0]); audio = oldest[1]; }
      }
      if (!audio) audio = previous;
    }
    if (!audio) return null;

    for (const [cachedKey, cachedAudio] of cache.entries()) {
      if (cachedAudio === audio) cache.delete(cachedKey);
    }
    if (previous && previous !== audio) {
      previous.pause();
      // Mobile captureStream belongs to the old element and must be rebuilt
      // against the promoted deck. Desktop element sources are rewired by
      // ensureAnalyser using the per-deck MediaElementAudioSourceNode cache.
      resetMobileCapture();
    }
    audioRef.current = audio;
    audio.volume = volumeRef.current;
    audio.muted = mutedRef.current;
    audio.playbackRate = speedRef.current;
    if (preloaded) {
      // Keep the deck's existing load mode: a direct CDN preload has no
      // crossOrigin attribute, and changing it now would fight that load.
      audio.preload = "auto";
      audio.dataset.smActiveTrackId = track.id;
    } else {
      audio.crossOrigin = "anonymous";
      audio.pause();
      delete audio.dataset.smPreloadKey;
      audio.dataset.smActiveTrackId = track.id;
    }
    // A fully downloaded blob beats even a warm deck: zero network on the
    // switch, and same-origin so the analyser keeps working. Only used when
    // the deck has no playable data of its own yet.
    // readyState only describes the deck's *current* content, so it is only
    // meaningful when that content is this track's preload.
    const deckReady = preloaded && audio.readyState >= 3;
    if (track.videoId && !deckReady) {
      const blobUrl = getPreloadedBlob(track.videoId, qualityRef.current);
      if (blobUrl) {
        takePreloadedBlob(track.videoId, qualityRef.current);
        audio.pause();
        audio.crossOrigin = "anonymous";
        audio.preload = "auto";
        audio.src = blobUrl;
        audio.load();
        preloaded = true;
        audio.dataset.smActiveTrackId = track.id;
      }
    } else if (track.videoId) {
      // The deck already holds this track's bytes, so the spare download is
      // dead weight — release it instead of keeping a copy in memory.
      discardPreloadedBlob(track.videoId, qualityRef.current);
    }
    return { audio, preloaded };
  }, [resetMobileCapture]);

  // Instant-playback source for a track: a cached direct CDN URL plays
  // straight from the browser with no Vercel hop; otherwise the same-origin
  // proxy is used (warm server cache after a prefetch, cold resolve on miss).
  // Raw googlevideo URLs send no CORS headers, so direct playback skips
  // CORS for instant music (analyser goes flat) instead of paying a failed
  // CORS load first. Proxy playback keeps CORS (same-origin, analyser works).
  // A media element that has ever been routed through Web Audio outputs
  // silence for non-CORS media, so such decks must stay on the CORS-enabled
  // proxy instead of playing a raw CDN URL.
  const deckIsWebAudioRouted = useCallback((audio: HTMLAudioElement | null | undefined) =>
    !!audio && mediaElementSourcesRef.current.has(audio), []);

  const sourceUrlForTrack = useCallback((track: Track, audio?: HTMLAudioElement | null): { url: string | null; direct: boolean; cors: boolean } => {
    if (track.source === "local") return { url: track.localUrl || null, direct: false, cors: true };
    const proxy = { url: track.videoId ? `/api/audio?videoId=${encodeURIComponent(track.videoId)}&quality=${qualityRef.current}` : null, direct: false, cors: true };
    if (!track.videoId) return proxy;
    const cached = getCachedStreamUrl(track.videoId, qualityRef.current);
    if (!cached?.direct) return proxy;
    // A tainted CDN URL plays but the analyser reads silence from it. While the
    // same-origin proxy is still considered usable, prefer it so the visualiser
    // keeps working; once it has been refused twice this tab, take the fast
    // direct URL instead (the spectrum is then reported as limited).
    if (!cached.cors && (deckIsWebAudioRouted(audio) || (settings.visualizer && !proxyRefusedFor(track.videoId)))) return proxy;
    return { url: cached.url, direct: true, cors: cached.cors };
  }, [deckIsWebAudioRouted, settings.visualizer]);

  // Cold tap: the proxy request above is already loading, but a cold server
  // resolve can take many seconds. Resolve in parallel and, if a direct CDN
  // URL arrives before real audio exists, swap to it so the song starts
  // immediately (no proxy hop). A warm/playing proxy load is never disturbed.
  const upgradeToDirectSource = useCallback((track: Track, audio: HTMLAudioElement) => {
    if (embedModeRef.current || track.source !== "online" || !track.videoId) return;
    const cachedSource = getCachedStreamUrl(track.videoId, qualityRef.current);
    if (cachedSource?.direct && (cachedSource.cors || !settings.visualizer)) return;
    const token = playbackGenerationRef.current;
    const videoId = track.videoId;
    // A cached server entry resolves to itself instantly, so the plain
    // prefetch would never produce a direct URL. When the proxy is known to
    // fail for this video (or the prefetch hands back the proxy entry), force a
    // real browser resolve instead of waiting for the error ladder.
    const resolve = (async () => {
      if (proxyUsable(videoId)) {
        const prefetched = await prefetchStreamUrl(videoId, qualityRef.current, { urgent: true }).catch(() => null);
        if (prefetched?.direct && (prefetched.cors || !settings.visualizer)) return prefetched;
      }
      // Analysable first so the visualiser keeps working, tainted second so the
      // song still starts.
      const analysed = await resolveDirectNow(videoId, qualityRef.current, { requireCors: settings.visualizer })
        .catch(() => null);
      if (analysed?.direct) return analysed;
      // Keep the active same-origin proxy in place while it is still usable.
      // Swapping it for a no-CORS CDN URL makes HTML audio continue but blocks
      // Web Audio from reading the signal, leaving the visualizer permanently flat.
      // A no-CORS direct fallback is only valid after this video's proxy failed,
      // or when the user disabled the visualizer.
      if (settings.visualizer && proxyUsable(videoId)) return null;
      return resolveDirectNow(videoId, qualityRef.current).catch(() => null);
    })();
    void resolve.then((entry) => {
      if (!entry?.direct) return;
      if (token !== playbackGenerationRef.current || currentRef.current?.id !== track.id) return;
      if (!entry.cors && deckIsWebAudioRouted(audio)) return;
      if (audio.src === entry.url) return;

      const activeTrack = audio === audioRef.current && currentRef.current?.id === track.id;
      const activeSrc = audio.currentSrc || audio.src || "";
      const activeSourceIsUnreadable = !!activeSrc
        && !activeSrc.startsWith(window.location.origin)
        && !activeSrc.startsWith("blob:")
        && audio.crossOrigin !== "anonymous";
      const promotePlayingSource = !!entry.cors && activeTrack && activeSourceIsUnreadable;

      // Keep the fast no-CORS source for instant first sound. If it is already
      // playing, however, promote it to the CORS-readable mirror once one is
      // found, preserving the current position so the spectrum can start
      // sampling the real audio instead of staying flat for the whole track.
      if ((audio.readyState > 0 || audio.currentTime > 0) && !promotePlayingSource) return;
      directAudioUrlRef.current = entry.url;
      directCorsAttemptRef.current = entry.cors;
      directNoCorsTriedRef.current = !entry.cors;
      if (promotePlayingSource) {
        const resumeAt = audio.currentTime;
        const shouldResume = !audio.paused && playIntentRef.current;
        audio.crossOrigin = "anonymous";
        audio.addEventListener("loadedmetadata", () => {
          if (token !== playbackGenerationRef.current || currentRef.current?.id !== track.id || audio !== audioRef.current) return;
          if (resumeAt > 0 && Number.isFinite(audio.duration) && resumeAt < audio.duration) {
            try { audio.currentTime = resumeAt; } catch { /* seek may not be ready yet */ }
          }
          if (shouldResume && playIntentRef.current) {
            void audio.play().catch(() => {
              if (token === playbackGenerationRef.current && currentRef.current?.id === track.id) retryAudioPlayback(track.id);
            });
          }
        }, { once: true });
        audio.src = entry.url;
        audio.load();
        if (track.videoId) armEmbedWatchdog(track.videoId);
        return;
      }
      if (entry.cors) audio.crossOrigin = "anonymous";
      else audio.removeAttribute("crossorigin");
      audio.src = entry.url;
      audio.load();
      if (playIntentRef.current) audio.play().catch(() => { /* retry loop owns failures */ });
    }).catch(() => null);
  }, [deckIsWebAudioRouted, proxyUsable, retryAudioPlayback, settings.visualizer]);

  // Is the audio path already prepared for this track (a downloaded blob, or a
  // deck that can start immediately)? Used to break out of the YouTube-iframe
  // fallback, which costs 5-8s per track change.
  const preparedAudioFor = useCallback((track: Track): boolean => {
    if (track.source !== "online" || !track.videoId) return false;
    if (getPreloadedBlob(track.videoId, qualityRef.current)) return true;
    const key = qualityRef.current + ":" + track.videoId;
    const deck = playbackPreloadAudioRef.current.get(key);
    return !!deck && deck.dataset.smPreloadKey === key && !deck.error && deck.readyState >= 3;
  }, []);

  const primeTrackAudio = useCallback((track: Track, eagerBytes = false): boolean => {
    // Deliberately allowed while the YouTube embed owns playback: preparing the
    // next track is what lets the player leave that slow path again.
    if (track.source !== "online" || !track.videoId || track.id === currentRef.current?.id) return false;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (connection?.saveData || connection?.effectiveType === "slow-2g" || connection?.effectiveType === "2g") return false;
    const key = qualityRef.current + ":" + track.videoId;
    // This video's proxy stream already failed in this tab: buffering it again
    // would fail the same way. Resolve the browser-usable URL first, then prime
    // from that (this is what makes the next transition a deck swap again).
    if (!getCachedStreamUrl(track.videoId, qualityRef.current)?.direct && !proxyUsable(track.videoId)) {
      const videoId = track.videoId;
      void resolveDirectNow(videoId, qualityRef.current, { requireCors: settings.visualizer }).then((entry) => {
        if (!entry?.direct) {
          // Nothing analysable for this video: the play path still starts it
          // fast, and retrying would only repeat the same refusal.
          pushPerf(`no analysable source ${videoId.slice(0, 6)}…`);
          return;
        }
        warmedStreamAtRef.current.delete(key);
        if (currentRef.current?.id === track.id) return;
        primeTrackAudio(track, eagerBytes);
      }).catch(() => schedulePreloadRetry(key));
      return false;
    }
    const cache = playbackPreloadAudioRef.current;
    if (cache.has(key)) return true;
    const active = audioRef.current;
    const reserved = new Set(cache.values());
    const decks = [primaryAudioRef.current, secondaryAudioRef.current, tertiaryAudioRef.current];
    // Never evict an in-flight preload to warm another song: eviction aborts
    // the evicted track's resolve and thrashes when the user hovers quickly.
    // When both decks are busy, URL-only prefetch (warmTrackStream) still
    // warms the cache, so the tap stays fast without aborting anything.
    const preloader = decks.find((deck): deck is HTMLAudioElement => !!deck && deck !== active && !reserved.has(deck)) || null;
    if (!preloader) return false;
    preloader.pause();
    preloader.removeAttribute("src");
    preloader.load();
    preloader.preload = "auto";
    const cached = getCachedStreamUrl(track.videoId, qualityRef.current);
    // Never buffer a raw CDN URL into a deck that Web Audio already owns —
    // that deck would play silence. Such decks keep the CORS proxy.
    const useDirect = !!cached?.direct && (cached.cors || !settings.visualizer);
    if (useDirect && cached && !cached.cors) preloader.removeAttribute("crossorigin");
    else preloader.crossOrigin = "anonymous";
    preloader.volume = volumeRef.current;
    preloader.muted = mutedRef.current;
    preloader.playbackRate = speedRef.current;
    preloader.dataset.smPreloadKey = key;
    preloader.src = useDirect && cached ? cached.url : "/api/audio?videoId=" + encodeURIComponent(track.videoId) + "&quality=" + qualityRef.current;
    cache.set(key, preloader);
    preloader.load();
    if (!useDirect) {
      // The proxy URL above means "pay a Vercel round trip before any byte
      // arrives". Resolve in parallel and, if a direct CDN URL lands before
      // this deck has buffered anything, repoint the preload at the CDN so
      // the transition itself needs no proxy hop at all.
      void prefetchStreamUrl(track.videoId, qualityRef.current, { urgent: true }).then((entry) => {
        if (!entry?.direct) return;
        // Still the registered preload for this track? (no promotion/eviction)
        if (cache.get(key) !== preloader) return;
        // A tainted URL is only acceptable when nothing reads the spectrum.
        if (!entry.cors && (settings.visualizer || deckIsWebAudioRouted(preloader))) return;
        if (preloader.readyState > 0 || preloader.error) return;
        preloader.dataset.smPreloadKey = key;
        if (entry.cors) preloader.crossOrigin = "anonymous";
        else preloader.removeAttribute("crossorigin");
        preloader.src = entry.url;
        preloader.load();
      }).catch(() => null);
    }
    // Belt and braces for browsers that refuse to buffer an idle element
    // (Safari) or stop early (Chrome): if the deck still has no playable data
    // shortly after, download the whole track so the switch needs no network.
    // The immediate next track is downloaded outright (a few MB): a blob
    // cannot stall, so the autoplay handoff needs no network at all. Hovered
    // rows only fall back to this when their stream is not buffering.
    // The blob fallback can only be fetched through the proxy, so it is
    // pointless (and slow) for a video whose proxy stream is refused.
    if (proxyUsable(track.videoId)) preloadTrackBytes(track.videoId, qualityRef.current, eagerBytes
      ? {
        delayMs: 250,
        shouldStart: () => cache.get(key) === preloader && !preloader.error && preloader.readyState < 3,
      }
      : {
        delayMs: 3000,
        shouldStart: () => cache.get(key) === preloader && !preloader.error && preloader.readyState < 2,
      });
    return true;
  }, [deckIsWebAudioRouted, settings.visualizer]);

  // A deck that is already buffering belongs to this track: leave its load mode
  // exactly as the preload set it. Flipping crossOrigin (which the cache-driven
  // CORS decision below can try to do when the prefetched CDN URL arrives after
  // the preload started) makes the browser restart the media load, so the
  // handoff would stall for no reason.
  const adoptPreparedDeckSource = useCallback((audio: HTMLAudioElement) => {
    const src = audio.currentSrc || audio.src || "";
    const external = !!src && !src.startsWith(location.origin) && !src.startsWith("blob:");
    directAudioUrlRef.current = external ? src : null;
    directCorsAttemptRef.current = external && audio.crossOrigin === "anonymous";
    directNoCorsTriedRef.current = external && !audio.crossOrigin;
  }, []);

  // On browsers where media preload is explicitly disabled, keep the small
  // Range warm-up as a best-effort fallback.
  /* ---------- playback core ---------- */
  const playTracks = useCallback((tracks: Track[], startIdx = 0, opts?: { shuffleStart?: boolean; openPlayer?: boolean }) => {
    if (!tracks.length) return;
    const list = tracks.map((t) => resolveLocal(t));
    const sameList = list.map((t) => t.id).join("|") === queueRef.current.map((t) => t.id).join("|");
    if (sameList && list[startIdx]) {
      const at = queueRef.current.findIndex((t) => t.id === list[startIdx].id);
      if (at >= 0 && at === qIndexRef.current) {
        playbackGenerationRef.current += 1;
        if (embedModeRef.current) { embedSend("seekTo", [0, true]); embedSend("playVideo"); setCurTime(0); playIntentRef.current = true; }
        else {
          const a = audioRef.current;
          if (a) {
            a.currentTime = 0;
            playIntentRef.current = true;
            const request = a.play();
            primeAudioAnalyser();
            void request.catch(() => { if (currentRef.current) retryAudioPlayback(currentRef.current.id); });
          }
        }
        if (opts?.openPlayer) setPlayerOpen(true);
        return;
      }
    }
    let finalList = list, finalIdx = startIdx;
    if (opts?.shuffleStart && list.length > 1) {
      const first = list[startIdx];
      finalList = [first, ...shuffleArr(list.filter((_, i) => i !== startIdx))];
      finalIdx = 0;
      origQueueRef.current = list;
      setShuffle(true);
    }
    const selected = finalList[finalIdx];
    if (selected) {
      // Keep the refs in sync before media events can fire; onPlaying/onError
      // read these refs and must see the newly selected track immediately.
      preloadedNextIdRef.current = null;
      queueRef.current = finalList;
      qIndexRef.current = finalIdx;
      currentRef.current = selected;
      const deck = selectAudioDeckForTrack(selected);
      const audio = deck?.audio || audioRef.current;
      if (audio) {
        stopEmbed();
        clearEmbedWatchdog();
        fallbackTriedRef.current = false;
        fallbackStageRef.current = 0;
        directCorsAttemptRef.current = false;
        directNoCorsTriedRef.current = false;
        directAudioUrlRef.current = null;
        embedTriedRef.current = false;
        embedAltsRef.current.clear();
        mirrorRacingRef.current = false;
        consecErrorsRef.current = 0;
        playbackGenerationRef.current += 1;
        switchTriggerRef.current = "tap";
        switchStartedAtRef.current = performance.now();
        setPlaybackUi(true);
        setCurTime(0);
        setDuration(selected.duration);
        setPlaybackHelp(false);
        resetMobileCapture();
        audio.pause();
        audio.playbackRate = speedRef.current;
        const resolvedSource = sourceUrlForTrack(selected, audio);
        const sourceUrl = resolvedSource.url;
        // Direct CDN URLs without CORS play without CORS for instant music;
        // everything else (proxy, local, CORS-capable mirrors) uses CORS.
        if (deck?.preloaded) {
          adoptPreparedDeckSource(audio);
        } else if (resolvedSource.direct && !resolvedSource.cors) {
          audio.removeAttribute("crossorigin");
          directAudioUrlRef.current = sourceUrl;
          directCorsAttemptRef.current = false;
          directNoCorsTriedRef.current = true;
        } else {
          audio.crossOrigin = "anonymous";
          directAudioUrlRef.current = resolvedSource.direct ? sourceUrl : null;
          directCorsAttemptRef.current = !!resolvedSource.direct;
          directNoCorsTriedRef.current = false;
        }
        // Cache miss: resolve in the background and swap to the direct CDN
        // URL if it arrives before the proxy produces audio. A deck that is
        // already buffering bytes is never disturbed. This tap still starts
        // synchronously, so nothing waits on the prefetch.
        if (!resolvedSource.direct || !resolvedSource.cors) upgradeToDirectSource(selected, audio);
        if (sourceUrl) {
          // Crucially, play() is invoked synchronously in the user's click
          // event. If this song was pre-buffered, keep its existing media
          // element and byte buffer; otherwise load it into the selected deck.
          if (!deck?.preloaded) {
            audio.src = sourceUrl;
            audio.load();
          }
          gestureStartedTrackRef.current = selected.id;
          const playRequest = audio.play();
          primeAudioAnalyser();
          // Start the retry loop + embed watchdog synchronously here, not
          // only in the current-track effect: the effect runs after a
          // render and its cleanup can clear the watchdog, leaving a
          // failed first play() with nothing retrying it. One tap must
          // be enough — the loop keeps calling play() until the song
          // actually starts (or the watchdog/onError fallback takes over).
          retryAudioPlayback(selected.id);
          if (selected.source === "online" && selected.videoId) armEmbedWatchdog(selected.videoId);
          void playRequest.catch((error: DOMException) => {
            if (currentRef.current?.id !== selected.id || error?.name === "AbortError") return;
            // Keep play intent alive: clearing it here killed the retry
            // loop above, so the first play stayed paused until the user
            // tapped Play many times. Media errors continue through the
            // normal resolver/mirror fallback via onError.
            if (error?.name === "NotAllowedError") {
              showToast("Your browser blocked autoplay. Tap Play once to allow audio on this site.");
            }
          });
        } else {
          gestureStartedTrackRef.current = null;
        }
      }
    }
    playIntentRef.current = true;
    setQueue(finalList);
    setQIndex(finalIdx);
    if (opts?.openPlayer) setPlayerOpen(true);
  }, [resolveLocal, selectAudioDeckForTrack, sourceUrlForTrack, upgradeToDirectSource, primeAudioAnalyser, ensureAnalyser, resetMobileCapture, showToast, setPlaybackUi, retryAudioPlayback]);

  // Start a queue transition in the event that caused it (Next/Previous,
  // queue selection, or the audio/YouTube ended event). Deferring this to the
  // current-track effect can lose transient user activation on mobile browsers.
  const startTrackImmediately = useCallback((track: Track, index: number) => {
    const selected = resolveLocal(track);
    // Keep the timestamp set by the event that caused this transition (song
    // ended / tap) so the measurement includes the whole handoff. Only start a
    // fresh one for a transition that had none (or a stale, abandoned one).
    if (!switchStartedAtRef.current || performance.now() - switchStartedAtRef.current > 30000) {
      switchStartedAtRef.current = performance.now();
      switchTriggerRef.current = "next";
    }
    const previousId = currentRef.current?.id;

    // Keep a live YouTube fallback player alive across track changes. Recreating
    // a cross-origin iframe for every song asks the browser to autoplay a new
    // unmuted frame without a fresh gesture, which Chrome/Safari can block.
    // loadVideoById changes the video inside the already-authorized player and
    // starts it immediately, matching the IFrame Player API's documented
    // queueing behavior.
    // Stay on the iframe only when the audio path cannot serve this track
    // immediately; otherwise take the instant deck/blob path instead of paying
    // another loadVideoById round trip (the autoplay gap).
    if (embedModeRef.current && selected.source === "online" && selected.videoId
      && embedIframeRef.current?.contentWindow && !preparedAudioFor(selected)) {
      preloadedNextIdRef.current = null;
      currentRef.current = selected;
      qIndexRef.current = index;
      setPlaybackUi(true);
      setQIndex(index);
      setVisualizerLive(false);
      setCurTime(0);
      setDuration(selected.duration);
      setPlaybackHelp(false);
      playbackGenerationRef.current += 1;
      fallbackTriedRef.current = false;
      fallbackStageRef.current = 0;
      embedTriedRef.current = true;
      embedAltsRef.current.clear();
      mirrorRacingRef.current = false;
      consecErrorsRef.current = 0;
      embedTimeRef.current = 0;
      embedStateRef.current = -1;
      clearEmbedWatchdog();
      embedTransitionTrackRef.current = selected.id;
      embedSend("unMute");
      embedSend("setVolume", [Math.round((mutedRef.current ? 0 : volumeRef.current) * 100)]);
      embedSend("setPlaybackRate", [speedRef.current]);
      embedSend("loadVideoById", [{ videoId: selected.videoId, startSeconds: 0 }]);
      retryEmbedPlayback(selected.videoId);
      return;
    }

    preloadedNextIdRef.current = null;
    if (preRollTimerRef.current != null) { window.clearTimeout(preRollTimerRef.current); preRollTimerRef.current = null; }
    currentRef.current = selected;
    qIndexRef.current = index;
    setPlaybackUi(true);
    setQIndex(index);
    const deck = selectAudioDeckForTrack(selected);
    const audio = deck?.audio || audioRef.current;

    stopEmbed();
    clearEmbedWatchdog();
    fallbackTriedRef.current = false;
    fallbackStageRef.current = 0;
    directCorsAttemptRef.current = false;
    directNoCorsTriedRef.current = false;
    directAudioUrlRef.current = null;
    embedTriedRef.current = false;
    embedAltsRef.current.clear();
    mirrorRacingRef.current = false;
    consecErrorsRef.current = 0;
    playbackGenerationRef.current += 1;
    setCurTime(0);
    setDuration(selected.duration);
    setPlaybackHelp(false);

    if (!audio) {
      gestureStartedTrackRef.current = null;
      return;
    }

    resetMobileCapture();
    audio.pause();
    audio.playbackRate = speedRef.current;
    const resolvedSource = sourceUrlForTrack(selected, audio);
    const sourceUrl = resolvedSource.url;
    if (deck?.preloaded) {
      adoptPreparedDeckSource(audio);
    } else if (resolvedSource.direct && !resolvedSource.cors) {
      audio.removeAttribute("crossorigin");
      directAudioUrlRef.current = sourceUrl;
      directCorsAttemptRef.current = false;
      directNoCorsTriedRef.current = true;
    } else {
      audio.crossOrigin = "anonymous";
      directAudioUrlRef.current = resolvedSource.direct ? sourceUrl : null;
      directCorsAttemptRef.current = !!resolvedSource.direct;
      directNoCorsTriedRef.current = false;
    }
    if (!resolvedSource.direct || !resolvedSource.cors) upgradeToDirectSource(selected, audio);

    if (!sourceUrl) {
      gestureStartedTrackRef.current = null;
      audio.removeAttribute("src");
      audio.load();
      setPlaybackUi(false);
      showToast(selected.source === "local"
        ? "This local file isn't available — please re-add it in Local Music."
        : "This track has no playable audio source.");
      return;
    }

    if (!deck?.preloaded) {
      audio.src = sourceUrl;
      audio.load();
    }
    // Only set the marker when React will see a track change. Re-selecting
    // the current item does not run the track effect, so it needs no marker.
    gestureStartedTrackRef.current = previousId !== selected.id ? selected.id : null;
    const request = audio.play();
    primeAudioAnalyser();
    void request.catch((error: any) => {
      if (currentRef.current?.id !== selected.id || error?.name === "AbortError") return;
      // Do not cancel autoplay intent when this first attempt fails. Keep
      // retrying and let the embed watchdog recover this same next track.
      // Keep playback intent active; retryAudioPlayback owns transient failures.
    });
    retryAudioPlayback(selected.id);
    if (selected.source === "online" && selected.videoId) armEmbedWatchdog(selected.videoId);
  }, [resolveLocal, selectAudioDeckForTrack, sourceUrlForTrack, upgradeToDirectSource, primeAudioAnalyser, ensureAnalyser, resetMobileCapture, showToast, setPlaybackUi, retryAudioPlayback]);

  const playSingle = useCallback((item: AnyItem) => {
    if (!isSong(item)) return;
    playTracks([toTrack(item)], 0);
  }, [playTracks]);

  // load src whenever current track changes
  useEffect(() => {
    if (!current) return;
    if (embedModeRef.current && embedTransitionTrackRef.current === current.id) {
      // startTrackImmediately already issued loadVideoById to the active iframe.
      // Do not run stopEmbed() or replace the audio source for this transition.
      embedTransitionTrackRef.current = null;
      return;
    }
    const resolved = resolveLocal(current);
    const startedByGesture = gestureStartedTrackRef.current === current.id;
    const deck = startedByGesture ? null : selectAudioDeckForTrack(resolved);
    const audio = deck?.audio || audioRef.current;
    if (!audio) return;
    setVisualizerLive(false);
    const generation = ++playbackGenerationRef.current;
    let cancelled = false;
    const requestIsCurrent = () =>
      !cancelled &&
      generation === playbackGenerationRef.current &&
      currentRef.current?.id === current.id;
    const cleanup = () => {
      cancelled = true;
      if (playbackGenerationRef.current === generation) playbackGenerationRef.current += 1;
      clearEmbedWatchdog();
    };
    fallbackTriedRef.current = false;
    fallbackStageRef.current = 0;
    directCorsAttemptRef.current = false;
    directNoCorsTriedRef.current = false;
    directAudioUrlRef.current = null;
    embedTriedRef.current = false;
    embedAltsRef.current.clear();
    mirrorRacingRef.current = false;
    stopEmbed();
    consecErrorsRef.current = 0;
    setCurTime(0);
    lastProgressUiAtRef.current = 0;
    setDuration(current.duration);
    resetMobileCapture();
    audio.playbackRate = speed;
    if (startedByGesture) {
      // Source and play() were already started inside the song-selection
      // or queue-transition handler. Consume the marker so revisiting this
      // track later always loads it again.
      gestureStartedTrackRef.current = null;
      if (resolved.source === "online" && resolved.videoId) armEmbedWatchdog(resolved.videoId);
      retryAudioPlayback(current.id);
      return cleanup;
    }
    if (deck?.preloaded) {
      // The prebuffered element is already fetching/holding media bytes.
      // Promote it without changing src or calling load(), then play from
      // the existing buffer when queue state changes outside a direct tap.
      if (playIntentRef.current) {
        void audio.play().catch(() => { /* retryAudioPlayback owns transient play failures */ });
        retryAudioPlayback(current.id);
      }
      if (resolved.source === "online" && resolved.videoId) armEmbedWatchdog(resolved.videoId);
      return cleanup;
    }
    if (resolved.source === "local") {
      if (!resolved.localUrl) { showToast("This local file isn't available — please re-add it in Local Music."); return cleanup; }
      audio.src = resolved.localUrl;
      audio.load();
      if (playIntentRef.current) {
        void audio.play().catch(() => { /* retryAudioPlayback owns transient play failures */ });
        retryAudioPlayback(current.id);
      }
      return cleanup;
    }
    // Start the hosted stream immediately. The optional home resolver is
    // still attempted by onError if the primary stream fails, but it must not
    // delay every normal first play while a home device is offline or slow.
    const videoId = resolved.videoId || "";
    if (!requestIsCurrent() || !audioRef.current) return cleanup;
    const resolvedSource = sourceUrlForTrack(resolved, audio);
    if (resolvedSource.direct && !resolvedSource.cors) {
      audio.removeAttribute("crossorigin");
      directAudioUrlRef.current = resolvedSource.url;
      directCorsAttemptRef.current = false;
      directNoCorsTriedRef.current = true;
    } else {
      audio.crossOrigin = "anonymous";
      directAudioUrlRef.current = resolvedSource.direct ? resolvedSource.url : null;
      directCorsAttemptRef.current = !!resolvedSource.direct;
      directNoCorsTriedRef.current = false;
    }
    if (resolvedSource.url) audio.src = resolvedSource.url;
    else audio.src = `/api/audio?videoId=${encodeURIComponent(videoId)}&quality=${settings.quality}`;
    if (!resolvedSource.direct || !resolvedSource.cors) upgradeToDirectSource(resolved, audio);
    audio.load();
    if (playIntentRef.current) {
      void audio.play().catch(() => { /* retryAudioPlayback owns transient play failures */ });
      retryAudioPlayback(current.id);
    }
    armEmbedWatchdog(videoId);
    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.localUrl, current?.videoId, retryAudioPlayback, resetMobileCapture, selectAudioDeckForTrack, sourceUrlForTrack, upgradeToDirectSource]);

  // dynamic album colour
  useEffect(() => {
    setDynamicColor(null);
    if ((!settings.dynamicAlbum && !(settings.visualizer && settings.visualizerColor === "Cover")) || !current?.thumbnail || current.thumbnail.startsWith("blob:")) return;
    let alive = true;
    extractDominantColor(current.thumbnail).then((c) => { if (alive && c) setDynamicColor(c); });
    return () => { alive = false; };
  }, [current?.id, current?.thumbnail, settings.dynamicAlbum, settings.visualizer, settings.visualizerColor]);

  // Media Session (lock screen / OS controls — like Android foreground service)
  useEffect(() => {
    if (!("mediaSession" in navigator) || !current) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current.title, artist: current.artist, album: current.album || "SubhuMusic",
      artwork: current.thumbnail ? [{ src: current.thumbnail, sizes: "512x512", type: "image/jpeg" }] : [],
    });
    navigator.mediaSession.setActionHandler("play", () => {
      if (embedModeRef.current) {
        setPlaybackUi(true); embedSend("unMute"); embedSend("playVideo");
      } else {
        setPlaybackUi(true);
        const audio = audioRef.current;
        const track = currentRef.current;
        if (audio) {
          const request = audio.play();
          primeAudioAnalyser();
          void request.catch(() => { if (track) retryAudioPlayback(track.id); });
        }
      }
    });
    navigator.mediaSession.setActionHandler("pause", () => { if (embedModeRef.current) { setPlaybackUi(false); embedSend("pauseVideo"); } else { setPlaybackUi(false); audioRef.current?.pause(); } });
    navigator.mediaSession.setActionHandler("nexttrack", () => handleNextRef.current());
    navigator.mediaSession.setActionHandler("previoustrack", () => handlePrevRef.current());
    navigator.mediaSession.setActionHandler("seekto", (d: any) => { if (d.seekTime == null) return; if (embedModeRef.current) { embedSend("seekTo", [d.seekTime, true]); setCurTime(d.seekTime); } else if (audioRef.current) audioRef.current.currentTime = d.seekTime; });
  }, [current?.id, primeAudioAnalyser]);

  // Keep Web Audio's output context active while a track is playing. The
  // audio element remains the media source, while this context powers the
  // visualizer; resuming it after Android Chrome backgrounds/restores the tab
  // prevents a suspended analyser graph from silencing the media element.
  useEffect(() => {
    const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    const resumePlaybackContext = () => {
      if (!playIntentRef.current || document.hidden) return;
      // Resume Web Audio only when the visualizer needs it, or when an existing
      // desktop media source still routes audible output through that context.
      if (settings.visualizer || mediaSourceKindRef.current === "element") void resumeAudioContext();
      const audio = audioRef.current;
      // visibilitychange, pageshow and focus can fire together. Keep one
      // resume request in flight; overlapping play() calls can race and
      // make the main player flash between Pause and Play during recovery.
      // A deliberate pause clears playIntentRef first and is never resumed.
      const activeTrack = currentRef.current;
      if (!embedModeRef.current && audio && audio.paused && !audio.ended &&
          (audio.currentSrc || audio.src) && activeTrack && !resumePlaybackInFlightRef.current) {
        resumePlaybackInFlightRef.current = true;
        void audio.play().catch(() => {
          if (playIntentRef.current && currentRef.current?.id === activeTrack.id && !audio.error) {
            retryAudioPlayback(activeTrack.id);
          }
        }).finally(() => { resumePlaybackInFlightRef.current = false; });
      }
      if (!document.hidden && (playerOpen || visualizerPipOpen) && settings.visualizer && audio && !audio.paused && !audio.ended) {
        ensureAnalyser();
      }
      if (!document.hidden && audio && !audio.paused && !audio.ended) {
        try {
          if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
        } catch { /* Media Session is optional */ }
      }
    };
    const handleVisibilityChange = () => {
      if (document.hidden) {
        // Background on mobile: take the element off the capture graph
        // entirely so playback is 100% native while the screen is off —
        // a capture graph left attached can throttle/stutter audio on
        // some Android builds when the page is backgrounded. Returning
        // to the foreground rebuilds it via resumePlaybackContext.
        if (mobile && mediaSourceKindRef.current === "capture") {
          detachAnalyser();
          resetMobileCapture();
        }
        return;
      }
      resumePlaybackContext();
    };
    const handlePageShow = () => resumePlaybackContext();
    const handleFocus = () => resumePlaybackContext();
    // The first tap/keypress after an unlock or interruption is a user
    // gesture, which is what browsers require to restart a suspended or
    // interrupted AudioContext. Resume (and rebuild a missing graph)
    // there — without this, element-source playback could stay silently
    // frozen, with a flat visualizer, until a full page refresh.
    const handleGesture = () => {
      if (!playIntentRef.current || embedModeRef.current) return;
      const ctx = audioCtxRef.current;
      if (ctx && ctx.state !== "running" && ctx.state !== "closed" && (settings.visualizer || mediaSourceKindRef.current === "element")) {
        void resumeAudioContext(ctx).then((running) => { if (running && settings.visualizer) ensureAnalyserRef.current(); });
      } else if (settings.visualizer && !analyserRef.current && (playerOpen || visualizerPipOpen)) {
        ensureAnalyserRef.current();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("pointerdown", handleGesture, { passive: true });
    window.addEventListener("keydown", handleGesture);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("pointerdown", handleGesture);
      window.removeEventListener("keydown", handleGesture);
    };
  }, [ensureAnalyser, resumeAudioContext, detachAnalyser, resetMobileCapture, playerOpen, settings.visualizer, visualizerPipOpen]);

  useEffect(() => {
    if (!settings.visualizer) {
      resetMobileCapture();
      if (analyserRef.current) detachAnalyser();
      return;
    }
    const audio = audioRef.current;
    // The expanded player and PiP are the only places that render the spectrum.
    // Build its graph only after audio is already playing; onPlaying handles
    // the first-load case while this covers opening the player later.
    if ((playerOpen || visualizerPipOpen) && audio && !audio.paused && !audio.ended) {
      ensureAnalyser();
    } else if (!playerOpen && !visualizerPipOpen && analyserRef.current) {
      detachAnalyser();
    }
  }, [playerOpen, visualizerPipOpen, settings.visualizer, current?.id, isPlaying, ensureAnalyser, detachAnalyser, resetMobileCapture]);

  // A media element can expose its captured track (mobile) or become
  // CORS-readable (desktop) slightly AFTER the first readiness events, and
  // ensureAnalyser used to silently give up in that window — the
  // visualizer then stayed flat until the next track. Retry on a short
  // ladder whenever the visualizer becomes visible, a track changes, or
  // playback starts. Timers re-check through ensureAnalyserRef (latest
  // closure) and intentionally do NOT bail just because the element is
  // paused at effect time: building the graph while paused is harmless
  // and means it's already correct when play() lands.
  useEffect(() => {
    if (!settings.visualizer || (!playerOpen && !visualizerPipOpen)) return;
    // onPlaying handles the first graph build. Retry only after the initial
    // audio-start window, for sources whose CORS/captureStream readiness arrives late.
    const timers = [1200, 1800, 3000, 5000, 8000].map((delay) =>
      window.setTimeout(() => {
        if (!embedModeRef.current) ensureAnalyserRef.current();
      }, delay)
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [playerOpen, visualizerPipOpen, settings.visualizer, current?.id, isPlaying]);

  const fetchAutoNext = useCallback((from: Track): Promise<Track[]> => {
    if (!settings.autoPlay || from.source !== "online" || !from.videoId) return Promise.resolve([]);
    const key = from.videoId;
    const ready = autoNextItemsRef.current.get(key);
    if (ready?.length) return Promise.resolve(ready);
    const cached = autoNextCacheRef.current.get(key);
    if (cached) return cached;
    const request = apiNext(key)
      .then((result) => {
        const tracks = (result.items || [])
          .filter(isSong)
          .map((item) => ({ ...toTrack(item), isAutoplayRecommendation: true }))
          .slice(0, 18);
        if (tracks.length) autoNextItemsRef.current.set(key, tracks);
        return tracks;
      })
      .catch(() => []);
    autoNextCacheRef.current.set(key, request);
    if (autoNextCacheRef.current.size > 20) {
      const oldest = autoNextCacheRef.current.keys().next().value;
      if (oldest && oldest !== key) autoNextCacheRef.current.delete(oldest);
    }
    void request.then((items) => {
      if (!items.length) {
        autoNextCacheRef.current.delete(key);
        autoNextItemsRef.current.delete(key);
      }
    });
    return request;
  }, [settings.autoPlay]);

  // Android-style Autoplay: fetch and append the radio mix while the final
  // queued track is still playing, so the next track is ready at track end.
  useEffect(() => {
    if (!settings.autoPlay || !current || current.source !== "online" || !current.videoId) return;
    const index = qIndexRef.current;
    // Start one track early. Waiting until the very last queued track meant a
    // short final track could end before the recommendation request returned,
    // and the transition then waited ~2s on the network.
    if (index < queueRef.current.length - 2) return;
    const sourceId = current.id;
    let active = true;
    void fetchAutoNext(current).then((items) => {
      if (!active || !items.length || currentRef.current?.id !== sourceId) return;
      // Update the ref before React renders. The ended event can arrive in
      // the same frame as this result; it must see the newly appended queue.
      const previous = queueRef.current;
      const existingIds = new Set(previous.map((track) => track.id));
      const additions = items
        .filter((track) => !existingIds.has(track.id))
        .map((track) => ({ ...resolveLocal(track), isAutoplayRecommendation: true }));
      if (!additions.length) return;
      const nextQueue = [...previous, ...additions];
      queueRef.current = nextQueue;
      setQueue(nextQueue);
      // Buffer the first pick while the current song is still playing, so the
      // autoplay transition is a zero-wait deck swap like a queued album.
      const upcoming = additions[0];
      if (upcoming && upcoming.id !== currentRef.current?.id) {
        preloadedNextIdRef.current = null;
        warmTrackStream(upcoming, true, true);
      }
    });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.source, current?.videoId, settings.autoPlay, fetchAutoNext, resolveLocal]);

  // Turning Autoplay off removes only recommendations it added; manually
  // queued songs and the current track are preserved.
  useEffect(() => {
    if (settings.autoPlay) return;
    autoNextCacheRef.current.clear();
    autoNextItemsRef.current.clear();
    setQueue((previous) => {
      const next = previous.filter((track, index) =>
        index <= qIndexRef.current || !track.isAutoplayRecommendation
      );
      queueRef.current = next;
      return next;
    });
  }, [settings.autoPlay]);

  const advance = useCallback(async (reason: "auto" | "manual") => {
    const requestId = ++advanceRequestRef.current;
    const q = queueRef.current, idx = qIndexRef.current, cur = q[idx];
    if (!cur) return;
    if (reason === "auto" && repeatRef.current === "one") {
      playbackGenerationRef.current += 1;
      setPlaybackUi(true);
      if (embedModeRef.current) { embedSend("seekTo", [0, true]); embedSend("playVideo"); setCurTime(0); }
      else {
        const a = audioRef.current;
        if (a) { a.loop = false; a.currentTime = 0; void a.play().catch(() => { if (currentRef.current) retryAudioPlayback(currentRef.current.id); }); }
      }
      return;
    }
    if (reason === "auto" && sleep.mode === "track") {
      setSleep({ mode: "off", endsAt: null, minutes: 0 });
      setPlaybackUi(false);
      audioRef.current?.pause();
      if (embedModeRef.current) embedSend("pauseVideo");
      showToast("Sleep timer finished — playback stopped");
      return;
    }
    let nextQueuedIndex = idx + 1;
    while (nextQueuedIndex < q.length && q[nextQueuedIndex]?.id === cur.id) nextQueuedIndex++;
    if (nextQueuedIndex < q.length) {
      startTrackImmediately(q[nextQueuedIndex], nextQueuedIndex);
      return;
    }

    const startFromRecommendations = (items: Track[]) => {
      const latestQueue = queueRef.current;
      const knownIds = new Set(latestQueue.map((track) => track.id));
      const additions = items
        .filter((track) => track.id !== cur.id && !knownIds.has(track.id))
        .map((track) => ({ ...resolveLocal(track), isAutoplayRecommendation: true }));
      if (!additions.length) return false;
      const nextQueue = [...latestQueue, ...additions];
      const nextIndex = latestQueue.length;
      // Sync refs before setState so an immediate ended/next event sees the
      // newly appended distinct track rather than a duplicate current item.
      queueRef.current = nextQueue;
      setQueue(nextQueue);
      startTrackImmediately(nextQueue[nextIndex], nextIndex);
      return true;
    };

    // A manual Next press should use resolved recommendations synchronously
    // whenever prefetch has already completed. That preserves the original
    // tap activation on mobile browsers.
    const cachedItems = settings.autoPlay && cur.videoId
      ? autoNextItemsRef.current.get(cur.videoId)
      : undefined;
    if (cachedItems?.length && startFromRecommendations(cachedItems)) return;

    // Match Android's playNextSong(): radio/Up Next is fetched proactively,
    // then awaited only when the current queue truly has no next item.
    const autoNextStartedAt = performance.now();
    const extra = await fetchAutoNext(cur);
    if (extra.length || performance.now() - autoNextStartedAt > 250) {
      pushPerf(`/api/next ${Math.round(performance.now() - autoNextStartedAt)}ms (${extra.length} picks)`);
    }
    if (requestId !== advanceRequestRef.current || currentRef.current?.id !== cur.id || qIndexRef.current !== idx) return;
    const liveQueue = queueRef.current;
    let liveNextIndex = idx + 1;
    while (liveNextIndex < liveQueue.length && liveQueue[liveNextIndex]?.id === cur.id) liveNextIndex++;
    if (liveNextIndex < liveQueue.length) {
      startTrackImmediately(liveQueue[liveNextIndex], liveNextIndex);
      return;
    }
    if (extra.length && startFromRecommendations(extra)) return;

    if (repeatRef.current === "all" && liveQueue.length > 0) {
      startTrackImmediately(liveQueue[0], 0);
      return;
    }

    // Don't restart the same track when Next is pressed at the end. Android
    // pauses in this case when autoplay has no recommendations available.
    setPlaybackUi(false);
    audioRef.current?.pause();
    if (embedModeRef.current) embedSend("pauseVideo");
    if (reason === "manual") showToast("No next song is available yet. Try again in a moment.");
  }, [sleep.mode, settings.autoPlay, fetchAutoNext, resolveLocal, showToast, setPlaybackUi, startTrackImmediately]);

  const handleNextRef = useRef(() => {});
  const handlePrevRef = useRef(() => {});
  const handleNext = useCallback(() => { void advance("manual"); }, [advance]);
  const handlePrev = useCallback(() => {
    if (embedModeRef.current && embedTimeRef.current > 3) { embedSend("seekTo", [0, true]); setCurTime(0); return; }
    const a = audioRef.current;
    if (a && a.currentTime > 3) { a.currentTime = 0; return; }
    const idx = qIndexRef.current;
    const q = queueRef.current;
    if (!q.length) return;
    const previousIndex = idx > 0 ? idx - 1 : q.length - 1;
    startTrackImmediately(q[previousIndex], previousIndex);
  }, [startTrackImmediately]);
  handleNextRef.current = handleNext;
  handlePrevRef.current = handlePrev;
  const advanceRef = useRef(advance);
  advanceRef.current = advance;

  /* ---------- YouTube embed fallback ----------
     For online tracks the server cannot resolve (YouTube bot-walls
     datacenter IPs for popular videos), play via the YouTube embed
     player in a hidden iframe. Playback egresses from the user's own
     connection — no setup. Trade-off (accepted by the user): YouTube
     may show an ad inside the embed, and the analyser/downloads don't
     apply to it. Driven purely by postMessage (enablejsapi=1), so no
     third-party script loads; CSP frame-src allows youtube.com. */
  function embedSend(func: string, args: unknown = []) {
    embedSendRaw(JSON.stringify({ event: "command", func, args }));
  }
  function embedSendRaw(raw: string) {
    const w = embedIframeRef.current?.contentWindow;
    if (!w) return;
    try { w.postMessage(raw, "https://www.youtube.com"); } catch { /* player gone */ }
  }
  function clearEmbedWatchdog() {
    if (embedWatchdogRef.current != null) { window.clearTimeout(embedWatchdogRef.current); embedWatchdogRef.current = null; }
  }
  function stopEmbedPlaybackRetry() {
    if (embedPlaybackRetryRef.current != null) {
      window.clearInterval(embedPlaybackRetryRef.current);
      embedPlaybackRetryRef.current = null;
    }
  }
  // Keep retrying a track loaded into an already-running YouTube iframe until
  // that exact track reports PLAYING. The initial iframe onLoad handshake is
  // not enough for subsequent loadVideoById transitions.
  function retryEmbedPlayback(videoId: string) {
    stopEmbedPlaybackRetry();
    let attempts = 0;
    const retry = () => {
      if (!embedModeRef.current || currentRef.current?.videoId !== videoId || !playIntentRef.current) {
        stopEmbedPlaybackRetry();
        return;
      }
      if (embedStateRef.current === 1) {
        stopEmbedPlaybackRetry();
        return;
      }
      embedSendRaw(JSON.stringify({ event: "listening", id: "sm-embed", channel: "widget" }));
      embedSend("unMute");
      embedSend("setVolume", [Math.round((mutedRef.current ? 0 : volumeRef.current) * 100)]);
      embedSend("setPlaybackRate", [speedRef.current]);
      embedSend("playVideo");
      attempts += 1;
      if (attempts >= 60) {
        stopEmbedPlaybackRetry();
        if (embedModeRef.current && currentRef.current?.videoId === videoId && playIntentRef.current && embedStateRef.current !== 1) {
          // Keep autoplay intent set; a user pause or a new track will clear it.
          setIsPlaying(false);
        }
      }
    };
    retry();
    embedPlaybackRetryRef.current = window.setInterval(retry, 700);
  }
  // If the server proxy hasn't produced sound for a long while (the
  // bot-wall gauntlet usually ends in a 502), jump to the embed instead
  // of letting the user sit in silence through repeated attempts.
  // The timeout must be generous: a cold Vercel function + InnerTube
  // resolve routinely takes 8-15s on the very first play, and jumping
  // to the embed at 8s aborted that healthy load, switched the track
  // to iframe playback (which can never feed the spectrum analyser),
  // and left the visualizer flat until a refresh.
  function armEmbedWatchdog(videoId: string, ms = 20000) {
    clearEmbedWatchdog();
    embedWatchdogRef.current = window.setTimeout(() => {
      embedWatchdogRef.current = null;
      if (embedModeRef.current || embedTriedRef.current || !playIntentRef.current || currentRef.current?.videoId !== videoId) return;
      // A mirror race is a real chance of playback — never jump to the
      // embed (which aborts the audio element) while it's in flight.
      if (mirrorRacingRef.current) { armEmbedWatchdog(videoId, 4000); return; }
      const a = audioRef.current;
      if (!a) return;
      // Still actively loading from the server: wait longer instead of
      // aborting a slow-but-healthy first-byte fetch. Only give up when
      // the element is idle/failed with nothing in flight.
      const NETWORK_LOADING = 2; // HTMLMediaElement.NETWORK_LOADING
      if (a.networkState === NETWORK_LOADING && a.readyState < 3 && !a.error) {
        armEmbedWatchdog(videoId, 8000);
        return;
      }
      if (a.paused || a.readyState < 3) startEmbed(videoId);
    }, ms);
  }
  function stopEmbed() {
    stopEmbedPlaybackRetry();
    embedTransitionTrackRef.current = null;
    embedModeRef.current = false;
    embedStateRef.current = -1;
    embedTimeRef.current = 0;
    clearEmbedWatchdog();
    if (embedPollRef.current != null) { clearInterval(embedPollRef.current); embedPollRef.current = null; }
    setEmbedSrc(null);
  }
  // Manual retry: re-run the full server → embed chain for the current
  // track. Used by the play button when a previous attempt left the audio
  // element without a usable source — a bare play() on it would just
  // reject (NotSupportedError) and leave the user stuck with an error toast.
  // Bot-wall failures are often per-request, so a fresh attempt can succeed.
  function restartOnlinePlayback(autoplay = true) {
    const cur = currentRef.current, a = audioRef.current;
    if (!cur || !a || cur.source !== "online" || !cur.videoId) return;
    stopEmbed();
    fallbackTriedRef.current = false;
    fallbackStageRef.current = 0;
    embedTriedRef.current = false;
    embedAltsRef.current.clear();
    consecErrorsRef.current = 0;
    playIntentRef.current = autoplay;
    detachAnalyser();
    // A manual retry deserves the same instant path: play a cached direct
    // CDN URL when we have one, otherwise start the proxy and race a resolve.
    const resolvedSource = sourceUrlForTrack(cur, a);
    if (resolvedSource.direct && !resolvedSource.cors) {
      a.removeAttribute("crossorigin");
      directAudioUrlRef.current = resolvedSource.url;
      directCorsAttemptRef.current = false;
      directNoCorsTriedRef.current = true;
    } else {
      a.crossOrigin = "anonymous";
      directAudioUrlRef.current = resolvedSource.direct ? resolvedSource.url : null;
      directCorsAttemptRef.current = !!resolvedSource.direct;
      directNoCorsTriedRef.current = false;
    }
    a.src = resolvedSource.url
      || `/api/audio?videoId=${encodeURIComponent(cur.videoId)}&quality=${qualityRef.current}`;
    if (!resolvedSource.direct || !resolvedSource.cors) upgradeToDirectSource(cur, a);
    a.load();
    if (autoplay) {
      // Keep intent alive across rejection; the retry loop keeps trying
      // until the song starts instead of needing more Play taps.
      const request = a.play();
      primeAudioAnalyser();
      void request.catch(() => { /* retry loop + watchdog own recovery */ });
      retryAudioPlayback(cur.id);
      armEmbedWatchdog(cur.videoId);
    } else {
      setPlaybackUi(false);
    }
  }
  // The YouTube iframe is cross-origin, so its audio cannot feed the canvas
  // analyser. While it keeps playing normally, try to resolve a CORS-readable
  // mirror in the background. Switch only after the replacement audio element
  // has loaded metadata and play() succeeds; otherwise leave the iframe alone.
  async function recoverAnalyserFromEmbed(videoId: string) {
    if (embedAudioRecoveryRef.current === videoId) return;
    embedAudioRecoveryRef.current = videoId;
    const token = playbackGenerationRef.current;
    try {
      const entry = await resolveDirectNow(videoId, qualityRef.current, { requireCors: true }).catch(() => null);
      if (!entry?.direct || !entry.cors) return;
      if (!embedModeRef.current || !playIntentRef.current || currentRef.current?.videoId !== videoId
        || token !== playbackGenerationRef.current) return;
      const audio = audioRef.current;
      if (!audio) return;

      const resumeAt = Math.max(0, embedTimeRef.current);
      await new Promise<void>((resolve) => {
        let finished = false;
        let timer = 0;
        const sameEmbedTrack = () =>
          embedModeRef.current
          && currentRef.current?.videoId === videoId
          && token === playbackGenerationRef.current
          && audio === audioRef.current;
        const stillCurrent = () => sameEmbedTrack() && playIntentRef.current;
        const cleanup = () => {
          window.clearTimeout(timer);
          audio.removeEventListener("loadedmetadata", onMetadata);
          audio.removeEventListener("error", onError);
        };
        const finish = (started: boolean) => {
          if (finished) return;
          finished = true;
          cleanup();
          if (started && stillCurrent() && !audio.paused) {
            // The analyser can now read the same audio that the user hears.
            stopEmbed();
            embedTriedRef.current = false;
            setPlaybackUi(true);
            setCurTime(audio.currentTime);
            if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
            ensureAnalyserRef.current();
          } else {
            // Never clear the shared audio deck after the user has moved to
            // another song: a slow mirror attempt belongs only to this iframe
            // generation and must not pause the next track.
            if (sameEmbedTrack()) {
              audio.pause();
              audio.removeAttribute("src");
              audio.load();
            }
            // The iframe has been muted only while we tested the replacement.
            // Restore its sound if the same track is still active and playing.
            if (stillCurrent()) {
              embedSend("unMute");
              embedSend("setVolume", [Math.round((mutedRef.current ? 0 : volumeRef.current) * 100)]);
              embedSend("playVideo");
            }
          }
          resolve();
        };
        const onError = () => finish(false);
        const onMetadata = () => {
          if (!stillCurrent()) { finish(false); return; }
          if (resumeAt > 0 && Number.isFinite(audio.duration) && resumeAt < audio.duration) {
            try { audio.currentTime = resumeAt; } catch { /* optional seek */ }
          }
          // Mute the iframe immediately before trying the already-prepared
          // audio source, avoiding a double-audio overlap.
          embedSend("mute");
          embedSend("setVolume", [0]);
          void audio.play().then(() => finish(true), () => finish(false));
        };
        audio.addEventListener("loadedmetadata", onMetadata, { once: true });
        audio.addEventListener("error", onError, { once: true });
        timer = window.setTimeout(() => finish(false), 12000);
        audio.crossOrigin = "anonymous";
        audio.src = entry.url;
        audio.load();
      });
    } finally {
      if (embedAudioRecoveryRef.current === videoId) embedAudioRecoveryRef.current = null;
    }
  }

  function startEmbed(videoId: string, options: { autoplay?: boolean; videoView?: boolean } = {}) {
    const autoplay = options.autoplay ?? true;
    if (options.videoView) {
      // Show the video muted, but keep the real audio element as the audible
      // source so the spectrum analyser can sample the same track.
      const a = audioRef.current;
      const wasEmbedAudio = embedModeRef.current;
      const resumeAt = wasEmbedAudio ? embedTimeRef.current : (a?.currentTime || 0);
      clearEmbedWatchdog();
      if (wasEmbedAudio) {
        stopEmbed();
        if (a && currentRef.current?.videoId) {
          a.crossOrigin = "anonymous";
          a.src = `/api/audio?videoId=${encodeURIComponent(currentRef.current.videoId)}&quality=${qualityRef.current}`;
          a.load();
          if (resumeAt > 0) {
            a.addEventListener("loadedmetadata", () => {
              if (Number.isFinite(a.duration) && resumeAt < a.duration) {
                try { a.currentTime = resumeAt; } catch { /* optional seek */ }
              }
            }, { once: true });
          }
        }
      }
      embedModeRef.current = false;
      embedTriedRef.current = false;
      embedStateRef.current = -1;
      embedTimeRef.current = resumeAt;
      lastVideoSyncAtRef.current = 0;
      playIntentRef.current = autoplay;
      if (a) {
        a.playbackRate = speedRef.current;
        if (autoplay && a.paused) {
          void a.play().catch(() => { /* retryAudioPlayback keeps the active intent */ });
          if (currentRef.current) retryAudioPlayback(currentRef.current.id);
        } else if (!autoplay && !a.paused) {
          a.pause();
        }
      }
      videoFrameTrackRef.current = currentRef.current?.id || null;
      setEmbedSrc(`https://www.youtube.com/embed/${videoId}?enablejsapi=1&autoplay=${autoplay ? 1 : 0}&controls=0&mute=1&start=${Math.floor(resumeAt)}&origin=${encodeURIComponent(window.location.origin)}&playsinline=1&modestbranding=1&rel=0`);
      return;
    }

    embedTriedRef.current = true;
    embedModeRef.current = true;
    embedStateRef.current = -1;
    embedTimeRef.current = 0;
    clearEmbedWatchdog();
    detachAnalyser();
    const a = audioRef.current;
    if (audioPlaybackRetryRef.current != null) {
      window.clearInterval(audioPlaybackRetryRef.current);
      audioPlaybackRetryRef.current = null;
    }
    if (a) { try { a.pause(); a.removeAttribute("src"); a.load(); } catch { /* already stopped */ } }
    setIsPlaying(false);
    setEmbedSrc(`https://www.youtube.com/embed/${videoId}?enablejsapi=1&autoplay=${autoplay ? 1 : 0}&controls=0&origin=${encodeURIComponent(window.location.origin)}&playsinline=1&modestbranding=1&rel=0`);
    if (autoplay && settings.visualizer) void recoverAnalyserFromEmbed(videoId);
  }
  function toggleVideoMode() {
    const track = currentRef.current;
    const audio = audioRef.current;
    if (!track || track.source !== "online" || !track.videoId) {
      showToast("Video is not available for this track.");
      return;
    }
    if (videoMode) {
      videoModeRef.current = false;
      videoFrameTrackRef.current = null;
      setVideoMode(false);
      setVideoFrameRect(null);
      if (embedPollRef.current != null) {
        window.clearInterval(embedPollRef.current);
        embedPollRef.current = null;
      }
      setEmbedSrc(null);
      showToast("Audio mode");
      return;
    }
    const wasPlaying = embedModeRef.current ? playIntentRef.current : Boolean(audio && !audio.paused && !audio.ended);
    playIntentRef.current = wasPlaying;
    videoModeRef.current = true;
    setVideoMode(true);
    startEmbed(track.videoId, { autoplay: wasPlaying, videoView: true });
    showToast("Video mode");
  }
  // The YouTube widget only delivers events to hosts that asked to listen:
  // without the raw postMessage "listening" handshake, onReady/onStateChange
  // never arrive and the player stays silent even though the iframe loaded.
  // The player also boots asynchronously and autoplay-with-sound can be
  // activation-gated, so keep re-sending the handshake + playVideo every 2s
  // (~16s) until the player reports PLAYING — a later retry rides the user's
  // next tap (e.g. the play button) and is then allowed to start with sound.
  function onEmbedLoad() {
    const listen = () => embedSendRaw(JSON.stringify({ event: "listening", id: "sm-embed", channel: "widget" }));
    if (videoModeRef.current && !embedModeRef.current) {
      const syncVideoPreview = () => {
        if (!videoModeRef.current || embedModeRef.current) {
          if (embedPollRef.current != null) {
            window.clearInterval(embedPollRef.current);
            embedPollRef.current = null;
          }
          return;
        }
        listen();
        embedSend("mute");
        embedSend("setVolume", [0]);
        embedSend("setPlaybackRate", [speedRef.current]);
        embedSend("getCurrentTime");
        const audio = audioRef.current;
        if (!audio || audio.paused || audio.ended || !playIntentRef.current || !playerOpen) {
          embedSend("pauseVideo");
          return;
        }
        if (embedStateRef.current !== 1) embedSend("playVideo");
        const now = performance.now();
        if (Math.abs(embedTimeRef.current - audio.currentTime) > 1.25 && now - lastVideoSyncAtRef.current > 1200) {
          lastVideoSyncAtRef.current = now;
          embedSend("seekTo", [audio.currentTime, true]);
        }
      };
      syncVideoPreview();
      if (embedPollRef.current != null) window.clearInterval(embedPollRef.current);
      embedPollRef.current = window.setInterval(syncVideoPreview, 700);
      return;
    }

    listen();
    const retry = window.setInterval(() => {
      if (!embedModeRef.current || !playIntentRef.current || embedStateRef.current === 1) { window.clearInterval(retry); return; }
      listen();
      if (playIntentRef.current) embedSend("unMute");
      embedSend("setVolume", [Math.round((mutedRef.current ? 0 : volumeRef.current) * 100)]);
      embedSend("setPlaybackRate", [speedRef.current]);
      if (playIntentRef.current) embedSend("playVideo");
      else embedSend("pauseVideo");
      if (embedPollRef.current == null) embedPollRef.current = window.setInterval(() => { embedSend("getCurrentTime"); embedSend("getDuration"); }, 500);
    }, 2000);
  }
  // oEmbed probe: YouTube answers 200 only for embeddable videos, so it
  // filters candidates without loading a player. A network/CORS failure
  // returns null = unknown — count those as usable rather than blocking.
  async function oEmbedOk(videoId: string): Promise<boolean | null> {
    try {
      const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent("https://www.youtube.com/watch?v=" + videoId)}&format=json`, { signal: AbortSignal.timeout(6000) });
      return r.ok;
    } catch { return null; }
  }
  // When YouTube refuses to embed an upload (owner-disabled embedding is
  // common on label channels, and some uploads are bot-walled), look for
  // another upload of the SAME song — topic/auto-generated channels, lyric
  // videos and re-uploads are usually embeddable. The user's call: play it
  // any way possible, never auto-skip through the queue.
  async function findEmbedAlternate(t: Track): Promise<string | null> {
    try {
      const query = [t.title, t.artist].filter(Boolean).join(" ").trim();
      if (!query) return null;
      const ids: string[] = [];
      for (const filter of ["songs", "videos"] as const) {
        try {
          const r = await apiSearch(query, filter);
          ids.push(...(r.items || []).filter(isSong).map((s) => s.id));
        } catch { /* keep the pools collected so far */ }
      }
      const pool = ids.filter((id) => id && !embedAltsRef.current.has(id));
      for (const id of pool.slice(0, 5)) {
        embedAltsRef.current.add(id);
        const ok = await oEmbedOk(id);
        if (ok !== false) return id;
      }
    } catch { /* search failed — give up quietly */ }
    return null;
  }
  async function handleEmbedError(code?: number) {
    const cur = currentRef.current;
    const generation = playbackGenerationRef.current;
    fallbackTriedRef.current = true;
    if (cur?.videoId) embedAltsRef.current.add(cur.videoId);
    const why = code === 101 || code === 150 ? "the owner disabled embedding"
      : code === 100 ? "the video is unavailable"
      : code === 5 ? "a playback error occurred"
      : code === 2 ? "the video ID is invalid"
      : "YouTube blocked embedded playback";
    // Don't skip: try other uploads of the same song instead. Keep the existing
    // iframe alive and load the alternate into it; replacing the iframe would
    // reset the browser's autoplay permission and require another Play tap.
    if (cur?.source === "online") {
      const alt = await findEmbedAlternate(cur);
      if (generation !== playbackGenerationRef.current || currentRef.current?.id !== cur.id) return;
      if (alt) {
        showToast(`Can't embed that upload (${why}) — playing another upload of the song…`);
        if (embedModeRef.current && embedIframeRef.current?.contentWindow) {
          const replacement = { ...cur, videoId: alt };
          currentRef.current = replacement;
          const q = queueRef.current;
          const idx = qIndexRef.current;
          if (q[idx]?.id === cur.id) {
            const nextQueue = [...q];
            nextQueue[idx] = replacement;
            queueRef.current = nextQueue;
            setQueue(nextQueue);
          }
          embedTransitionTrackRef.current = replacement.id;
          embedStateRef.current = -1;
          embedTimeRef.current = 0;
          setCurTime(0);
          setPlaybackUi(true);
          embedSend("unMute");
          embedSend("setVolume", [Math.round((mutedRef.current ? 0 : volumeRef.current) * 100)]);
          embedSend("setPlaybackRate", [speedRef.current]);
          embedSend("loadVideoById", [{ videoId: alt, startSeconds: 0 }]);
          retryEmbedPlayback(alt);
          return;
        }
        stopEmbed();
        startEmbed(alt);
        return;
      }
    }
    stopEmbed();
    setPlaybackUi(false);
    setPlaybackHelp(true);
    showToast(`YouTube won't embed this song (${why}). Tap ⏭ for the next song — or set up the home resolver in Settings → Playback to play everything.`);
  }
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== "https://www.youtube.com" && e.origin !== "https://www.youtube-nocookie.com") return;
      const videoPreviewMode = videoModeRef.current && !embedModeRef.current;
      if (!embedModeRef.current && !videoPreviewMode) return;
      let d: any;
      try { d = JSON.parse(String(e.data)); } catch { return; }
      if (!d || typeof d !== "object" || !d.event) return;
      if (d.event === "onReady") {
        embedStateRef.current = 5;
        embedSend("setPlaybackRate", [speedRef.current]);
        if (videoPreviewMode) {
          const audio = audioRef.current;
          embedSend("mute");
          embedSend("setVolume", [0]);
          if (audio && !audio.paused && !audio.ended) {
            embedSend("seekTo", [audio.currentTime, true]);
            embedSend("playVideo");
          } else {
            embedSend("pauseVideo");
          }
        } else {
          embedSend("setVolume", [Math.round((mutedRef.current ? 0 : volumeRef.current) * 100)]);
          embedSend("unMute");
          if (playIntentRef.current) embedSend("playVideo");
          else embedSend("pauseVideo");
          if (embedPollRef.current == null) {
            embedPollRef.current = window.setInterval(() => { embedSend("getCurrentTime"); embedSend("getDuration"); }, 500);
          }
        }
        return;
      }
      if (d.event === "onError") {
        if (videoPreviewMode) {
          videoModeRef.current = false;
          setVideoMode(false);
          setVideoFrameRect(null);
          setEmbedSrc(null);
          showToast("This upload does not allow video playback here. Audio will continue.");
          return;
        }
        const rc = typeof d.info === "number" ? d.info : (typeof d.info === "string" ? Number(d.info) : NaN);
        void handleEmbedError(Number.isFinite(rc) ? rc : undefined);
        return;
      }
      const info = d.info;
      if (info && typeof info === "object") {
        if (typeof info.currentTime === "number") {
          embedTimeRef.current = info.currentTime;
          if (!videoPreviewMode) setCurTime(info.currentTime);
        }
        if (typeof info.duration === "number" && info.duration > 0 && !videoPreviewMode) setDuration(info.duration);
      }
      if (d.event === "onStateChange") {
        const st = Number(info);
        embedStateRef.current = st;
        if (videoPreviewMode) {
          if (st === 2) {
            const audio = audioRef.current;
            if (audio && !audio.paused && !audio.ended) embedSend("playVideo");
          } else if (st === 0) {
            const audio = audioRef.current;
            if (audio && !audio.paused && !audio.ended) {
              embedSend("seekTo", [audio.currentTime, true]);
              embedSend("playVideo");
            }
          }
          return;
        }
        if (st === 1) {
          stopEmbedPlaybackRetry();
          // Prepare the next song (and, if the audio path can serve it, leave
          // the iframe on the next transition) while this one plays.
          preloadNextRef.current();
          if (switchStartedAtRef.current) {
            const ms = Math.round(performance.now() - switchStartedAtRef.current);
            switchStartedAtRef.current = 0;
            pushPerf(`${switchTriggerRef.current} → sound ${ms}ms · embed (slow path)`);
          }
          if (playIntentRef.current) setPlaybackUi(true);
          else embedSend("pauseVideo"); // Ignore a late PLAYING event after the user pressed pause.
        } else if (st === 2) {
          if (!playIntentRef.current) setPlaybackUi(false);
          else embedSend("playVideo"); // Ignore a late PAUSED event after the user pressed play.
        }
        else if (st === 0) {
          embedStateRef.current = -1;
          switchTriggerRef.current = "song ended (embed)";
          switchStartedAtRef.current = performance.now();
          void advanceRef.current("auto");
        }
      }
    };
    window.addEventListener("message", onMsg);
    return () => {
      window.removeEventListener("message", onMsg);
      if (embedPollRef.current != null) { clearInterval(embedPollRef.current); embedPollRef.current = null; }
    };
  }, []);


  const togglePlay = useCallback(() => {
    const cur = currentRef.current;
    if (!cur) return;
    if (embedModeRef.current) {
      if (isPlaying) {
        setPlaybackUi(false);
        embedSend("pauseVideo");
      } else {
        setPlaybackUi(true);
        embedSend("unMute");
        embedSend("playVideo");
        if (cur.videoId) retryEmbedPlayback(cur.videoId);
      }
      return;
    }
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) {
      if (a.ended) { playbackGenerationRef.current += 1; a.currentTime = 0; }
      // A failed attempt can leave the element with no source or a stuck
      // error state (the embed fallback removes the src). Restart the full
      // playback chain instead of pressing play on a dead element.
      if (cur.source === "online" && cur.videoId && (a.error || !a.currentSrc)) { restartOnlinePlayback(); return; }
      setPlaybackUi(true);
      // One tap must be enough: keep intent alive across rejection and
      // let the retry loop + embed watchdog drive recovery, instead of
      // clearing intent here (which forced many Play taps on first play
      // and left the analyser unbuilt/flat until a refresh).
      const request = a.play();
      primeAudioAnalyser();
      void request.catch(() => { /* retry loop owns recovery */ });
      retryAudioPlayback(cur.id);
      if (cur.source === "online" && cur.videoId) armEmbedWatchdog(cur.videoId);
    } else {
      setPlaybackUi(false);
      a.pause();
    }
  }, [primeAudioAnalyser, showToast, isPlaying, retryAudioPlayback]);

  togglePlayRef.current = togglePlay;

  // Seed the NEXT track into an inactive, already-mounted audio deck while
  // the current song plays. At the transition, promote that exact element
  // so both its in-flight resolver request and buffered bytes are preserved.
  // Plain function (fresh closure per render) called from onTimeUpdate.
  const findNextPlaybackTrack = (): Track | undefined => {
    const cur = currentRef.current;
    if (!cur) return undefined;
    const q = queueRef.current;
    const idx = qIndexRef.current;
    let nextIdx = idx + 1;
    while (nextIdx < q.length && q[nextIdx]?.id === cur.id) nextIdx++;
    if (nextIdx < q.length) return q[nextIdx];
    if (settings.autoPlay && cur.source === "online" && cur.videoId) {
      const recs = autoNextItemsRef.current.get(cur.videoId) || [];
      return recs.find((t) => t.id !== cur.id && !q.some((x) => x.id === t.id));
    }
    return undefined;
  };

  // Warm a track in two cheap layers so a later tap starts instantly:
  // 1) Resolve the stream URL now (one small JSON fetch + browser resolve,
  //    deduped and cached for hours) — this removes the multi-second
  //    InnerTube resolve from the tap's critical path. The old Range
  //    bytes=0-0 fetch triggered a full server resolve just to discard
  //    1 byte, so it is gone.
  // 2) If a deck is free, also buffer bytes in it for a true zero-wait start.
  //    When both decks are busy we skip byte buffering (never evict) and
  //    rely on the warm URL cache, which is still instant.
  // `urgent` marks the interact/next-track warms (the ones a tap will need
  // right now); bulk screenful warms stay queued behind them.
  const warmTrackStream = (track: Track, urgent = false, eagerBytes = false) => {
    if (track.source !== "online" || !track.videoId) return;
    const key = qualityRef.current + ":" + track.videoId;
    const now = Date.now();
    const warmedAt = warmedStreamAtRef.current.get(key);
    if (warmedAt && now - warmedAt < 10 * 60 * 1000) return;
    warmedStreamAtRef.current.set(key, now);
    if (warmedStreamAtRef.current.size > 64) {
      const oldest = warmedStreamAtRef.current.keys().next().value;
      if (oldest) warmedStreamAtRef.current.delete(oldest);
    }
    void prefetchStreamUrl(track.videoId, qualityRef.current, { urgent }).catch(() => null);
    primeTrackAudio(track, eagerBytes);
  };

  // Warm the upcoming track as soon as playback starts, not only after the
  // current song has accumulated a large buffer cushion.
  const warmNextResolve = () => {
    const next = findNextPlaybackTrack();
    if (next) warmTrackStream(next, true, true);
  };

  const preloadNextTrack = () => {
    const cur = currentRef.current;
    if (!cur) return;
    const next = findNextPlaybackTrack();
    if (!next || next.id === cur.id || next.source === "local") return;
    if (preloadedNextIdRef.current === next.id) return;
    const resolved = resolveLocal(next);
    if (!resolved.videoId) return;
    preloadedNextIdRef.current = next.id;
    // warmTrackStream also starts a bounded browser-side media preload, so
    // the next track follows the exact same fast path as first-play choices.
    warmTrackStream(resolved, true, true);
  };
  preloadNextRef.current = preloadNextTrack;

  // Autoplay handoff, ahead of the end of the track.
  //
  // The media element's "ended" event only fires after the pipeline flushes the
  // tail, and the queue/radio work in advance() then runs before the next
  // element is told to play. Swapping a *prepared* deck ~150ms early skips both
  // steps, so the next song is already producing sound when this one stops.
  //
  // The timer is only an alarm clock: the callback re-checks the real position
  // (and re-arms if playback was seeked), so a stale timer can never cut a song
  // short.
  const tryPreRoll = () => {
    const a = audioRef.current;
    if (!a || embedModeRef.current || a.paused || !playIntentRef.current) return;
    const cur = currentRef.current;
    if (!cur) return;
    if (repeatRef.current === "one" || sleep.mode === "track") return;
    const d = a.duration;
    if (!Number.isFinite(d) || d < 2) return;
    const remaining = d - a.currentTime;
    if (remaining > 0.5) { armPreRoll(a); return; }
    if (remaining <= 0) return;
    const q = queueRef.current, idx = qIndexRef.current;
    let nextIndex = idx + 1;
    while (nextIndex < q.length && q[nextIndex]?.id === cur.id) nextIndex++;
    // Only a track that is already in the queue can be swapped in this early;
    // a fresh radio pick is appended by advance() at the real end.
    if (nextIndex >= q.length) return;
    const next = q[nextIndex];
    if (!next || next.id === cur.id || !preparedAudioFor(next)) return;
    switchTriggerRef.current = "pre-roll";
    switchStartedAtRef.current = performance.now();
    a.pause();
    startTrackImmediately(next, nextIndex);
  };

  const armPreRoll = (a: HTMLAudioElement) => {
    if (preRollTimerRef.current != null) return;
    const d = a.duration;
    if (!Number.isFinite(d) || d < 2) return;
    const remaining = d - a.currentTime;
    if (remaining > 4 || remaining < 0.05) return;
    // Aim 150ms before the end; the callback corrects for a seek.
    preRollTimerRef.current = window.setTimeout(() => {
      preRollTimerRef.current = null;
      tryPreRoll();
    }, Math.max(30, (remaining - 0.15) * 1000));
  };

  // Prime the next queue item immediately after a song is selected. This
  // covers the opening seconds of a track and newly-appended Autoplay picks;
  // waiting until onTimeUpdate's buffer threshold made early skips feel slow.
  useEffect(() => {
    if (!current || !playIntentRef.current) return;
    const next = findNextPlaybackTrack();
    if (!next) return;
    warmTrackStream(next, true, true);
    preloadNextTrack();
    // Also warm the URLs (not the bytes) of the next few queue entries.
    // URL resolution for an upcoming track costs one small fetch and is
    // cached for hours, so skips and autoplay transitions start instantly
    // instead of paying a cold resolve.
    const q = queueRef.current;
    for (let i = qIndexRef.current + 1; i < Math.min(q.length, qIndexRef.current + 4); i++) {
      const t = q[i];
      if (t && t.id !== current.id) warmTrackStream(t);
    }
  }, [current?.id, current?.videoId, qIndex, queue.length, settings.autoPlay, settings.quality]);

  const toggleShuffle = useCallback(() => {
    const q = queueRef.current, idx = qIndexRef.current, cur = q[idx];
    if (!cur || q.length < 2) { setShuffle((s) => !s); return; }
    if (!shuffle) {
      origQueueRef.current = q;
      const rest = q.filter((_, i) => i !== idx);
      setQueue([cur, ...shuffleArr(rest)]);
      setQIndex(0);
      setShuffle(true);
      showToast("Shuffle on");
    } else {
      const orig = origQueueRef.current || q;
      let ni = orig.findIndex((t) => t === cur);
      if (ni < 0) ni = orig.findIndex((t) => t.id === cur.id);
      setQueue(orig);
      setQIndex(ni >= 0 ? ni : 0);
      setShuffle(false);
      showToast("Shuffle off");
    }
  }, [shuffle, showToast]);

  const cycleRepeat = useCallback(() => {
    setRepeat((r) => {
      const nextR = r === "off" ? "all" : r === "all" ? "one" : "off";
      showToast(nextR === "one" ? "Repeat one" : nextR === "all" ? "Repeat all" : "Repeat off");
      return nextR;
    });
  }, [showToast]);

  /* ---------- keyboard shortcuts ---------- */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.isContentEditable ||
        target?.closest("input, textarea, select, button, a, [contenteditable='true'], [role='button'], [role='slider']")
      ) return;

      const key = event.key.toLowerCase();
      if (event.code === "Space" || event.key === " ") {
        event.preventDefault();
        togglePlay();
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        const delta = event.key === "ArrowUp" ? 0.05 : -0.05;
        setMuted(false);
        mutedRef.current = false;
        if (audioRef.current) audioRef.current.muted = false;
        setVolume((previous) => Math.round(Math.max(0, Math.min(1, previous + delta)) * 100) / 100);
        if (embedModeRef.current) embedSend("unMute");
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        handleNext();
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        handlePrev();
        return;
      }

      switch (key) {
        case "m": {
          event.preventDefault();
          const nextMuted = !mutedRef.current;
          mutedRef.current = nextMuted;
          setMuted(nextMuted);
          if (audioRef.current) audioRef.current.muted = nextMuted;
          if (embedModeRef.current) embedSend(nextMuted ? "mute" : "unMute");
          break;
        }
        case "l":
          event.preventDefault();
          setLyricsOpen((open) => !open);
          break;
        case "q":
          event.preventDefault();
          setQueueOpen((open) => !open);
          break;
        case "s":
          event.preventDefault();
          toggleShuffle();
          break;
        case "r":
          event.preventDefault();
          cycleRepeat();
          break;
        case "f": {
          const track = currentRef.current;
          if (!track) return;
          event.preventDefault();
          toggleFav(resolveLocal(track));
          break;
        }
        case "?":
          event.preventDefault();
          showToast("Shortcuts: Space Play/Pause · ↑/↓ Volume · ←/→ Previous/Next · M Mute · L Lyrics · Q Queue · S Shuffle · R Repeat · F Like");
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePlay, handleNext, handlePrev, toggleShuffle, cycleRepeat, toggleFav, resolveLocal, showToast]);

  /* audio events */
  const onPlaying = (event?: import("react").SyntheticEvent<HTMLAudioElement>) => {
    if ((event && event.currentTarget !== audioRef.current) || embedModeRef.current) return;
    if (audioPlaybackRetryRef.current != null) {
      window.clearInterval(audioPlaybackRetryRef.current);
      audioPlaybackRetryRef.current = null;
    }
    directCorsAttemptRef.current = false;
    clearEmbedWatchdog();
    setPlaybackHelp(false);
    setPlaybackUi(true);
    consecErrorsRef.current = 0;
    const cur = currentRef.current;
    if (cur) recordHistory(resolveLocal(cur));
    try {
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
    } catch { /* Media Session is optional */ }
    ensureAnalyser();
    void resumeAudioContext();
    if (switchStartedAtRef.current) {
      const ms = Math.round(performance.now() - switchStartedAtRef.current);
      switchStartedAtRef.current = 0;
      let source = "proxy";
      try {
        const src = audioRef.current?.currentSrc || "";
        if (src.startsWith("blob:")) source = "preloaded bytes";
        else if (!src.startsWith(location.origin)) source = "direct CDN";
        else if (src.includes("/api/audio")) source = "proxy";
        else if (!src) source = "local";
      } catch { /* diagnostics only */ }
      const line = `${switchTriggerRef.current} → sound ${ms}ms · ${source}`;
      pushPerf(line);
      if (perfDebug) {
        // eslint-disable-next-line no-console
        console.info(`[SubhuMusic] ${line}`);
      }
    }
    warmNextResolve();
    if (settings.sleepDefault > 0 && !defaultSleepAppliedRef.current) {
      defaultSleepAppliedRef.current = true;
      setSleep((s) => (s.mode === "off" ? { mode: "minutes", minutes: settings.sleepDefault, endsAt: Date.now() + settings.sleepDefault * 60000 } : s));
    }
  };
  // A failed preload is not final any more: the warm throttle used to block a
  // retry for 10 minutes, so one transient 502 meant the next transition paid a
  // full cold resolve (seconds of silence). Retry behind the current song.
  const schedulePreloadRetry = (key: string) => {
    // Also runs while the YouTube embed owns playback: a prepared audio deck is
    // what lets the next transition skip the iframe entirely.
    const videoId = key.split(":")[1];
    if (!videoId) return;
    const attempts = preloadRetryRef.current.get(key) || 0;
    if (attempts >= 3) return;
    preloadRetryRef.current.set(key, attempts + 1);
    warmedStreamAtRef.current.delete(key);
    preloadedNextIdRef.current = null;
    pushPerf(`preload failed ${videoId.slice(0, 6)}… retry ${attempts + 1}/3`);
    window.setTimeout(() => {
      if (embedModeRef.current || currentRef.current?.videoId === videoId) return;
      const next = findNextPlaybackTrack();
      const resolved = next && resolveLocal(next);
      if (!resolved?.videoId || resolved.videoId !== videoId) return;
      warmTrackStream(resolved, true, true);
      preloadNextTrack();
    }, 1500 + attempts * 2500);
  };

  // A preload served by /api/audio failed. Retrying the same proxy URL is what
  // turned one bad video into a permanent 6-9s transition (three futile retries
  // per track, then a cold browser resolve on every switch). Resolve the URL
  // the browser can load itself and re-point this deck at it instead.
  const recoverPreloadWithDirect = (key: string, deck: HTMLAudioElement) => {
    const [quality, videoId] = key.split(":");
    if (!videoId) return;
    markProxyRefused(videoId);
    // A deck is routed through Web Audio (that is what draws the spectrum), and
    // a tainted cross-origin stream reads as pure silence there. So a prepared
    // deck must hold an analysable URL — the same-origin proxy, a blob, or a
    // CORS-readable mirror — otherwise the visualiser dies for that track.
    void resolveDirectNow(videoId, quality || qualityRef.current, { requireCors: settings.visualizer })
      .then(async (entry) => {
        if (entry?.direct) return entry;
        if (!settings.visualizer) return null;
        // Nothing the analyser can read. Still prepare the deck from the
        // fastest URL: the analyser detaches and keeps the song audible, so the
        // transition stays instant and the badge reports the limit honestly.
        const fallback = await resolveDirectNow(videoId, quality || qualityRef.current).catch(() => null);
        if (fallback?.direct) pushPerf(`spectrum limited ${videoId.slice(0, 6)}…`);
        return fallback;
      })
      .then((entry) => {
      if (!entry?.direct) {
        // Not even a tainted URL: stop burning the retry budget on this video.
        preloadRetryRef.current.delete(key);
        pushPerf(`no playable source ${videoId.slice(0, 6)}…`);
        return;
      }
      if (deck === audioRef.current) return;
      if (!entry.cors && settings.visualizer && deckIsWebAudioRouted(deck)) { schedulePreloadRetry(key); return; }
      if (entry.cors) deck.crossOrigin = "anonymous";
      else deck.removeAttribute("crossorigin");
      deck.dataset.smPreloadKey = key;
      deck.src = entry.url;
      deck.load();
      playbackPreloadAudioRef.current.set(key, deck);
      preloadRetryRef.current.delete(key);
    }).catch(() => schedulePreloadRetry(key));
  };

  const onError = async (event?: import("react").SyntheticEvent<HTMLAudioElement>) => {
    const eventAudio = event?.currentTarget;
    if (eventAudio && eventAudio !== audioRef.current) {
      const preloadKey = eventAudio.dataset.smPreloadKey;
      if (preloadKey && playbackPreloadAudioRef.current.get(preloadKey) === eventAudio) {
        playbackPreloadAudioRef.current.delete(preloadKey);
      }
      delete eventAudio.dataset.smPreloadKey;
      if (preloadKey) {
        let usedProxy = false;
        try { usedProxy = (eventAudio.currentSrc || eventAudio.src || "").includes("/api/audio"); } catch { /* diagnostics only */ }
        if (usedProxy) recoverPreloadWithDirect(preloadKey, eventAudio);
        else schedulePreloadRetry(preloadKey);
      }
      return;
    }
    const cur = currentRef.current; const a = eventAudio || audioRef.current;
    if (!cur || !a || a !== audioRef.current) return;
    const generation = playbackGenerationRef.current;
    const stillCurrent = () => generation === playbackGenerationRef.current && currentRef.current?.id === cur.id;
    // Once the embed owns playback, element errors (aborted fetches etc.)
    // must not interfere with it.
    if (embedModeRef.current) return;
    clearEmbedWatchdog();
    // A blob source can fail if its object URL was released while the element
    // still referenced it. Recover through the proxy immediately rather than
    // walking the mirror/embed ladder.
    if (a.currentSrc.startsWith("blob:") && cur.source === "online" && cur.videoId) {
      a.crossOrigin = "anonymous";
      a.src = `/api/audio?videoId=${encodeURIComponent(cur.videoId)}&quality=${settings.quality}`;
      a.load();
      if (playIntentRef.current) a.play().catch(() => { /* retry loop owns failures */ });
      retryAudioPlayback(cur.id);
      armEmbedWatchdog(cur.videoId);
      return;
    }
    // The proxy stream itself was refused for this video. Remember that, so the
    // next preload or play goes to a browser-resolved URL first instead of
    // spending the error ladder (and a mirror race) every single time.
    if (cur.source === "online" && cur.videoId) {
      let usedProxy = false;
      try { usedProxy = (a.currentSrc || a.src || "").includes("/api/audio"); } catch { /* diagnostics only */ }
      if (usedProxy) {
        markProxyRefused(cur.videoId);
        void resolveDirectNow(cur.videoId, settings.quality).catch(() => null);
      }
    }
    if (directCorsAttemptRef.current && !directNoCorsTriedRef.current && directAudioUrlRef.current) {
      directCorsAttemptRef.current = false;
      directNoCorsTriedRef.current = true;
      detachAnalyser();
      a.removeAttribute("crossorigin");
      a.src = directAudioUrlRef.current;
      a.load();
      if (playIntentRef.current) a.play().catch(() => {});
      if (cur.id) retryAudioPlayback(cur.id);
      armEmbedWatchdog(cur.videoId || "");
      return;
    }
    // Staged recovery: each failure advances one stage, so a dead direct CDN
    // URL (expired or IP-mismatched) retries through the proxy immediately
    // instead of blocking on slow mirror discovery first.
    if (cur.source === "online" && cur.videoId) {
      const stage = fallbackStageRef.current;
      fallbackStageRef.current += 1;
      fallbackTriedRef.current = true;
      if (stage === 0 && directAudioUrlRef.current && !proxyRefusedFor(cur.videoId)) {
        // A browser-resolved CDN URL failed. The same-origin proxy resolves
        // with the server's own session and is usually already warm.
        directAudioUrlRef.current = null;
        directCorsAttemptRef.current = false;
        directNoCorsTriedRef.current = false;
        a.crossOrigin = "anonymous";
        a.src = `/api/audio?videoId=${encodeURIComponent(cur.videoId)}&quality=${settings.quality}`;
        a.load();
        if (playIntentRef.current) a.play().catch(() => { /* next stage owns failures */ });
        retryAudioPlayback(cur.id);
        armEmbedWatchdog(cur.videoId);
        void prefetchStreamUrl(cur.videoId, settings.quality, { urgent: true }).catch(() => null);
        return;
      }
      const playDirect = (url: string) => {
        if (!stillCurrent()) return;
        // First try a CORS-readable media request. Mirrors and some home
        // resolvers allow this, in which case Web Audio can read the real
        // spectrum. If the source rejects CORS, onError retries the same URL
        // without CORS so playback still works (but cannot be analysed).
        directAudioUrlRef.current = url;
        directCorsAttemptRef.current = true;
        directNoCorsTriedRef.current = false;
        a.crossOrigin = "anonymous";
        a.src = url;
        a.load();
        if (playIntentRef.current) a.play().catch(() => { if (stillCurrent()) void onError(); });
      };
      // 1) Home resolver (if configured) — the only path for tracks
      //    YouTube blocks from datacenter IPs. A server-resolved direct
      //    URL can't be used here: googlevideo URLs are IP-locked to the
      //    server that requested them, so they 403 from this device.
      if (stage <= 1 && isCustomResolverConfigured()) {
        const url = await resolveViaCustomResolver(cur.videoId, 4000).catch(() => null);
        if (!stillCurrent()) return;
        if (url) { resolveErrorRef.current = null; playDirect(url); armEmbedWatchdog(cur.videoId); return; }
      }
      // 2) Public mirror instances (Piped/Invidious), resolved from this
      //    device — different networks than the Vercel server, so they can
      //    succeed where the hosted proxy is bot-walled. Hold the embed
      //    watchdog while the race is in flight.
      if (stage <= 2) {
        // Reuse a direct URL this tab already resolved (the preload path
        // resolves in the background), unless it is the URL that just failed.
        const known = getCachedStreamUrl(cur.videoId, settings.quality);
        if (known?.direct && (known.cors || !settings.visualizer) && known.url !== directAudioUrlRef.current) {
          resolveErrorRef.current = null;
          playDirect(known.url);
          armEmbedWatchdog(cur.videoId);
          return;
        }
        mirrorRacingRef.current = true;
        // Caches the result, so this device only pays the race once per video.
        // Prefer a URL the analyser can read; fall back to one that merely plays.
        let mirrorEntry = await resolveDirectNow(cur.videoId, settings.quality, { requireCors: settings.visualizer })
          .catch(() => null);
        if (!mirrorEntry?.direct) mirrorEntry = await resolveDirectNow(cur.videoId, settings.quality).catch(() => null);
        if (!stillCurrent()) { mirrorRacingRef.current = false; return; }
        mirrorRacingRef.current = false;
        if (mirrorEntry?.direct) { resolveErrorRef.current = null; playDirect(mirrorEntry.url); armEmbedWatchdog(cur.videoId); return; }
      }
      // 3) Retry the server proxy once (it re-resolves fresh each time).
      // Restore CORS mode + analyser wiring explicitly: an earlier
      // no-CORS attempt may have removed the attribute, which would leave
      // this same-origin retry unanalysable for the rest of the track.
      if (stage <= 3 && !proxyRefusedFor(cur.videoId)) {
        a.crossOrigin = "anonymous";
        a.src = `/api/audio?videoId=${encodeURIComponent(cur.videoId)}&quality=${settings.quality}`;
        a.load();
        if (playIntentRef.current) a.play().catch(() => {});
        retryAudioPlayback(cur.id);
        armEmbedWatchdog(cur.videoId);
        return;
      }
    }
    // Last resort for online tracks: the YouTube embed player (plays
    // from the user's own connection; may show a YouTube ad). Tried
    // only after the server proxy and home resolver both failed.
    if (cur.source === "online" && cur.videoId && !embedTriedRef.current && !embedModeRef.current) {
      startEmbed(cur.videoId);
      return;
    }
    consecErrorsRef.current += 1;
    const why = cur.source === "online"
      ? (isCustomResolverConfigured()
          ? "Couldn't play — your home resolver didn't answer. Check Settings → Playback, then try again."
          : "YouTube blocks this song on the web version. It plays in the SubhuMusic Android app.")
      : (resolveErrorRef.current || "Couldn't play this track. It may be unavailable in your region.");
    if (consecErrorsRef.current < 3 && queueRef.current.length > 1) {
      showToast(`${why} Skipping…`);
      void advance("auto");
    } else {
      setPlaybackUi(false);
      setPlaybackHelp(true);
      showToast(why);
    }
  };

  /* sleep timer countdown */
  useEffect(() => {
    if (sleep.mode !== "minutes" || !sleep.endsAt) return;
    const id = window.setInterval(() => {
      setNowTick(Date.now());
      if (Date.now() >= sleep.endsAt!) {
        window.clearInterval(id);
        setSleep({ mode: "off", endsAt: null, minutes: 0 });
        playIntentRef.current = false;
        audioRef.current?.pause();
        if (embedModeRef.current) embedSend("pauseVideo");
        showToast("Sleep timer finished");
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [sleep, showToast]);

  /* auto-apply default speed */
  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = speed; if (embedModeRef.current) embedSend("setPlaybackRate", [speed]); }, [speed]);

  // The muted video follows the native audio clock. The native stream remains
  // the only audible source, so the spectrum analyser receives real samples.
  useEffect(() => {
    if (!videoMode || embedModeRef.current) return;
    embedSend("mute");
    embedSend("setVolume", [0]);
    embedSend("setPlaybackRate", [speed]);
    const audio = audioRef.current;
    if (audio && !audio.paused && !audio.ended && isPlaying && playerOpen) {
      embedSend("seekTo", [audio.currentTime, true]);
      embedSend("playVideo");
    } else {
      embedSend("pauseVideo");
    }
  }, [videoMode, isPlaying, playerOpen, speed, current?.id]);

  /* ---------- home ---------- */
  const loadHome = useCallback(async () => {
    setHomeLoading(true); setHomeError(null);
    try {
      const r = await apiHome();
      setHomeShelves(r.shelves);
    } catch (e: any) {
      setHomeError(e.message || "Couldn't load music right now.");
    } finally { setHomeLoading(false); }
  }, []);
  useEffect(() => { void loadHome(); }, [loadHome]);

  /* ---------- local music ---------- */
  const hydrateLocal = useCallback(async () => {
    setLocalLoading(true);
    try {
      const stored = await idbAll();
      const tracks: Track[] = await Promise.all(stored.map(async (s) => {
        const url = URL.createObjectURL(s.file);
        const meta = await parseLocalFile(s.file, s.name).catch((): Partial<Track> => ({}));
        const thumb = meta.thumbnail && !String(meta.thumbnail).startsWith("blob:") ? meta.thumbnail : (s.meta?.thumbnail && !String(s.meta.thumbnail).startsWith("blob:") ? s.meta.thumbnail : meta.thumbnail);
        const dur = s.meta?.duration || (await probeDuration(url).catch(() => undefined));
        return {
          id: `local:${s.id}`, localId: s.id, source: "local" as const, localUrl: url,
          title: meta.title || s.meta?.title || s.name.replace(/\.[^.]+$/, ""),
          artist: meta.artist || s.meta?.artist || "Unknown artist",
          album: meta.album || s.meta?.album,
          thumbnail: thumb && String(thumb).startsWith("blob:") ? thumb : undefined,
          duration: dur, durationLabel: dur ? fmtTime(dur) : undefined,
        };
      }));
      setLocalTracks(tracks);
    } finally { setLocalLoading(false); }
  }, []);
  useEffect(() => { void hydrateLocal(); }, [hydrateLocal]);

  // restore saved queue (online tracks resolve; local ones re-link when files load)
  const queueRestoredRef = useRef(false);
  useEffect(() => {
    if (queueRestoredRef.current || localLoading) return;
    queueRestoredRef.current = true;
    const saved = load<{ queue: Track[]; index: number } | null>("sm_queue", null);
    if (saved && saved.queue?.length) {
      setQueue(saved.queue.map((t) => resolveLocal(t, localTracks)));
      setQIndex(Math.min(saved.index || 0, saved.queue.length - 1));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localLoading]);
  useEffect(() => {
    if (queue.length) save("sm_queue", { queue: queue.map(sanitizeTrack), index: qIndex });
  }, [queue, qIndex]);

  const addLocalFiles = useCallback(async (files: File[]) => {
    const audioFiles = files.filter((f) => f.type.startsWith("audio/") || /\.(mp3|m4a|aac|ogg|opus|flac|wav|webm)$/i.test(f.name));
    if (!audioFiles.length) { showToast("No audio files found in that selection."); return; }
    showToast(`Adding ${audioFiles.length} track${audioFiles.length > 1 ? "s" : ""}…`);
    const added: Track[] = [];
    for (const file of audioFiles) {
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
      const meta = await parseLocalFile(file, file.name).catch((): Partial<Track> => ({}));
      await idbPut({ id, file, name: file.name, size: file.size, addedAt: Date.now(), meta: { title: meta.title, artist: meta.artist, album: meta.album } });
      const url = URL.createObjectURL(file);
      const dur = await probeDuration(url).catch(() => undefined);
      added.push({
        id: `local:${id}`, localId: id, source: "local", localUrl: url,
        title: meta.title || file.name.replace(/\.[^.]+$/, ""), artist: meta.artist || "Unknown artist",
        album: meta.album, thumbnail: meta.thumbnail, duration: dur, durationLabel: dur ? fmtTime(dur) : undefined,
      });
    }
    setLocalTracks((prev) => [...prev, ...added]);
    showToast(`Added ${added.length} local track${added.length > 1 ? "s" : ""} — saved on this device`);
  }, [showToast]);

  const removeLocal = useCallback(async (t: Track) => {
    if (t.localId) await idbDelete(t.localId);
    if (t.localUrl) URL.revokeObjectURL(t.localUrl);
    setLocalTracks((prev) => prev.filter((x) => x.id !== t.id));
    showToast("Removed local track");
  }, [showToast]);

  /* ---------- search ---------- */
  const doSearch = useCallback(async (term: string, filter = searchFilter) => {
    const query = term.trim();
    if (!query) return;
    setSearchQuery(query);
    setView("search");
    setSearchLoading(true); setSearchError(null); setSearchFocused(false); setSuggestions([]);
    try {
      const r = await apiSearch(query, filter);
      setSearchItems(r.items);
      setSearchTop(r.top);
      if (!r.items.length) setSearchError("No results found. Try a different spelling or artist.");
    } catch (e: any) {
      setSearchError(e.message || "Search failed — check your connection and try again.");
      setSearchItems([]); setSearchTop(null);
    } finally { setSearchLoading(false); }
  }, [searchFilter]);

  useEffect(() => {
    if (!searchFocused || searchInput.trim().length < 2) { setSuggestions([]); setSuggestItems([]); return; }
    const id = window.setTimeout(async () => {
      try {
        const r = await apiSuggestions(searchInput.trim());
        setSuggestions(r.suggestions);
        setSuggestItems(r.items);
        setSuggestSel(-1);
      } catch { /* silent */ }
    }, 180);
    return () => window.clearTimeout(id);
  }, [searchInput, searchFocused]);

  const applySearchFilter = (f: string) => {
    setSearchFilter(f);
    if (searchQuery) void doSearch(searchQuery, f);
  };

  /* ---------- detail / browse ---------- */
  const openCollection = useCallback(async (item: Collection) => {
    setPlayerOpen(false);
    setView("detail"); setDetailLoading(true);
    setDetail({ title: item.title, subtitle: item.subtitle, thumbnail: item.thumbnail, round: item.kind === "artist", kindLabel: item.kind, songs: [], shelves: [] });
    try {
      const r = await apiBrowse(item.browseId);
      const songs = r.items.filter(isSong).map(toTrack);
      const shelves = (r.shelves || []).filter((s) => s.items.some((i) => !isSong(i)) || !songs.length);
      setDetail({
        title: r.header?.title || item.title,
        subtitle: r.header?.subtitle || item.subtitle,
        thumbnail: r.header?.thumbnail || item.thumbnail,
        round: item.kind === "artist",
        kindLabel: item.kind,
        songs, shelves,
        browseId: item.browseId,
      });
    } catch (e: any) {
      showToast(e.message || "Couldn't open this page.");
    } finally { setDetailLoading(false); }
  }, [showToast]);

  const openPlaylistDetail = (pl: Playlist) => {
    setDetail({
      title: pl.name, subtitle: `${pl.tracks.length} songs`, kindLabel: "Playlist",
      thumbnail: pl.tracks.find((t) => t.thumbnail)?.thumbnail,
      songs: pl.tracks.map((t) => resolveLocal(t)), shelves: [], customPlaylistId: pl.id,
    });
    setView("detail");
  };

  /* ---------- lyrics ---------- */
  useEffect(() => {
    if ((!lyricsOpen && !visualizerPipOpen) || !current) return;
    const key = [current.id, current.title, current.artist, current.duration ?? ""].join("|");
    if (lyricLoadedRef.current === key) return;
    const requestId = ++lyricRequestRef.current;
    lyricForRef.current = key;
    setLyricsLoading(true);
    setLyricLines(null);
    setLyricsSynced(false);
    let active = true;
    const isCurrentRequest = () =>
      active && requestId === lyricRequestRef.current && lyricForRef.current === key;
    fetchLyrics(current).then((r) => {
      if (!isCurrentRequest()) return;
      if (r && r.lines.length) { setLyricLines(r.lines); setLyricsSynced(r.synced); }
      else { setLyricLines([]); setLyricsSynced(false); }
      lyricLoadedRef.current = key;
    }).catch(() => {
      if (!isCurrentRequest()) return;
      setLyricLines([]);
      setLyricsSynced(false);
      lyricLoadedRef.current = key;
    }).finally(() => {
      if (isCurrentRequest()) setLyricsLoading(false);
    });
    return () => {
      active = false;
      if (lyricRequestRef.current === requestId) {
        lyricRequestRef.current += 1;
        if (lyricLoadedRef.current !== key) lyricForRef.current = null;
      }
    };
  }, [lyricsOpen, visualizerPipOpen, current?.id, current?.title, current?.artist, current?.duration, lyricsRetry]);

  const activeLyricIdx = useMemo(() => {
    if (!lyricsSynced || !lyricLines) return -1;
    let idx = -1;
    for (let i = 0; i < lyricLines.length; i++) {
      const lt = lyricLines[i].time;
      if (lt != null && lt <= curTime) idx = i; else if (lt != null && lt > curTime) break;
    }
    return idx;
  }, [lyricLines, lyricsSynced, curTime]);

  useEffect(() => {
    if (activeLyricIdx < 0 || !lyricsOpen) return;
    const panel = lyricsPanelRef.current;
    const el = panel?.querySelector<HTMLElement>(`[data-lyric="${activeLyricIdx}"]`);
    if (panel && el) {
      const panelRect = panel.getBoundingClientRect();
      const lineRect = el.getBoundingClientRect();
      const top = panel.scrollTop + lineRect.top - panelRect.top - panel.clientHeight / 2 + lineRect.height / 2;
      const distance = Math.abs(panel.scrollTop - top);
      panel.scrollTo({ top, behavior: distance > panel.clientHeight * 0.85 ? "smooth" : "auto" });
    }
  }, [activeLyricIdx, lyricsOpen]);

  /* ---------- visualizer ---------- */
  useEffect(() => {
    if ((!playerOpen && !visualizerPipOpen) || !settings.visualizer) return;
    const BAR_COUNT = 24;
    const FRAME_INTERVAL = 1000 / (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 18 : 30);
    let lastFrameAt = 0;
    let raf = 0;
    let activeAnalyser: AnalyserNode | null = null;
    let frequencyData = new Uint8Array(0);
    let silentSince = 0;
    const levels = new Float32Array(BAR_COUNT);
    const peaks = new Float32Array(BAR_COUNT);
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    let lastDrawErrorAt = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      try {
      const audioElement = audioRef.current;
      const audioPlaying = !!audioElement && !audioElement.paused && !audioElement.ended && !embedModeRef.current;
      const frameAt = performance.now();
      if (frameAt - lastFrameAt < FRAME_INTERVAL) return;
      lastFrameAt = frameAt;
      const canvas = canvasRef.current;
      const rect = canvas?.getBoundingClientRect();
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx && rect && rect.width > 0 && rect.height > 0) {
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const pixelWidth = Math.max(1, Math.round(rect.width * dpr));
        const pixelHeight = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
          canvas.width = pixelWidth;
          canvas.height = pixelHeight;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const w = rect.width;
        const h = rect.height;
        const center = h * 0.51;
        const maxBarHeight = h * 0.46;
        const analyser = analyserRef.current;
        if (analyser && analyser !== activeAnalyser) {
          activeAnalyser = analyser;
          frequencyData = new Uint8Array(analyser.frequencyBinCount);
        }
        if (analyser && audioPlaying && frequencyData.length) analyser.getByteFrequencyData(frequencyData);

        ctx.clearRect(0, 0, w, h);
        const glow = ctx.createRadialGradient(w * 0.5, center, 2, w * 0.5, center, w * 0.62);
        glow.addColorStop(0, rgba(accent, 0.16));
        glow.addColorStop(1, rgba(accent, 0));
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);

        const vizAccent = settings.visualizerColor === "White" ? "#ffffff" : (settings.visualizerColor === "Cover" && dynamicColor ? dynamicColor : accent);
        const gradient = ctx.createLinearGradient(0, center - maxBarHeight, 0, center + maxBarHeight);
        if (settings.visualizerColor === "Spectrum") {
          gradient.addColorStop(0, "#ff729c");
          gradient.addColorStop(0.25, "#ffc86b");
          gradient.addColorStop(0.5, "#69d7ac");
          gradient.addColorStop(0.75, "#63c9ff");
          gradient.addColorStop(1, "#b99aff");
        } else {
          gradient.addColorStop(0, "#ffffff");
          gradient.addColorStop(0.2, vizAccent);
          gradient.addColorStop(0.55, rgba(vizAccent, 0.78));
          gradient.addColorStop(1, rgba(vizAccent, 0.16));
        }
        const totalWidth = Math.min(w - 28, 1080);
        const left = Math.max(14, (w - totalWidth) / 2);
        const gap = Math.max(2, totalWidth / BAR_COUNT * 0.24);
        const barWidth = Math.max(2, (totalWidth - gap * (BAR_COUNT - 1)) / BAR_COUNT);
        const sampleRate = analyser?.context.sampleRate || 48000;
        const binHz = sampleRate / (analyser?.fftSize || 2048);
        const minHz = 35;
        const maxHz = Math.min(16000, sampleRate * 0.46);
        let sampledPeak = 0;
        for (let i = 0; i < BAR_COUNT; i++) {
          let target = 0.025;
          if (analyser && audioPlaying && frequencyData.length) {
            // Logarithmic bands give bass notes enough space while retaining
            // detail in mids and treble. RMS follows sustained notes; peak
            // response catches drum hits and sharp transients.
            const startHz = minHz * Math.pow(maxHz / minHz, i / BAR_COUNT);
            const endHz = minHz * Math.pow(maxHz / minHz, (i + 1) / BAR_COUNT);
            const start = Math.max(1, Math.min(frequencyData.length - 1, Math.floor(startHz / binHz)));
            const end = Math.max(start + 1, Math.min(frequencyData.length, Math.ceil(endHz / binHz)));
            let squareSum = 0;
            let peak = 0;
            let samples = 0;
            for (let bin = start; bin < end; bin++) {
              const value = frequencyData[bin];
              squareSum += value * value;
              if (value > peak) peak = value;
              samples++;
            }
            const rms = samples ? Math.sqrt(squareSum / samples) : 0;
            const raw = Math.max(0, Math.min(1, (peak * 0.28 + rms * 0.72) / 255));
            // Keep the response tied to measured band energy. A gentle power
            // curve lifts quiet detail without making every bar move together.
            if (peak > sampledPeak) sampledPeak = peak;
            target = Math.pow(raw, 0.78);
          } else {
            // No samples means no fake "music-reactive" movement. This is
            // especially important for cross-origin YouTube iframe playback,
            // whose audio cannot be read by this page.
            target = 0.018;
          }
          const attack = target > levels[i] ? 0.62 : 0.20;
          levels[i] += (target - levels[i]) * (reducedMotion ? 1 : attack);
          peaks[i] = Math.max(levels[i], peaks[i] - (reducedMotion ? 0 : 0.028));
        }

        if (audioPlaying && sampledPeak > 1) {
          lastVisualizerSignalAtRef.current = frameAt;
          if (!visualizerSignalRef.current) {
            visualizerSignalRef.current = true;
            setVisualizerSignal(true);
          }
        } else if (!audioPlaying || (visualizerSignalRef.current && frameAt - lastVisualizerSignalAtRef.current > 1400)) {
          if (visualizerSignalRef.current) {
            visualizerSignalRef.current = false;
            setVisualizerSignal(false);
          }
        }

        // Watchdog: the element is playing and the context claims to be
        // running, yet every frequency bin is exactly zero for seconds.
        // That means the graph is wired to a stale/silent source (replaced
        // capture track, dropped edge, frozen context) — rebuild it instead
        // of showing flat bars until reload. Skipped for sources that
        // cannot be analysed anyway (cross-origin without CORS).
        if (audioPlaying && audioElement && audioElement.readyState >= 2) {
          if (!analyser) {
            // No graph at all (never built, or detached by a gate): rebuild
            // lazily from the loop instead of staying flat until the next
            // track change or reload. Throttled to ~1.2s; ensureAnalyser
            // itself applies the embed/CORS/mobile gates.
            if (!silentSince) silentSince = frameAt;
            else if (frameAt - silentSince > 1200) {
              silentSince = frameAt;
              ensureAnalyserRef.current();
            }
          } else if (analyser.context.state !== "running") {
            silentSince = 0;
            recoverAnalyserRef.current();
          } else if (sampledPeak > 1) {
            silentSince = 0;
          } else {
            if (!silentSince) silentSince = frameAt;
            const src = audioElement.currentSrc || "";
            const readable = !src || src.startsWith(window.location.origin) || src.startsWith("blob:") || audioElement.crossOrigin === "anonymous";
            if (readable && frameAt - silentSince > 3000) {
              silentSince = frameAt;
              recoverAnalyserRef.current();
            }
          }
        } else {
          silentSince = 0;
        }

        const style = settings.visualizerStyle;
        ctx.globalAlpha = 0.92;
        ctx.strokeStyle = gradient;
        ctx.fillStyle = gradient;
        if (style === "Wave") {
          ctx.beginPath();
          for (let i = 0; i < BAR_COUNT; i++) {
            const x = left + (i / (BAR_COUNT - 1)) * totalWidth;
            const y = center - Math.max(3, levels[i] * maxBarHeight);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.lineWidth = 3;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.shadowColor = vizAccent;
          ctx.shadowBlur = 12;
          ctx.stroke();
          ctx.shadowBlur = 0;
          ctx.globalAlpha = 0.24;
          ctx.beginPath();
          for (let i = 0; i < BAR_COUNT; i++) {
            const x = left + (i / (BAR_COUNT - 1)) * totalWidth;
            const y = center + Math.max(3, levels[i] * maxBarHeight * 0.72);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (style === "Ring") {
          const cx = w / 2, cy = h / 2, baseRadius = Math.min(w, h) * 0.22;
          ctx.save();
          ctx.translate(cx, cy);
          for (let i = 0; i < BAR_COUNT; i++) {
            const angle = (i / BAR_COUNT) * Math.PI * 2 - Math.PI / 2;
            const bar = Math.max(3, levels[i] * maxBarHeight * 0.55);
            ctx.save();
            ctx.rotate(angle);
            ctx.beginPath();
            ctx.roundRect(-Math.max(1.5, barWidth * 0.32), -baseRadius - bar, Math.max(3, barWidth * 0.64), bar, 3);
            ctx.fill();
            ctx.restore();
          }
          ctx.beginPath();
          ctx.arc(0, 0, baseRadius - 5, 0, Math.PI * 2);
          ctx.globalAlpha = 0.16;
          ctx.fill();
          ctx.restore();
        } else if (style === "Pulse") {
          const average = levels.reduce((sum, value) => sum + value, 0) / BAR_COUNT;
          const radius = Math.min(w, h) * (0.14 + average * 0.25);
          ctx.save();
          ctx.shadowColor = vizAccent;
          ctx.shadowBlur = isPlaying ? 28 : 8;
          ctx.beginPath();
          ctx.arc(w / 2, h / 2, radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.globalAlpha = 0.58;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(w / 2, h / 2, radius + 10 + average * 14, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.fillStyle = rgba(vizAccent, 0.25);
          ctx.fillRect(left, center, totalWidth, 1);
          if (style === "Glow") {
            ctx.shadowColor = vizAccent;
            ctx.shadowBlur = 14;
          }
          for (let i = 0; i < BAR_COUNT; i++) {
            const height = Math.max(4, levels[i] * maxBarHeight);
            const x = left + i * (barWidth + gap);
            const radius = Math.min(barWidth / 2, 5);
            ctx.globalAlpha = 0.92;
            ctx.fillStyle = gradient;
            ctx.beginPath();
            ctx.roundRect(x, center - height, barWidth, height, radius);
            ctx.fill();
            ctx.globalAlpha = 0.52;
            ctx.beginPath();
            ctx.roundRect(x, center + 7, barWidth, Math.max(3, height * 0.66), radius);
            ctx.fill();
            if (style === "Bars") {
              const peakY = center - Math.max(5, peaks[i] * maxBarHeight) - 4;
              ctx.globalAlpha = 0.72;
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(x, peakY, barWidth, 2);
            }
          }
          ctx.shadowBlur = 0;
        }
        ctx.globalAlpha = 1;
      }
      } catch {
        // Keep the animation loop alive even if a browser temporarily loses
        // its canvas/Web Audio context during a tab or audio-focus transition.
        const now = performance.now();
        const audio = audioRef.current;
        if (audio && !audio.paused && !audio.ended && now - lastDrawErrorAt > 1500) {
          lastDrawErrorAt = now;
          recoverAnalyserRef.current();
        }
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [playerOpen, visualizerPipOpen, settings.visualizer, isPlaying, accent, settings.visualizerStyle, settings.visualizerColor, dynamicColor]);

  useEffect(() => {
    if (!visualizerPipOpen || !settings.visualizer) return;
    const pipWindow = visualizerPipWindowRef.current;
    const canvas = visualizerPipCanvasRef.current;
    if (!pipWindow || pipWindow.closed || !canvas) return;

    const BAR_COUNT = 24;
    const FRAME_INTERVAL = 1000 / (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 18 : 30);
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const levels = new Float32Array(BAR_COUNT);
    const peaks = new Float32Array(BAR_COUNT);
    let frequencyData = new Uint8Array(0);
    let activeAnalyser: AnalyserNode | null = null;
    let frameId = 0;
    let lastFrameAt = 0;
    let silentSince = 0;

    let lastDrawErrorAt = 0;
    const draw = () => {
      if (pipWindow.closed || visualizerPipCanvasRef.current !== canvas) return;
      frameId = pipWindow.requestAnimationFrame(draw);
      try {
      const frameAt = performance.now();
      if (frameAt - lastFrameAt < FRAME_INTERVAL) return;
      lastFrameAt = frameAt;

      const ctx = canvas.getContext("2d");
      const rect = canvas.getBoundingClientRect();
      const audio = audioRef.current;
      const audioPlaying = !!audio && !audio.paused && !audio.ended && !embedModeRef.current;
      const analyser = analyserRef.current;
      if (analyser && analyser !== activeAnalyser) {
        activeAnalyser = analyser;
        frequencyData = new Uint8Array(analyser.frequencyBinCount);
      }
      if (analyser && audioPlaying && frequencyData.length) analyser.getByteFrequencyData(frequencyData);
      let sampledPeak = 0;

      if (ctx && rect.width > 0 && rect.height > 0) {
        const dpr = Math.min(pipWindow.devicePixelRatio || 1, 1.5);
        const pixelWidth = Math.max(1, Math.round(rect.width * dpr));
        const pixelHeight = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
          canvas.width = pixelWidth;
          canvas.height = pixelHeight;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const w = rect.width;
        const h = rect.height;
        const center = h * 0.51;
        const maxBarHeight = h * 0.46;
        const glow = ctx.createRadialGradient(w * 0.5, center, 2, w * 0.5, center, w * 0.62);
        glow.addColorStop(0, rgba(accent, 0.16));
        glow.addColorStop(1, rgba(accent, 0));
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);

        const vizAccent = settings.visualizerColor === "White" ? "#ffffff"
          : settings.visualizerColor === "Cover" && dynamicColor ? dynamicColor : accent;
        const gradient = ctx.createLinearGradient(0, center - maxBarHeight, 0, center + maxBarHeight);
        if (settings.visualizerColor === "Spectrum") {
          gradient.addColorStop(0, "#ff729c");
          gradient.addColorStop(0.25, "#ffc86b");
          gradient.addColorStop(0.5, "#69d7ac");
          gradient.addColorStop(0.75, "#63c9ff");
          gradient.addColorStop(1, "#b99aff");
        } else {
          gradient.addColorStop(0, "#ffffff");
          gradient.addColorStop(0.2, vizAccent);
          gradient.addColorStop(0.55, rgba(vizAccent, 0.78));
          gradient.addColorStop(1, rgba(vizAccent, 0.16));
        }

        const totalWidth = Math.min(w - 28, 1080);
        const left = Math.max(14, (w - totalWidth) / 2);
        const gap = Math.max(2, totalWidth / BAR_COUNT * 0.24);
        const barWidth = Math.max(2, (totalWidth - gap * (BAR_COUNT - 1)) / BAR_COUNT);
        const sampleRate = analyser?.context.sampleRate || 48000;
        const binHz = sampleRate / (analyser?.fftSize || 2048);
        const minHz = 35;
        const maxHz = Math.min(16000, sampleRate * 0.46);

        sampledPeak = 0;
        for (let i = 0; i < BAR_COUNT; i++) {
          let target = 0.025;
          if (analyser && audioPlaying && frequencyData.length) {
            const startHz = minHz * Math.pow(maxHz / minHz, i / BAR_COUNT);
            const endHz = minHz * Math.pow(maxHz / minHz, (i + 1) / BAR_COUNT);
            const start = Math.max(1, Math.min(frequencyData.length - 1, Math.floor(startHz / binHz)));
            const end = Math.max(start + 1, Math.min(frequencyData.length, Math.ceil(endHz / binHz)));
            let squareSum = 0;
            let peak = 0;
            let samples = 0;
            for (let bin = start; bin < end; bin++) {
              const value = frequencyData[bin];
              squareSum += value * value;
              if (value > peak) peak = value;
              samples++;
            }
            const rms = samples ? Math.sqrt(squareSum / samples) : 0;
            const raw = Math.max(0, Math.min(1, (peak * 0.28 + rms * 0.72) / 255));
            if (peak > sampledPeak) sampledPeak = peak;
            target = Math.pow(raw, 0.78);
          } else {
            target = 0.018;
          }
          const attack = target > levels[i] ? 0.62 : 0.20;
          levels[i] += (target - levels[i]) * (reducedMotion ? 1 : attack);
          peaks[i] = Math.max(levels[i], peaks[i] - (reducedMotion ? 0 : 0.028));
        }

        // Same silent-graph watchdog as the main canvas (see there).
        if (audioPlaying && audio && audio.readyState >= 2) {
          if (!analyser) {
            // No graph at all: rebuild lazily (see main canvas watchdog).
            if (!silentSince) silentSince = frameAt;
            else if (frameAt - silentSince > 1200) {
              silentSince = frameAt;
              ensureAnalyserRef.current();
            }
          } else if (analyser.context.state !== "running") {
            silentSince = 0;
            recoverAnalyserRef.current();
          } else if (sampledPeak > 1) {
            silentSince = 0;
          } else {
            if (!silentSince) silentSince = frameAt;
            const src = audio.currentSrc || "";
            const readable = !src || src.startsWith(window.location.origin) || src.startsWith("blob:") || audio.crossOrigin === "anonymous";
            if (readable && frameAt - silentSince > 3000) {
              silentSince = frameAt;
              recoverAnalyserRef.current();
            }
          }
        } else {
          silentSince = 0;
        }

        const style = settings.visualizerStyle;
        ctx.globalAlpha = 0.92;
        ctx.strokeStyle = gradient;
        ctx.fillStyle = gradient;
        if (style === "Wave") {
          ctx.beginPath();
          for (let i = 0; i < BAR_COUNT; i++) {
            const x = left + (i / (BAR_COUNT - 1)) * totalWidth;
            const y = center - Math.max(3, levels[i] * maxBarHeight);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.lineWidth = 3;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.shadowColor = vizAccent;
          ctx.shadowBlur = 12;
          ctx.stroke();
          ctx.shadowBlur = 0;
          ctx.globalAlpha = 0.24;
          ctx.beginPath();
          for (let i = 0; i < BAR_COUNT; i++) {
            const x = left + (i / (BAR_COUNT - 1)) * totalWidth;
            const y = center + Math.max(3, levels[i] * maxBarHeight * 0.72);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (style === "Ring") {
          const cx = w / 2, cy = h / 2, baseRadius = Math.min(w, h) * 0.22;
          ctx.save();
          ctx.translate(cx, cy);
          for (let i = 0; i < BAR_COUNT; i++) {
            const angle = (i / BAR_COUNT) * Math.PI * 2 - Math.PI / 2;
            const bar = Math.max(3, levels[i] * maxBarHeight * 0.55);
            ctx.save();
            ctx.rotate(angle);
            ctx.beginPath();
            ctx.roundRect(-Math.max(1.5, barWidth * 0.32), -baseRadius - bar, Math.max(3, barWidth * 0.64), bar, 3);
            ctx.fill();
            ctx.restore();
          }
          ctx.beginPath();
          ctx.arc(0, 0, baseRadius - 5, 0, Math.PI * 2);
          ctx.globalAlpha = 0.16;
          ctx.fill();
          ctx.restore();
        } else if (style === "Pulse") {
          const average = levels.reduce((sum, value) => sum + value, 0) / BAR_COUNT;
          const radius = Math.min(w, h) * (0.14 + average * 0.25);
          ctx.save();
          ctx.shadowColor = vizAccent;
          ctx.shadowBlur = isPlaying ? 28 : 8;
          ctx.beginPath();
          ctx.arc(w / 2, h / 2, radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.globalAlpha = 0.58;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(w / 2, h / 2, radius + 10 + average * 14, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.fillStyle = rgba(vizAccent, 0.25);
          ctx.fillRect(left, center, totalWidth, 1);
          if (style === "Glow") {
            ctx.shadowColor = vizAccent;
            ctx.shadowBlur = 14;
          }
          for (let i = 0; i < BAR_COUNT; i++) {
            const height = Math.max(4, levels[i] * maxBarHeight);
            const x = left + i * (barWidth + gap);
            const radius = Math.min(barWidth / 2, 5);
            ctx.globalAlpha = 0.92;
            ctx.fillStyle = gradient;
            ctx.beginPath();
            ctx.roundRect(x, center - height, barWidth, height, radius);
            ctx.fill();
            ctx.globalAlpha = 0.52;
            ctx.beginPath();
            ctx.roundRect(x, center + 7, barWidth, Math.max(3, height * 0.66), radius);
            ctx.fill();
            if (style === "Bars") {
              const peakY = center - Math.max(5, peaks[i] * maxBarHeight) - 4;
              ctx.globalAlpha = 0.72;
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(x, peakY, barWidth, 2);
            }
          }
          ctx.shadowBlur = 0;
        }
        ctx.globalAlpha = 1;
      }

      if (visualizerPipStatusRef.current) {
        visualizerPipStatusRef.current.textContent = analyser && audioPlaying
          ? sampledPeak > 1 ? "LIVE AUDIO · REAL-TIME SPECTRUM" : "WAITING FOR AUDIO"
          : audioPlaying ? "AUDIO PLAYING · SOURCE LIMITED"
          : "PAUSED · READY";
      }
      // Scheduling happens at the start of each frame, so a transient draw
      // error cannot stop the floating visualiser permanently.
      } catch {
        const now = performance.now();
        const audio = audioRef.current;
        if (audio && !audio.paused && !audio.ended && now - lastDrawErrorAt > 1500) {
          lastDrawErrorAt = now;
          recoverAnalyserRef.current();
        }
      }
    };

    frameId = pipWindow.requestAnimationFrame(draw);
    return () => {
      if (!pipWindow.closed) pipWindow.cancelAnimationFrame(frameId);
    };
  }, [visualizerPipOpen, settings.visualizer, settings.visualizerStyle, settings.visualizerColor, isPlaying, accent, dynamicColor, current?.id]);

  /* ---------- queue helpers ---------- */
  const moveInQueue = (from: number, to: number) => {
    if (from === to) return;
    setQueue((prev) => {
      const a = [...prev];
      const [item] = a.splice(from, 1);
      a.splice(to, 0, item);
      return a;
    });
    setQIndex((ci) => {
      if (from <= ci && to >= ci) return ci - 1;
      if (from > ci && to <= ci) return ci + 1;
      return ci;
    });
  };

  const shareTrack = async (t: Track) => {
    const url = t.videoId ? `https://music.youtube.com/watch?v=${t.videoId}` : window.location.href;
    try {
      if (navigator.share) { await navigator.share({ title: t.title, text: `${t.title} — ${t.artist}`, url }); return; }
      throw new Error("no share");
    } catch {
      try { await navigator.clipboard.writeText(url); showToast("Link copied"); }
      catch { showToast(url); }
    }
  };

  const downloadTrack = async (t: Track) => {
    if (t.source !== "online" || !t.videoId) return;
    showToast("Preparing download…");
    try {
      const r = await fetch(`/api/audio?videoId=${t.videoId}&quality=${settings.quality}`);
      if (!r.ok) throw new Error("download failed");
      const blob = await r.blob();
      const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("webm") ? "opus" : "audio";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `${t.artist} - ${t.title}`.replace(/[\\/:*?"<>|]/g, "").slice(0, 120) + "." + ext;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      showToast("Download started (for offline listening)");
    } catch { showToast("Download isn't available for this track right now."); }
  };

  const addToPlaylist = (pl: Playlist, t: Track) => {
    setPlaylists((prev) => prev.map((p) =>
      p.id === pl.id ? { ...p, tracks: p.tracks.some((x) => x.id === t.id) ? p.tracks : [...p.tracks, sanitizeTrack(t)] } : p
    ));
    showToast(`Added to “${pl.name}”`);
    setPlaylistTarget(null); setActionTrack(null);
  };

  const sleepRemaining = sleep.mode === "minutes" && sleep.endsAt ? Math.max(0, Math.ceil((sleep.endsAt - nowTick) / 1000)) : null;

  const quickPicks = useMemo(() => {
    const seen = new Set<string>(); const out: Track[] = [];
    for (const sh of homeShelves) for (const it of sh.items) {
      if (isSong(it) && !seen.has(it.videoId!)) { seen.add(it.videoId!); out.push(toTrack(it)); if (out.length >= 10) return out; }
    }
    return out;
  }, [homeShelves]);

  const listenAgain = useMemo(() => {
    const seen = new Set<string>(); const out: Track[] = [];
    for (const h of history) if (!seen.has(h.track.id)) { seen.add(h.track.id); out.push(resolveLocal(h.track)); if (out.length >= 12) break; }
    return out;
  }, [history, resolveLocal]);

  // Warm likely first-play choices while the user is browsing, rather than
  // waiting until a tap. URL prefetch is cheap (one JSON fetch, cached for
  // hours), so warm the first screenful of songs — not just 1-2 — to match
  // Spotify/YouTube Music, which pre-resolve visible items. Byte buffering
  // in decks still only covers the first couple (warmTrackStream handles
  // that internally without evicting). This gets the multi-second
  // InnerTube resolve out of the critical path on touch devices, where
  // pointer-down and click happen almost back-to-back.
  useEffect(() => {
    if (view !== "explore") return;
    const candidates = [...listenAgain.slice(0, 3), ...quickPicks.slice(0, 6)];
    const seen = new Set<string>();
    for (const track of candidates) {
      if (track.source !== "online" || !track.videoId || track.id === current?.id || seen.has(track.id)) continue;
      seen.add(track.id);
      warmTrackStream(track);
    }
  }, [view, listenAgain, quickPicks, current?.id, settings.quality]);

  useEffect(() => {
    if (view !== "search" || searchLoading) return;
    const candidates: Track[] = [];
    if (searchTop && isSong(searchTop)) candidates.push(toTrack(searchTop));
    for (const item of searchItems) if (isSong(item)) candidates.push(toTrack(item));
    const seen = new Set<string>();
    for (const track of candidates) {
      if (track.source !== "online" || !track.videoId || track.id === current?.id || seen.has(track.id)) continue;
      seen.add(track.id);
      warmTrackStream(track);
      if (seen.size >= 8) break;
    }
  }, [view, searchLoading, searchTop, searchItems, current?.id, settings.quality]);

  useEffect(() => {
    if (view !== "detail" || detailLoading || !detail?.songs?.length) return;
    for (const track of detail.songs.slice(0, 8)) {
      if (track.source === "online" && track.videoId && track.id !== current?.id) warmTrackStream(track);
    }
  }, [view, detail?.songs, detailLoading, current?.id, settings.quality]);

  useEffect(() => {
    if (!searchFocused) return;
    const candidates = suggestItems.filter(isSong).slice(0, 1);
    for (const item of candidates) warmTrackStream(toTrack(item));
  }, [searchFocused, suggestItems, settings.quality]);

  useEffect(() => {
    if (view !== "library") return;
    const firstOnline = favs.find((track) => track.source === "online" && !!track.videoId);
    if (firstOnline && firstOnline.id !== current?.id) warmTrackStream(firstOnline);
  }, [view, favs, current?.id, settings.quality]);

  /* ---------- render helpers ---------- */
  const renderEq = (playing: boolean) => (
    <span className={`eq ${playing ? "playing" : ""}`}><i /><i /><i /><i /></span>
  );

  const renderSongRow = ({ t, context, index, showIndex, key }: { t: Track; context?: Track[]; index?: number; showIndex?: boolean; key?: string | number }) => {
    const isCurrent = current?.id === t.id;
    const list = context || [t];
    return (
      <div key={key} className={`song-row ${isCurrent ? "playing" : ""}`}>
        {showIndex != null ? (
          <span style={{ width: 22, textAlign: "center", color: isCurrent ? "var(--accent)" : "var(--text-faint)", fontWeight: 700, flex: "none" }}>
            {isCurrent ? renderEq(isPlaying) : (index ?? 0) + 1}
          </span>
        ) : null}
        <div className="row-art">{t.thumbnail ? <Thumb src={t.thumbnail} fallback={<div className="fallback"><Ic n="note" s={22} /></div>} /> : <div className="fallback"><Ic n="note" s={22} /></div>}</div>
        <button className="row-meta"
          onPointerEnter={() => warmTrackStream(t, true)}
          onPointerDown={() => warmTrackStream(t, true)}
          onFocus={() => warmTrackStream(t, true)}
          onClick={() => playTracks(list, typeof index === "number" ? index : Math.max(0, list.findIndex((x) => x.id === t.id)))}
          style={{ textAlign: "left" }}>
          <div className="row-title">{t.title}{t.explicit ? <span className="explicit-badge">E</span> : null}</div>
          <div className="row-sub">{t.artist}{t.album ? ` • ${t.album}` : ""}</div>
        </button>
        <span className="row-dur">{t.durationLabel || (t.duration ? fmtTime(t.duration) : "")}</span>
        <span className="row-btns">
          <button className={`icon-btn ${isFav(t) ? "on" : ""}`} title={isFav(t) ? "Remove from Liked songs" : "Add to Liked songs"} onClick={() => toggleFav(resolveLocal(t))}>
            <Ic n={isFav(t) ? "heartFill" : "heart"} s={19} />
          </button>
          <button className="icon-btn" title="More actions" onClick={() => setActionTrack(resolveLocal(t))}><Ic n="more" s={19} /></button>
        </span>
      </div>
    );
  };

  const renderCollectionCard = ({ item, contextSongs, key }: { item: Collection; contextSongs?: Track[]; key?: string | number }) => (
    <button key={key} className="card" onClick={() => void openCollection(item)}>
      <div className={`card-art ${item.kind === "artist" ? "round" : ""}`}>
        {item.thumbnail ? <Thumb src={item.thumbnail} fallback={<div className="fallback"><Ic n="note" s={44} /></div>} /> : <div className="fallback"><Ic n="note" s={44} /></div>}
        {contextSongs && contextSongs.length ? (
          <span className="card-play" onClick={(e) => { e.stopPropagation(); playTracks(contextSongs, 0); }}><Ic n="play" s={20} /></span>
        ) : null}
      </div>
      <div className="card-title">{item.title}</div>
      <div className="card-sub">{item.subtitle || item.kind}</div>
    </button>
  );

  const renderSongCard = ({ t, context, key }: { t: Track; context: Track[]; key?: string | number }) => (
    <button key={key} className="card"
      onPointerEnter={() => warmTrackStream(t, true)}
      onPointerDown={() => warmTrackStream(t, true)}
      onFocus={() => warmTrackStream(t, true)}
      onClick={() => playTracks(context, Math.max(0, context.findIndex((x) => x.id === t.id)))}>
      <div className="card-art">
        {t.thumbnail ? <Thumb src={t.thumbnail} fallback={<div className="fallback"><Ic n="note" s={44} /></div>} /> : <div className="fallback"><Ic n="note" s={44} /></div>}
        <span className="card-play"><Ic n="play" s={20} /></span>
      </div>
      <div className="card-title">{t.title}</div>
      <div className="card-sub">{t.artist}</div>
    </button>
  );

  const renderShelfSection = ({ shelf, key }: { shelf: { title: string; items: AnyItem[] }; key?: string | number }) => {
    const songs = shelf.items.filter(isSong).map(toTrack);
    if (!shelf.items.length) return null;
    return (
      <section key={key ?? shelf.title}>
        <div className="section-head"><h2>{shelf.title}</h2><span>{shelf.items.length} items</span></div>
        <div className="shelf no-scrollbar">
          {shelf.items.map((it, i) => isSong(it)
            ? renderSongCard({ key: "s" + it.videoId + i, t: toTrack(it), context: songs })
            : renderCollectionCard({ key: "c" + (it as Collection).browseId + i, item: it as Collection }))}
        </div>
      </section>
    );
  };

  const navItems: { id: View; label: string; icon: string }[] = [
    { id: "explore", label: "Explore", icon: "explore" },
    { id: "library", label: "Library", icon: "library" },
    { id: "local", label: "Local Music", icon: "note" },
    { id: "settings", label: "Settings", icon: "tune" },
  ];
  const activeNav: View = view === "search" || view === "detail" ? "explore" : view;

  /* ---------- views ---------- */
  const renderExplore = () => (
    <div className="view">
      <h1 className="greet">{greeting(settings.displayName)}</h1>
      <p className="greet-sub">What should we play next? Tap a song — it plays right away, just like the app.</p>
      <div className="chips no-scrollbar">
        {MOOD_CHIPS.map((c) => <button key={c} className="chip" onClick={() => void doSearch(c, "songs")}>{c}</button>)}
        <button className="chip" onClick={() => { setView("local"); }}>My downloads ({localTracks.length})</button>
      </div>

      {homeLoading && (
        <>
          <div className="section-head"><h2>Loading music…</h2></div>
          <div className="quick-grid">{[1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="skeleton loading-row" />)}</div>
        </>
      )}

      {homeError && (
        <div className="error-box">
          Online music couldn't load ({homeError}). Your Liked songs, playlists and local files still work perfectly offline.
          <br /><button className="btn small" onClick={() => void loadHome()}>Try again</button>
        </div>
      )}

      {listenAgain.length > 0 && (
        <section>
          <div className="section-head"><h2>Listen again</h2><span>from your history</span></div>
          <div className="shelf no-scrollbar">
            {listenAgain.map((t, i) => renderSongCard({ key: t.id + i, t, context: listenAgain }))}
          </div>
        </section>
      )}

      {!homeLoading && quickPicks.length > 0 && (
        <section>
          <div className="section-head"><h2>Quick picks</h2><span>tap to play</span></div>
          <div className="quick-grid">
            {quickPicks.map((t) => renderSongRow({ key: t.id, t, context: quickPicks }))}
          </div>
        </section>
      )}

      {homeShelves.map((s) => renderShelfSection({ key: s.title, shelf: s }))}

      {!homeLoading && !homeError && homeShelves.length === 0 && listenAgain.length === 0 && (
        <div className="empty">
          <div className="big">Nothing here yet</div>
          <p>Search for any song above, or add your own music files in Local Music.</p>
          <br /><button className="btn primary" onClick={() => setView("local")}>Go to Local Music</button>
        </div>
      )}

      <p className="footer-note">
        <b>SubhuMusic Web</b> · No pop-up ads, no trackers — songs just play.<br />
        Web version of the SubhuMusic Android app. Not affiliated with YouTube, YouTube Music or Google.
      </p>
    </div>
  );

  const renderSearch = () => {
    const songs = searchItems.filter(isSong).map(toTrack);
    const collections = searchItems.filter((i) => !isSong(i)) as Collection[];
    return (
      <div className="view">
        <div className="section-head" style={{ marginTop: 6 }}><h2>Results for “{searchQuery}”</h2></div>
        <div className="chips no-scrollbar">
          {SEARCH_FILTERS.map((f) => (
            <button key={f.id} className={`chip ${searchFilter === f.id ? "active" : ""}`} onClick={() => applySearchFilter(f.id)}>{f.label}</button>
          ))}
        </div>
        {searchLoading && <div className="quick-grid">{[1, 2, 3, 4].map((i) => <div key={i} className="skeleton loading-row" />)}</div>}
        {!searchLoading && searchError && <div className="error-box">{searchError}<br /><button className="btn small" onClick={() => void doSearch(searchQuery)}>Retry</button></div>}
        {!searchLoading && !searchError && searchTop && (
          <section>
            <div className="section-head"><h2>Best match</h2></div>
            {isSong(searchTop) ? (
              <button className="card" style={{ width: 220 }} onClick={() => playTracks([toTrack(searchTop)], 0)}>
                <div className="card-art" style={{ width: 220, height: 220 }}>
                  {searchTop.thumbnail ? <Thumb src={searchTop.thumbnail} fallback={<div className="fallback"><Ic n="note" s={52} /></div>} /> : <div className="fallback"><Ic n="note" s={52} /></div>}
                  <span className="card-play"><Ic n="play" s={22} /></span>
                </div>
                <div className="card-title" style={{ fontSize: "1.05rem" }}>{searchTop.title}</div>
                <div className="card-sub">{(searchTop as any).artist || (searchTop as any).subtitle}</div>
              </button>
            ) : (
              <div style={{ width: 220 }}>{renderCollectionCard({ item: searchTop as Collection })}</div>
            )}
          </section>
        )}
        {!searchLoading && songs.length > 0 && (
          <section>
            <div className="section-head"><h2>Songs</h2><span>{songs.length} results</span></div>
            <div>
              {songs.map((t, i) => renderSongRow({ key: t.id + i, t, context: songs, index: i }))}
            </div>
          </section>
        )}
        {!searchLoading && collections.length > 0 && (
          <section>
            <div className="section-head"><h2>Albums, artists & playlists</h2></div>
            <div className="shelf no-scrollbar">
              {collections.map((c, i) => renderCollectionCard({ key: c.browseId + i, item: c }))}
            </div>
          </section>
        )}
        {!searchLoading && !searchError && !songs.length && !collections.length && !searchTop && (
          <div className="empty"><div className="big">No results</div><p>Try another search, or check the spelling of the song or artist name.</p></div>
        )}
      </div>
    );
  };

  const renderDetail = () => {
    if (!detail) return null;
    const isCustom = !!detail.customPlaylistId;
    const pl = isCustom ? playlists.find((p) => p.id === detail.customPlaylistId) : undefined;
    return (
      <div className="view">
        <button className="back-btn" onClick={() => setView(isCustom ? "library" : "explore")}><Ic n="back" s={19} /> Back</button>
        <div className="detail-head">
          <div className={`detail-art ${detail.round ? "round" : ""}`}>
            {detail.thumbnail ? <Thumb src={detail.thumbnail} fallback={<div className="fallback"><Ic n={isCustom ? "library" : "note"} s={64} /></div>} /> : <div className="fallback"><Ic n={isCustom ? "library" : "note"} s={64} /></div>}
          </div>
          <div style={{ flex: 1, minWidth: 240 }}>
            {detail.kindLabel && <div className="detail-kind">{detail.kindLabel}</div>}
            <h1 className="detail-title">{detail.title}</h1>
            {detail.subtitle && <p className="detail-sub">{detail.subtitle}</p>}
            <div className="detail-actions">
              <button className="btn primary" disabled={!detail.songs.length || detailLoading} onClick={() => playTracks(detail.songs, 0)}><Ic n="play" s={18} /> Play</button>
              <button className="btn" disabled={!detail.songs.length || detailLoading} onClick={() => playTracks(detail.songs, 0, { shuffleStart: true })}><Ic n="shuffle" s={18} /> Shuffle</button>
              {isCustom && pl && (
                <button className="btn danger" onClick={() => { if (window.confirm(`Delete playlist “${pl.name}”?`)) { setPlaylists((p) => p.filter((x) => x.id !== pl.id)); setView("library"); showToast("Playlist deleted"); } }}>
                  <Ic n="trash" s={18} /> Delete
                </button>
              )}
            </div>
          </div>
        </div>
        {detailLoading && <div>{[1, 2, 3, 4].map((i) => <div key={i} className="skeleton loading-row" />)}</div>}
        {!detailLoading && detail.songs.length > 0 && (
          <div>
            {detail.songs.map((t, i) => renderSongRow({ key: t.id + i, t, context: detail.songs, index: i, showIndex: true }))}
          </div>
        )}
        {!detailLoading && detail.songs.length === 0 && detail.shelves.length === 0 && (
          <div className="empty"><div className="big">No playable songs listed here</div><p>This page's tracks couldn't be loaded right now. Search for the album or artist instead.</p></div>
        )}
        {detail.shelves.map((s) => renderShelfSection({ key: s.title, shelf: s }))}
      </div>
    );
  };

  const renderLibrary = () => (
    <div className="view">
      <div className="row-between" style={{ marginTop: 8, marginBottom: 6 }}>
        <h1 className="greet" style={{ margin: 0 }}>Library</h1>
        <button className="btn primary small" onClick={() => setCreateOpen(true)}><Ic n="plus" s={17} /> New playlist</button>
      </div>
      <div className="tabs no-scrollbar" style={{ marginTop: 16 }}>
        <button className={`chip ${libTab === "playlists" ? "active" : ""}`} onClick={() => setLibTab("playlists")}>Playlists</button>
        <button className={`chip ${libTab === "liked" ? "active" : ""}`} onClick={() => setLibTab("liked")}>Liked songs ({favs.length})</button>
        <button className={`chip ${libTab === "history" ? "active" : ""}`} onClick={() => setLibTab("history")}>History</button>
      </div>

      {libTab === "playlists" && (
        <>
          {playlists.length === 0 ? (
            <div className="empty">
              <div className="big">No playlists yet</div>
              <p>Create your first playlist, or add any song to one with the ⋯ menu on a track.</p>
              <br /><button className="btn primary" onClick={() => setCreateOpen(true)}>Create a playlist</button>
            </div>
          ) : (
            <div className="playlist-grid">
              {playlists.map((pl) => {
                const thumb = pl.tracks.find((t) => t.thumbnail)?.thumbnail;
                return (
                  <button key={pl.id} className="card" onClick={() => openPlaylistDetail(pl)}>
                    <div className="card-art">
                      {thumb ? <Thumb src={thumb} fallback={<div className="fallback"><Ic n="library" s={46} /></div>} /> : <div className="fallback"><Ic n="library" s={46} /></div>}
                      {pl.tracks.length ? <span className="card-play" onClick={(e) => { e.stopPropagation(); playTracks(pl.tracks.map((t) => resolveLocal(t)), 0); }}><Ic n="play" s={20} /></span> : null}
                    </div>
                    <div className="card-title">{pl.name}</div>
                    <div className="card-sub">{pl.tracks.length} song{pl.tracks.length === 1 ? "" : "s"}</div>
                  </button>
                );
              })}
            </div>
          )}
          <div className="section-head"><h2>Your stats</h2></div>
          <div className="panel" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 14, textAlign: "center" }}>
            <div><div style={{ fontSize: "1.5rem", fontWeight: 850 }}>{history.reduce((a, h) => a + h.plays, 0)}</div><div style={{ color: "var(--text-dim)", fontSize: ".83rem" }}>total plays</div></div>
            <div><div style={{ fontSize: "1.5rem", fontWeight: 850 }}>{new Set(history.map((h) => h.track.id)).size}</div><div style={{ color: "var(--text-dim)", fontSize: ".83rem" }}>songs heard</div></div>
            <div><div style={{ fontSize: "1.5rem", fontWeight: 850 }}>{favs.length}</div><div style={{ color: "var(--text-dim)", fontSize: ".83rem" }}>liked songs</div></div>
            <div><div style={{ fontSize: "1.5rem", fontWeight: 850 }}>{localTracks.length}</div><div style={{ color: "var(--text-dim)", fontSize: ".83rem" }}>local files</div></div>
          </div>
        </>
      )}

      {libTab === "liked" && (
        favs.length ? (
          <>
            <div style={{ marginBottom: 12 }}><button className="btn primary small" onClick={() => playTracks(favs.map((t) => resolveLocal(t)), 0)}><Ic n="shuffle" s={16} /> Shuffle all</button></div>
            <div>{favs.map((t, i) => renderSongRow({ key: t.id + i, t: resolveLocal(t), context: favs.map((x) => resolveLocal(x)), index: i, showIndex: true }))}</div>
          </>
        ) : (
          <div className="empty"><div className="big">No liked songs yet</div><p>Tap the heart on any song and it will live here — just like Liked Music in the app.</p></div>
        )
      )}

      {libTab === "history" && (
        history.length ? (
          <>
            <div className="row-between" style={{ marginBottom: 12 }}>
              <span style={{ color: "var(--text-dim)" }}>Recently played</span>
              <button className="btn small danger" onClick={() => { setHistory([]); showToast("History cleared"); }}>Clear history</button>
            </div>
            <div>
              {history.map((h, i) => (
                <div key={h.track.id + i} style={{ display: "contents" }}>
                  {renderSongRow({ t: resolveLocal(h.track), context: history.map((x) => resolveLocal(x.track)), index: i, showIndex: true })}
                </div>
              ))}
            </div>
            <p style={{ color: "var(--text-faint)", fontSize: ".83rem", marginTop: 10, paddingLeft: 10 }}>Played counts: {history.slice(0, 5).map((h) => `${h.track.title} ×${h.plays}`).join(" · ")}</p>
          </>
        ) : (
          <div className="empty"><div className="big">Nothing played yet</div><p>Songs you play will show up here with times and play counts.</p></div>
        )
      )}
    </div>
  );

  const renderLocal = () => (
    <div className="view">
      <h1 className="greet" style={{ marginTop: 8 }}>Local Music</h1>
      <p className="greet-sub">Your own files, played from this device — no uploads, no ads. Files are saved in this browser so they're here next visit.</p>
      <input ref={fileInputRef} type="file" accept="audio/*,.mp3,.m4a,.aac,.ogg,.opus,.flac,.wav,.webm" multiple className="hidden-input"
        onChange={(e) => { if (e.target.files) void addLocalFiles(Array.from(e.target.files)); e.target.value = ""; }} />
      <input ref={folderInputRef} type="file" accept="audio/*,.mp3,.m4a,.aac,.ogg,.opus,.flac,.wav,.webm" multiple className="hidden-input"
        {...({ webkitdirectory: "" } as any)}
        onChange={(e) => { if (e.target.files) void addLocalFiles(Array.from(e.target.files)); e.target.value = ""; }} />
      <div className={`dropzone ${dragLocal ? "drag" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragLocal(true); }}
        onDragLeave={() => setDragLocal(false)}
        onDrop={(e) => { e.preventDefault(); setDragLocal(false); void addLocalFiles(Array.from(e.dataTransfer.files)); }}>
        <b>Drop audio files or a folder here</b>
        MP3, M4A, FLAC, OGG, WAV and more — artwork & tags are read from the files themselves.
        <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 16, flexWrap: "wrap" }}>
          <button className="btn primary" onClick={() => fileInputRef.current?.click()}><Ic n="upload" s={18} /> Add files</button>
          <button className="btn" onClick={() => folderInputRef.current?.click()}><Ic n="folder" s={18} /> Add folder</button>
        </div>
      </div>

      <div className="section-head">
        <h2>On this device</h2>
        <span>{localLoading ? "loading…" : `${localTracks.length} track${localTracks.length === 1 ? "" : "s"}`}</span>
      </div>
      {localLoading && <div>{[1, 2, 3].map((i) => <div key={i} className="skeleton loading-row" />)}</div>}
      {!localLoading && localTracks.length === 0 && (
        <div className="empty"><div className="big">No local music yet</div><p>Add files above — they'll appear here and stay saved in this browser, like the app's Local Music tab.</p></div>
      )}
      {!localLoading && localTracks.length > 0 && (
        <>
          <div style={{ marginBottom: 12 }}><button className="btn primary small" onClick={() => playTracks(localTracks, 0, { shuffleStart: true })}><Ic n="shuffle" s={16} /> Shuffle all</button></div>
          <div>
            {localTracks.map((t, i) => (
              <div key={t.id} className="song-row" style={current?.id === t.id ? { background: "var(--accent-soft)" } : undefined}>
                <span style={{ width: 22, textAlign: "center", color: current?.id === t.id ? "var(--accent)" : "var(--text-faint)", fontWeight: 700, flex: "none" }}>{current?.id === t.id ? renderEq(isPlaying) : i + 1}</span>
                <div className="row-art">{t.thumbnail ? <Thumb src={t.thumbnail} fallback={<div className="fallback"><Ic n="note" s={22} /></div>} /> : <div className="fallback"><Ic n="note" s={22} /></div>}</div>
                <button className="row-meta" style={{ textAlign: "left" }} onClick={() => playTracks(localTracks, i)}>
                  <div className="row-title">{t.title}</div>
                  <div className="row-sub">{t.artist}{t.album ? ` • ${t.album}` : ""}</div>
                </button>
                <span className="row-dur">{t.durationLabel || (t.duration ? fmtTime(t.duration) : "")}</span>
                <span className="row-btns">
                  <button className={`icon-btn ${isFav(t) ? "on" : ""}`} onClick={() => toggleFav(t)} title="Like"><Ic n={isFav(t) ? "heartFill" : "heart"} s={19} /></button>
                  <button className="icon-btn" title="Remove file" onClick={() => void removeLocal(t)}><Ic n="trash" s={18} /></button>
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );

  const Switch = ({ on, onToggle }: { on: boolean; onToggle: () => void }) => (
    <button className={`switch ${on ? "on" : ""}`} onClick={onToggle} aria-pressed={on} />
  );

  const selectSetting = (title: string, hint: string, value: string, options: string[], onChange: (value: string) => void) => (
    <label className="settings-choice">
      <span className="settings-choice-copy"><b>{title}</b><small>{hint}</small></span>
      <select className="mini-input" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );
  const toggleSetting = (title: string, hint: string, checked: boolean, onChange: () => void) => (
    <div className="setting-row"><div className="lbl"><b>{title}</b><span>{hint}</span></div><Switch on={checked} onToggle={onChange} /></div>
  );

  const renderSettings = () => (
    <div className="view">
      <h1 className="greet" style={{ marginTop: 8 }}>Settings</h1>
      <p className="greet-sub">Make the web player feel like your SubhuMusic app. Changes are saved on this device.</p>
      <div className="settings-grid">
        <div className="panel">
          <h3>Appearance</h3>
          <p className="hint">Choose your theme mode, accent palette and artwork-driven colours.</p>
          {selectSetting("Theme mode", "Follow your browser, or keep a fixed light or dark theme.", settings.themeMode, ["System", "Light", "Dark"], (v) => setSettings((s) => ({ ...s, themeMode: v as Settings["themeMode"] })))}
          <div className="preset-grid">
            {Object.entries(PRESETS).map(([name, hex]) => (
              <button key={name} className={`preset ${settings.preset === name ? "sel" : ""}`} onClick={() => setSettings((s) => ({ ...s, preset: name }))}>
                <span className="sw" style={{ background: hex }} />{name}
              </button>
            ))}
          </div>
          {themeMode === "Dark" && toggleSetting("AMOLED black", "Use a pure-black background in dark mode.", settings.amoled, () => setSettings((s) => ({ ...s, amoled: !s.amoled })))}
          {toggleSetting("Dynamic album colour", "Let the current artwork tint the accent colour.", settings.dynamicAlbum, () => setSettings((s) => ({ ...s, dynamicAlbum: !s.dynamicAlbum })))}
          <div className="setting-row">
            <div className="lbl"><b>UI density</b><span>Text size</span></div>
            <div className="seg">
              {(["Compact", "Comfortable", "Large"] as const).map((d) => (
                <button key={d} className={settings.density === d ? "sel" : ""} onClick={() => setSettings((s) => ({ ...s, density: d }))}>{d}</button>
              ))}
            </div>
          </div>
          <div className="setting-row">
            <div className="lbl"><b>Display name</b><span>Used in the home greeting</span></div>
            <input className="mini-input" style={{ width: 180 }} placeholder="Your name" value={settings.displayName}
              onChange={(e) => setSettings((s) => ({ ...s, displayName: e.target.value }))} />
          </div>
        </div>

        <div className="panel">
          <h3>Player customisation</h3>
          <p className="hint">Change the full player, mini-player, artwork, controls and progress display.</p>
          {selectSetting("Player layout", "Choose the main artwork and player arrangement.", settings.playerLayout, ["Standard", "Cover", "Minimal", "Vinyl", "Cassette"], (v) => setSettings((s) => ({ ...s, playerLayout: v as Settings["playerLayout"] })))}
          {selectSetting("Player background", "Use artwork, theme, black or an accent gradient.", settings.playerBackground, ["Artwork", "Theme", "Black", "Gradient"], (v) => setSettings((s) => ({ ...s, playerBackground: v as Settings["playerBackground"] })))}
          {selectSetting("Artwork shape", "Shape used for the large album artwork.", settings.artworkShape, ["Rounded", "Square", "Circle", "Squircle", "Flower", "Cookie", "Arch", "Slanted"], (v) => setSettings((s) => ({ ...s, artworkShape: v as Settings["artworkShape"] })))}
          {selectSetting("Mini-player style", "Choose a card, flat, compact or pill mini-player.", settings.miniPlayerStyle, ["Card", "Flat", "Compact", "Pill"], (v) => setSettings((s) => ({ ...s, miniPlayerStyle: v as Settings["miniPlayerStyle"] })))}
          {selectSetting("Mini-player control shape", "Change the play, previous and next control backgrounds.", settings.miniPlayerControlShape, ["Circle", "Rounded", "Pill", "None"], (v) => setSettings((s) => ({ ...s, miniPlayerControlShape: v as Settings["miniPlayerControlShape"] })))}
          {selectSetting("Mini-player progress", "Show progress as a ring, line, filling track or hide it.", settings.miniPlayerProgress, ["Ring", "Line", "Fill", "None"], (v) => setSettings((s) => ({ ...s, miniPlayerProgress: v as Settings["miniPlayerProgress"] })))}
          {selectSetting("Player button style", "Style the full-player action buttons.", settings.playerButtonStyle, ["Pill", "Rounded", "Minimal"], (v) => setSettings((s) => ({ ...s, playerButtonStyle: v as Settings["playerButtonStyle"] })))}
        </div>

        <div className="panel">
          <h3>Typography & progress</h3>
          <p className="hint">Tune the track title, time labels and progress bar.</p>
          {selectSetting("Title alignment", "Align the song title left or centre.", settings.titleAlign, ["Left", "Centered"], (v) => setSettings((s) => ({ ...s, titleAlign: v as Settings["titleAlign"] })))}
          {selectSetting("Title size", "Change the song title size.", settings.titleSize, ["Small", "Medium", "Large"], (v) => setSettings((s) => ({ ...s, titleSize: v as Settings["titleSize"] })))}
          {selectSetting("Title weight", "Choose light, regular or bold lettering.", settings.titleWeight, ["Light", "Regular", "Bold"], (v) => setSettings((s) => ({ ...s, titleWeight: v as Settings["titleWeight"] })))}
          {toggleSetting("Scrolling titles", "Scroll long song titles instead of truncating them.", settings.titleScroll, () => setSettings((s) => ({ ...s, titleScroll: !s.titleScroll })))}
          {selectSetting("Time labels", "Show elapsed time, remaining time, both or neither.", settings.timeLabels, ["Both", "Elapsed", "Time left", "None"], (v) => setSettings((s) => ({ ...s, timeLabels: v as Settings["timeLabels"] })))}
          {selectSetting("Progress style", "Choose a fine line, bold line, thumb or waveform track.", settings.progressStyle, ["Hairline", "Bold", "Thumb", "Waveform"], (v) => setSettings((s) => ({ ...s, progressStyle: v as Settings["progressStyle"] })))}
          <label className="settings-choice settings-slider-row"><span className="settings-choice-copy"><b>Progress thickness</b><small>{settings.progressThickness.toFixed(1)}×</small></span><input type="range" min="0.6" max="2" step="0.1" value={settings.progressThickness} onChange={(e) => setSettings((s) => ({ ...s, progressThickness: Number(e.target.value) }))} /></label>
        </div>

        <div className="panel">
          <h3>Lyrics & visualizer</h3>
          <p className="hint">Make lyrics easier to read and set the player animation style.</p>
          {selectSetting("Lyrics text size", "Change synced and plain lyric line sizes.", settings.lyricsTextSize, ["Small", "Standard", "Large"], (v) => setSettings((s) => ({ ...s, lyricsTextSize: v as Settings["lyricsTextSize"] })))}
          {selectSetting("Lyrics alignment", "Keep original alignment or align lyrics left or centre.", settings.lyricsAlignment, ["Original", "Left", "Center"], (v) => setSettings((s) => ({ ...s, lyricsAlignment: v as Settings["lyricsAlignment"] })))}
          {selectSetting("Lyrics font", "Choose rounded, sans-serif, serif or monospaced lettering.", settings.lyricsFont, ["Rounded", "Sans", "Serif", "Mono"], (v) => setSettings((s) => ({ ...s, lyricsFont: v as Settings["lyricsFont"] })))}
          {toggleSetting("Visualizer", "Off = play instantly from the fastest source and hide the spectrum. On = prefer audio the visualiser can read.", settings.visualizer, () => setSettings((s) => ({ ...s, visualizer: !s.visualizer })))}
          {selectSetting("Visualizer animation", "Choose bars, wave, ring, pulse or glow.", settings.visualizerStyle, ["Bars", "Wave", "Ring", "Pulse", "Glow"], (v) => setSettings((s) => ({ ...s, visualizerStyle: v as Settings["visualizerStyle"] })))}
          {selectSetting("Visualizer colour", "Use the accent, white, artwork colour or spectrum.", settings.visualizerColor, ["Accent", "White", "Cover", "Spectrum"], (v) => setSettings((s) => ({ ...s, visualizerColor: v as Settings["visualizerColor"] })))}
        </div>

        <div className="panel">
          <h3>Navigation</h3>
          <p className="hint">Choose when labels appear in the mobile bottom navigation.</p>
          {selectSetting("Navigation labels", "Always show labels, show only the selected tab, or hide them.", settings.navLabels, ["Always", "Selected", "Never"], (v) => setSettings((s) => ({ ...s, navLabels: v as Settings["navLabels"] })))}
        </div>

        <div className="panel">
          <h3>Playback</h3>
          <p className="hint">Autoplay recommendations, streaming, resolver and sleep timer preferences.</p>
          {toggleSetting("Autoplay", "Continue with similar YouTube Music tracks when your queue ends. New tracks are added before the current song finishes.", settings.autoPlay, () => setSettings((value) => ({ ...value, autoPlay: !value.autoPlay })))}
          <div className="setting-row">
            <div className="lbl"><b>Streaming quality</b><span>Higher uses more data</span></div>
            <select className="mini-input" value={settings.quality} onChange={(e) => setSettings((s) => ({ ...s, quality: e.target.value as Settings["quality"] }))}>
              <option value="high">High</option>
              <option value="auto">Auto (recommended)</option>
              <option value="low">Data saver</option>
            </select>
          </div>
          <div className="setting-row">
            <div className="lbl"><b>Self-hosted resolver URL</b><span>For songs YouTube blocks on servers — run the free resolver on your computer or phone (steps below), then paste its URL here</span></div>
            <input className="mini-input" style={{ width: 220 }} placeholder="https://xxxx.trycloudflare.com" value={settings.resolverUrl}
              onChange={(e) => setSettings((s) => ({ ...s, resolverUrl: e.target.value }))} />
          </div>
          <div style={{ padding: "0 0 14px" }}>
            <details>
              <summary style={{ cursor: "pointer", color: "var(--text-dim)", fontSize: ".9rem", padding: "6px 0" }}>
                How to set this up — computer (2 min) or your Android phone
              </summary>
              <div style={{ display: "grid", gap: 12, fontSize: ".88rem", lineHeight: 1.55, color: "var(--text-dim)", paddingTop: 8 }}>
                <div>
                  <b style={{ color: "var(--text)" }}>Computer</b> — install Docker, then in the repo's <code>resolver/</code> folder run <code>docker compose up -d</code>. Or with Node 22 + cloudflared installed: <code>npm install &amp;&amp; npm start</code>, then <code>cloudflared tunnel --url http://localhost:8080</code>.
                </div>
                <div>
                  <b style={{ color: "var(--text)" }}>Android phone (Termux, free from F-Droid)</b> — install Termux, open it, run:
                  <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", background: "var(--surface-2)", borderRadius: 10, padding: 10, margin: "8px 0 0", fontSize: ".8rem", overflowX: "auto" }}>{`pkg update -y && pkg install -y nodejs git
git clone https://github.com/subhadip2217/SubhuMusic.git
cd SubhuMusic/resolver && npm install
curl -L -o $PREFIX/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64
chmod +x $PREFIX/bin/cloudflared
termux-wake-lock
npm start`}</pre>
                  Then swipe from the left edge → <b>New session</b> and run <code>cloudflared tunnel --url http://localhost:8080</code>.
                </div>
                <div>Copy the <code>https://xxxx.trycloudflare.com</code> URL from cloudflared, paste it in the box above and save. Keep the computer / Termux running while you listen. Full guide: <code>resolver/README.md</code> in the repo.</div>
              </div>
            </details>
          </div>
          <div className="setting-row">
            <div className="lbl"><b>Default sleep timer</b><span>Starts when a song plays</span></div>
            <select className="mini-input" value={settings.sleepDefault} onChange={(e) => setSettings((s) => ({ ...s, sleepDefault: Number(e.target.value) }))}>
              <option value={0}>Off</option>
              {[5, 10, 15, 30, 45, 60].map((m) => <option key={m} value={m}>{m} min</option>)}
            </select>
          </div>
          <div className="setting-row">
            <div className="lbl"><b>Export my library</b><span>Liked songs, playlists & history as JSON</span></div>
            <button className="btn small" onClick={() => downloadJson("subhumusic-library.json", { favs, playlists, history })}>Export</button>
          </div>
          <div className="setting-row">
            <div className="lbl"><b>Reset settings</b><span>Back to Ocean defaults</span></div>
            <button className="btn small danger" onClick={() => { if (window.confirm("Reset all settings?")) setSettings(DEFAULT_SETTINGS); }}>Reset</button>
          </div>
        </div>

        <div className="panel" style={{ gridColumn: "1 / -1" }}>
          <h3>About SubhuMusic Web</h3>
          <p className="hint" style={{ marginBottom: 8 }}>
            Version 1.0 — the web edition of the SubhuMusic Android app (v1.8.30 features):
            Explore & search, queue with drag-reorder, synced lyrics, sleep timer, visualizer,
            local music, playlists, history and dynamic themes. There are deliberately <b>no ads,
            no sponsored content and no trackers</b> anywhere in this web app.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <a className="btn small" href="https://github.com/subhadip2217/SubhuMusic/releases/latest/download/SubhuMusic-Android.apk" target="_blank" rel="noreferrer" style={{ textDecoration: "none", color: "inherit" }}><Ic n="download" s={16} /> Get the Android app</a>
            <a className="btn small" href="https://github.com/subhadip2217/SubhuMusic" target="_blank" rel="noreferrer" style={{ textDecoration: "none", color: "inherit" }}>Source on GitHub</a>
            <a className="btn small" href="https://subhumusic.vercel.app/" target="_blank" rel="noreferrer" style={{ textDecoration: "none", color: "inherit" }}>Cinematic site</a>
          </div>
          <p style={{ color: "var(--text-faint)", fontSize: ".82rem", marginTop: 14, lineHeight: 1.6 }}>
            Independent community project — not affiliated with or endorsed by YouTube, YouTube Music or Google.
            Online availability can vary by region and rights.
          </p>
        </div>
      </div>
    </div>
  );

  /* ---------- full player ---------- */
  async function toggleVisualizerPiP() {
    const openWindow = visualizerPipWindowRef.current;
    if (openWindow && !openWindow.closed) {
      openWindow.close();
      return;
    }

    const pipApi = (window as Window & {
      documentPictureInPicture?: {
        requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
      };
    }).documentPictureInPicture;

    if (!pipApi) {
      showToast("Floating visualizer needs a browser with Document Picture-in-Picture support.");
      return;
    }
    try {
      // PiP remains useful as an artwork-backed mini player when the spectrum
      // is disabled; its in-window EQ toggle can re-enable the animation.
      const pipWindow = await pipApi.requestWindow({ width: 440, height: 390 });
      const doc = pipWindow.document;
      doc.title = current ? `${current.title} — SubhuMusic` : "SubhuMusic Visualizer";

      const viewport = doc.createElement("meta");
      viewport.name = "viewport";
      viewport.content = "width=device-width, initial-scale=1";
      doc.head.appendChild(viewport);

      const style = doc.createElement("style");
      style.textContent = `
        * { box-sizing: border-box; }
        html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; }
        body {
          color: #f4f3fb; background: ${pipBackgroundStyle(settings.playerBackground, current?.thumbnail, accent)};
          background-size: cover; background-position: center;
          font: 13px/1.4 Inter, ui-sans-serif, system-ui, sans-serif;
          padding: 12px 14px 10px;
        }
        #sm-visualizer-pip {
          height: 100%; min-height: 0; display: flex; flex-direction: column;
          gap: 5px; position: relative; overflow: hidden;
        }
        .sm-pip-header { position: relative; z-index: 3; flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
        .sm-pip-brand { color: ${accent}; font-size: 10px; font-weight: 850; letter-spacing: .16em; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .sm-pip-header-actions { display: flex; align-items: center; gap: 6px; flex: none; }
        .sm-pip-compact-toggle {
          appearance: none; flex: none; width: 28px; height: 25px; display: inline-grid; place-items: center;
          border: 1px solid rgba(255,255,255,.16); border-radius: 8px; color: #f7f6fc;
          background: rgba(255,255,255,.08); font: 800 14px/1 Inter, ui-sans-serif, system-ui, sans-serif; cursor: pointer;
        }
        .sm-pip-compact-toggle:hover { background: rgba(255,255,255,.17); }
        .sm-pip-viz-toggle[data-on="true"] { color: ${accent}; border-color: ${rgba(accent, 0.65)}; background: ${rgba(accent, 0.16)}; }
        .sm-pip-title { position: relative; z-index: 2; color: #fff; font-size: 15px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: none; }
        .sm-pip-artist { position: relative; z-index: 2; color: rgba(255,255,255,.58); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: none; }
        .sm-pip-stage { position: relative; flex: 1 1 auto; min-height: 100px; margin: 2px -4px 0; overflow: hidden; border-radius: 14px; background: rgba(0,0,0,.18); }
        #sm-pip-canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
        .sm-pip-stage-shade { position: absolute; inset: 0; pointer-events: none; background: linear-gradient(90deg, rgba(4,5,12,.42), rgba(4,5,12,.13) 50%, rgba(4,5,12,.42)), linear-gradient(0deg, rgba(4,5,12,.32), transparent 38%, rgba(4,5,12,.25)); }
        .sm-pip-lyrics { position: absolute; inset: 10px 24px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; text-align: center; pointer-events: none; }
        .sm-pip-lyric-line { width: 100%; overflow: hidden; text-overflow: ellipsis; color: rgba(255,255,255,.50); font-size: 12px; line-height: 1.35; font-weight: 550; text-shadow: 0 2px 12px rgba(0,0,0,.85); white-space: normal; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; }
        .sm-pip-lyric-current { color: #fff; font-size: 18px; line-height: 1.32; font-weight: 850; letter-spacing: -.015em; -webkit-line-clamp: 2; text-shadow: 0 2px 18px rgba(0,0,0,.95), 0 0 26px rgba(0,0,0,.55); }
        .sm-pip-lyric-next:empty, .sm-pip-lyric-previous:empty { display: none; }
        .sm-pip-lyrics-status { position: absolute; left: 0; right: 0; bottom: -1px; color: rgba(255,255,255,.65); font-size: 8px; font-weight: 850; letter-spacing: .16em; text-transform: uppercase; }
        .sm-pip-seek-row { position: relative; z-index: 3; flex: none; display: flex; align-items: center; gap: 10px; min-width: 0; padding: 2px 1px 3px; }
        .sm-pip-time { flex: none; width: 36px; color: rgba(255,255,255,.76); font-size: 10px; line-height: 1; font-variant-numeric: tabular-nums; text-align: center; white-space: nowrap; }
        .sm-pip-time-end { color: rgba(255,255,255,.56); }
        .sm-pip-seek { appearance: none; -webkit-appearance: none; flex: 1 1 auto; min-width: 45px; width: 100%; height: 18px; margin: 0; padding: 0; background: transparent; cursor: pointer; accent-color: ${accent}; }
        .sm-pip-seek:disabled { cursor: default; opacity: .45; }
        .sm-pip-seek::-webkit-slider-runnable-track { height: 5px; border-radius: 999px; background: linear-gradient(to right, ${accent} 0 var(--fill, 0%), rgba(255,255,255,.2) var(--fill, 0%) 100%); }
        .sm-pip-seek::-moz-range-track { height: 5px; border-radius: 999px; background: rgba(255,255,255,.2); }
        .sm-pip-seek::-moz-range-progress { height: 5px; border-radius: 999px; background: ${accent}; }
        .sm-pip-seek::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px; margin-top: -4.5px; border: 2px solid #fff; border-radius: 50%; background: ${accent}; box-shadow: 0 1px 8px rgba(0,0,0,.5); }
        .sm-pip-seek::-moz-range-thumb { width: 11px; height: 11px; border: 2px solid #fff; border-radius: 50%; background: ${accent}; box-shadow: 0 1px 8px rgba(0,0,0,.5); }
        .sm-pip-controls { position: relative; z-index: 3; flex: none; display: flex; align-items: center; justify-content: center; gap: 10px; padding: 1px 0 2px; }
        .sm-pip-control { appearance: none; border: 1px solid rgba(255,255,255,.15); border-radius: 999px; min-width: 84px; height: 34px; padding: 0 14px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; color: #f7f6fc; background: rgba(255,255,255,.08); font: 750 11px/1 Inter, ui-sans-serif, system-ui, sans-serif; cursor: pointer; transition: background .15s ease, transform .15s ease; }
        .sm-pip-control:hover { background: rgba(255,255,255,.16); transform: translateY(-1px); }
        .sm-pip-control:focus-visible, .sm-pip-compact-toggle:focus-visible, .sm-pip-mute:focus-visible { outline: 2px solid ${accent}; outline-offset: 2px; }
        .sm-pip-control:disabled { opacity: .4; cursor: not-allowed; transform: none; }
        .sm-pip-control-primary { color: #090912; background: ${accent}; border-color: transparent; }
        .sm-pip-control-primary:hover { background: ${accent}; filter: brightness(1.08); }
        .sm-pip-control-icon { font-size: 14px; line-height: 1; }
        .sm-pip-sound { position: relative; z-index: 3; flex: none; display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; max-width: 232px; min-width: 0; margin: 0 auto; padding: 2px 3px 1px; }
        .sm-pip-mute { appearance: none; flex: none; display: grid; place-items: center; width: 34px; height: 34px; border: 1px solid rgba(255,255,255,.16); border-radius: 50%; color: #f7f6fc; background: rgba(255,255,255,.09); cursor: pointer; transition: background .15s ease, border-color .15s ease, transform .15s ease; }
        .sm-pip-mute:hover { background: rgba(255,255,255,.18); border-color: rgba(255,255,255,.28); transform: translateY(-1px); }
        .sm-pip-mute svg { display: block; width: 18px; height: 18px; }
        .sm-pip-volume { appearance: none; -webkit-appearance: none; flex: 0 1 112px; min-width: 64px; max-width: 120px; width: 112px; height: 18px; margin: 0; padding: 0; outline: none; cursor: pointer; background: transparent; }
        .sm-pip-volume::-webkit-slider-runnable-track { height: 4px; border-radius: 999px; background: linear-gradient(to right, ${accent} 0 var(--fill, 0%), rgba(255,255,255,.22) var(--fill, 0%) 100%); }
        .sm-pip-volume::-moz-range-track { height: 4px; border-radius: 999px; background: rgba(255,255,255,.22); }
        .sm-pip-volume::-moz-range-progress { height: 4px; border-radius: 999px; background: ${accent}; }
        .sm-pip-volume::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; margin-top: -4px; border: 2px solid #fff; border-radius: 50%; background: ${accent}; box-shadow: 0 1px 7px rgba(0,0,0,.45); }
        .sm-pip-volume::-moz-range-thumb { width: 10px; height: 10px; border: 2px solid #fff; border-radius: 50%; background: ${accent}; box-shadow: 0 1px 7px rgba(0,0,0,.45); }
        .sm-pip-volume-label { flex: none; width: 30px; text-align: right; color: rgba(255,255,255,.64); font-size: 10px; font-variant-numeric: tabular-nums; }
        .sm-pip-foot { position: relative; z-index: 2; flex: none; color: rgba(255,255,255,.48); font-size: 9px; font-weight: 800; letter-spacing: .14em; display: flex; justify-content: space-between; }
        .sm-pip-status { color: #78e6b3; letter-spacing: .08em; }
        #sm-visualizer-pip.sm-pip-compact { gap: 4px; }
        .sm-pip-compact .sm-pip-artist, .sm-pip-compact .sm-pip-foot { display: none; }
        .sm-pip-compact .sm-pip-brand { font-size: 8px; }
        .sm-pip-compact .sm-pip-title { font-size: 12px; }
        .sm-pip-compact .sm-pip-stage { min-height: 54px; max-height: 110px; margin: 0 -3px; }
        .sm-pip-compact .sm-pip-lyrics { inset: 5px 10px; gap: 2px; }
        .sm-pip-compact .sm-pip-lyric-line:not(.sm-pip-lyric-current) { display: none; }
        .sm-pip-compact .sm-pip-lyric-current { font-size: 12px; -webkit-line-clamp: 1; }
        .sm-pip-compact .sm-pip-seek-row { gap: 6px; padding: 0; }
        .sm-pip-compact .sm-pip-time { width: 31px; font-size: 9px; }
        .sm-pip-compact .sm-pip-seek { height: 15px; }
        .sm-pip-compact .sm-pip-seek::-webkit-slider-thumb { width: 12px; height: 12px; margin-top: -3.5px; }
        .sm-pip-compact .sm-pip-seek::-moz-range-thumb { width: 9px; height: 9px; }
        .sm-pip-compact .sm-pip-controls { gap: 7px; padding: 0; }
        .sm-pip-compact .sm-pip-control { width: 38px; min-width: 38px; height: 30px; padding: 0; }
        .sm-pip-compact .sm-pip-control-label { display: none; }
        .sm-pip-compact .sm-pip-sound { gap: 8px; padding: 0 2px; }
        .sm-pip-compact .sm-pip-mute { width: 30px; height: 30px; }
        .sm-pip-compact .sm-pip-volume { flex-basis: 96px; min-width: 56px; max-width: 100px; width: 96px; }
        .sm-pip-compact .sm-pip-volume-label { display: none; }
        @media (max-height: 250px) {
          body { padding: 5px 8px; }
          #sm-visualizer-pip { gap: 3px; }
          .sm-pip-brand, .sm-pip-artist, .sm-pip-foot { display: none; }
          .sm-pip-title { font-size: 12px; }
          .sm-pip-stage { min-height: 42px; margin: 0 -3px; }
          .sm-pip-lyrics { inset: 3px 8px; }
          .sm-pip-lyric-current { font-size: 12px; -webkit-line-clamp: 1; }
          .sm-pip-seek-row { gap: 5px; padding: 0; }
          .sm-pip-time { width: 30px; font-size: 9px; }
          .sm-pip-seek { height: 14px; }
          .sm-pip-controls { gap: 6px; padding: 0; }
          .sm-pip-control { width: 38px; min-width: 38px; height: 28px; padding: 0; }
          .sm-pip-control-label { display: none; }
          .sm-pip-sound { gap: 7px; padding: 0 2px; }
          .sm-pip-mute { width: 29px; height: 29px; }
          .sm-pip-volume { flex-basis: 86px; min-width: 50px; max-width: 90px; width: 86px; }
          .sm-pip-volume-label { display: none; }
        }
        @media (max-width: 330px) {
          body { padding-left: 7px; padding-right: 7px; }
          .sm-pip-controls { gap: 6px; }
          .sm-pip-control { min-width: 76px; padding: 0 9px; }
          .sm-pip-volume { flex-basis: 76px; min-width: 44px; max-width: 80px; width: 76px; }
        }
      `;
      doc.head.appendChild(style);

      const shell = doc.createElement("main");
      shell.id = "sm-visualizer-pip";

      const header = doc.createElement("div");
      header.className = "sm-pip-header";
      const brand = doc.createElement("div");
      brand.className = "sm-pip-brand";
      brand.textContent = "SUBHUMUSIC · FLOATING PLAYER";
      const headerActions = doc.createElement("div");
      headerActions.className = "sm-pip-header-actions";
      const compactButton = doc.createElement("button");
      compactButton.type = "button";
      compactButton.className = "sm-pip-compact-toggle";
      compactButton.textContent = "−";
      compactButton.title = "Switch to compact PiP layout";
      compactButton.setAttribute("aria-label", compactButton.title);
      compactButton.addEventListener("click", () => {
        const compact = shell.classList.toggle("sm-pip-compact");
        compactButton.textContent = compact ? "↗" : "−";
        compactButton.title = compact ? "Expand PiP layout" : "Switch to compact PiP layout";
        compactButton.setAttribute("aria-label", compactButton.title);
      });
      headerActions.append(compactButton);
      header.append(brand, headerActions);

      const title = doc.createElement("div");
      title.className = "sm-pip-title";
      title.textContent = current?.title || "Nothing playing";
      const artist = doc.createElement("div");
      artist.className = "sm-pip-artist";
      artist.textContent = current?.artist || "Choose a song to start listening";

      const stage = doc.createElement("div");
      stage.className = "sm-pip-stage";
      const canvas = doc.createElement("canvas");
      canvas.id = "sm-pip-canvas";
      canvas.width = 880;
      canvas.height = 340;
      const shade = doc.createElement("div");
      shade.className = "sm-pip-stage-shade";
      const lyrics = doc.createElement("div");
      lyrics.className = "sm-pip-lyrics";
      const previousLyric = doc.createElement("div");
      previousLyric.className = "sm-pip-lyric-line sm-pip-lyric-previous";
      const currentLyric = doc.createElement("div");
      currentLyric.className = "sm-pip-lyric-line sm-pip-lyric-current";
      const nextLyric = doc.createElement("div");
      nextLyric.className = "sm-pip-lyric-line sm-pip-lyric-next";
      const lyricsStatus = doc.createElement("div");
      lyricsStatus.className = "sm-pip-lyrics-status";
      lyrics.append(previousLyric, currentLyric, nextLyric, lyricsStatus);
      stage.append(canvas, shade, lyrics);

      const seekRow = doc.createElement("div");
      seekRow.className = "sm-pip-seek-row";
      const elapsed = doc.createElement("span");
      elapsed.className = "sm-pip-time";
      elapsed.textContent = fmtTime(curTime);
      const seekSlider = doc.createElement("input");
      seekSlider.type = "range";
      seekSlider.className = "sm-pip-seek";
      seekSlider.min = "0";
      seekSlider.max = String(Math.max(0, duration || 0));
      seekSlider.step = "0.1";
      seekSlider.value = String(Math.max(0, curTime));
      seekSlider.disabled = !(duration && duration > 0);
      seekSlider.title = "Seek through this song";
      seekSlider.setAttribute("aria-label", "Song position");
      seekSlider.style.setProperty("--fill", `${duration && duration > 0 ? Math.min(100, Math.max(0, curTime / duration * 100)) : 0}%`);
      seekSlider.addEventListener("input", () => {
        const limit = Number(seekSlider.max) || 0;
        if (!limit) return;
        const position = Math.min(limit, Math.max(0, Number(seekSlider.value)));
        setCurTime(position);
        if (embedModeRef.current) {
          embedSend("seekTo", [position, true]);
        } else if (audioRef.current) {
          audioRef.current.currentTime = position;
        }
        if (videoModeRef.current && !embedModeRef.current) {
          embedTimeRef.current = position;
          embedSend("seekTo", [position, true]);
        }
      });
      const total = doc.createElement("span");
      total.className = "sm-pip-time sm-pip-time-end";
      total.textContent = fmtTime(duration || 0);
      seekRow.append(elapsed, seekSlider, total);

      const controls = doc.createElement("div");
      controls.className = "sm-pip-controls";
      const playButton = doc.createElement("button");
      playButton.type = "button";
      playButton.className = "sm-pip-control sm-pip-control-primary";
      playButton.title = isPlaying ? "Pause playback" : "Play playback";
      playButton.setAttribute("aria-label", playButton.title);
      const playIcon = doc.createElement("span");
      playIcon.className = "sm-pip-control-icon";
      playIcon.setAttribute("aria-hidden", "true");
      playIcon.textContent = isPlaying ? "Ⅱ" : "▶";
      const playLabel = doc.createElement("span");
      playLabel.className = "sm-pip-control-label";
      playLabel.textContent = isPlaying ? "Pause" : "Play";
      playButton.append(playIcon, playLabel);
      playButton.addEventListener("click", () => togglePlayRef.current());

      const nextButton = doc.createElement("button");
      nextButton.type = "button";
      nextButton.className = "sm-pip-control";
      nextButton.title = "Play next song";
      nextButton.setAttribute("aria-label", "Play next song");
      const nextIcon = doc.createElement("span");
      nextIcon.className = "sm-pip-control-icon";
      nextIcon.setAttribute("aria-hidden", "true");
      nextIcon.textContent = "⏭";
      const nextLabel = doc.createElement("span");
      nextLabel.className = "sm-pip-control-label";
      nextLabel.textContent = "Next";
      nextButton.append(nextIcon, nextLabel);
      nextButton.addEventListener("click", () => handleNextRef.current());
      controls.append(playButton, nextButton);

      const sound = doc.createElement("div");
      sound.className = "sm-pip-sound";
      const muteButton = doc.createElement("button");
      muteButton.type = "button";
      muteButton.className = "sm-pip-mute";
      setPipVolumeIcon(muteButton, muted || volume <= 0);
      muteButton.title = muted || volume <= 0 ? "Unmute" : "Mute";
      muteButton.setAttribute("aria-label", muteButton.title);
      muteButton.addEventListener("click", () => {
        const nextMuted = !mutedRef.current;
        mutedRef.current = nextMuted;
        setMuted(nextMuted);
        const audio = audioRef.current;
        if (audio) audio.muted = nextMuted;
        if (embedModeRef.current) embedSend(nextMuted ? "mute" : "unMute");
        setPipVolumeIcon(muteButton, nextMuted || volumeRef.current <= 0);
      });

      const volumeSlider = doc.createElement("input");
      volumeSlider.type = "range";
      volumeSlider.className = "sm-pip-volume";
      volumeSlider.min = "0";
      volumeSlider.max = "1";
      volumeSlider.step = "0.01";
      volumeSlider.value = String(muted ? 0 : volume);
      volumeSlider.style.setProperty("--fill", `${(muted ? 0 : volume) * 100}%`);
      volumeSlider.title = "Playback volume";
      volumeSlider.setAttribute("aria-label", "Playback volume");
      volumeSlider.addEventListener("input", () => {
        const nextVolume = Number(volumeSlider.value);
        volumeRef.current = nextVolume;
        mutedRef.current = false;
        setVolume(nextVolume);
        setMuted(false);
        const audio = audioRef.current;
        if (audio) { audio.volume = nextVolume; audio.muted = false; }
        if (embedModeRef.current) {
          embedSend("unMute");
          embedSend("setVolume", [Math.round(nextVolume * 100)]);
        }
      });

      const volumeLabel = doc.createElement("span");
      volumeLabel.className = "sm-pip-volume-label";
      volumeLabel.textContent = `${Math.round((muted ? 0 : volume) * 100)}%`;
      sound.append(muteButton, volumeSlider, volumeLabel);

      const foot = doc.createElement("div");
      foot.className = "sm-pip-foot";
      const status = doc.createElement("span");
      status.className = "sm-pip-status";
      status.textContent = isPlaying ? "LIVE AUDIO" : "READY";
      const scale = doc.createElement("span");
      scale.textContent = "LOW  ·  MID  ·  HIGH";
      foot.append(status, scale);
      shell.append(header, title, artist, stage, seekRow, controls, sound, foot);
      doc.body.replaceChildren(shell);

      visualizerPipWindowRef.current = pipWindow;
      visualizerPipCanvasRef.current = canvas;
      visualizerPipTitleRef.current = title;
      visualizerPipArtistRef.current = artist;
      visualizerPipStatusRef.current = status;
      visualizerPipLyricsStatusRef.current = lyricsStatus;
      visualizerPipPreviousLyricRef.current = previousLyric;
      visualizerPipCurrentLyricRef.current = currentLyric;
      visualizerPipNextLyricRef.current = nextLyric;
      visualizerPipPlayButtonRef.current = playButton;
      visualizerPipVolumeRef.current = volumeSlider;
      visualizerPipMuteButtonRef.current = muteButton;
      visualizerPipVolumeLabelRef.current = volumeLabel;
      visualizerPipSeekRef.current = seekSlider;
      visualizerPipElapsedRef.current = elapsed;
      visualizerPipDurationRef.current = total;
      pipWindow.addEventListener("pagehide", () => {
        if (visualizerPipWindowRef.current === pipWindow) {
          visualizerPipWindowRef.current = null;
          visualizerPipCanvasRef.current = null;
          visualizerPipTitleRef.current = null;
          visualizerPipArtistRef.current = null;
          visualizerPipStatusRef.current = null;
          visualizerPipLyricsStatusRef.current = null;
          visualizerPipPreviousLyricRef.current = null;
          visualizerPipCurrentLyricRef.current = null;
          visualizerPipNextLyricRef.current = null;
          visualizerPipPlayButtonRef.current = null;
          visualizerPipVolumeRef.current = null;
          visualizerPipMuteButtonRef.current = null;
          visualizerPipVolumeLabelRef.current = null;
          visualizerPipSeekRef.current = null;
          visualizerPipElapsedRef.current = null;
          visualizerPipDurationRef.current = null;
          setVisualizerPipOpen(false);
        }
      }, { once: true });
      setVisualizerPipOpen(true);
      showToast("Floating player opened. Use Compact layout to keep it small while you work.");
    } catch {
      showToast("Picture-in-picture couldn't be opened. Check your browser permissions.");
    }
  }

  useEffect(() => {
    const slider = visualizerPipVolumeRef.current;
    const muteButton = visualizerPipMuteButtonRef.current;
    const label = visualizerPipVolumeLabelRef.current;
    if (!slider || !muteButton || !label) return;
    const effectiveVolume = muted ? 0 : volume;
    slider.value = String(effectiveVolume);
    slider.style.setProperty("--fill", `${effectiveVolume * 100}%`);
    label.textContent = `${Math.round(effectiveVolume * 100)}%`;
    setPipVolumeIcon(muteButton, muted || volume <= 0);
    muteButton.title = muted || volume <= 0 ? "Unmute" : "Mute";
    muteButton.setAttribute("aria-label", muteButton.title);
  }, [visualizerPipOpen, volume, muted]);

  useEffect(() => {
    const slider = visualizerPipSeekRef.current;
    const elapsed = visualizerPipElapsedRef.current;
    const total = visualizerPipDurationRef.current;
    if (!slider || !elapsed || !total) return;
    const max = Number.isFinite(duration) && (duration || 0) > 0 ? duration! : 0;
    const position = max ? Math.min(max, Math.max(0, curTime)) : 0;
    slider.max = String(max);
    slider.value = String(position);
    slider.disabled = max <= 0;
    slider.style.setProperty("--fill", `${max ? position / max * 100 : 0}%`);
    elapsed.textContent = fmtTime(position);
    total.textContent = fmtTime(max);
  }, [visualizerPipOpen, curTime, duration, current?.id]);

  useEffect(() => {
    const button = visualizerPipPlayButtonRef.current;
    if (button) {
      const icon = button.querySelector(".sm-pip-control-icon");
      const label = button.querySelector(".sm-pip-control-label");
      if (icon) icon.textContent = isPlaying ? "Ⅱ" : "▶";
      if (label) label.textContent = isPlaying ? "Pause" : "Play";
      button.title = isPlaying ? "Pause playback" : "Play playback";
      button.setAttribute("aria-label", button.title);
      button.disabled = !current;
    }
  }, [visualizerPipOpen, isPlaying, current?.id]);

  useEffect(() => {
    if (visualizerPipTitleRef.current) visualizerPipTitleRef.current.textContent = current?.title || "Nothing playing";
    if (visualizerPipArtistRef.current) visualizerPipArtistRef.current.textContent = current?.artist || "";
    const pipWindow = visualizerPipWindowRef.current;
    if (pipWindow && !pipWindow.closed) {
      pipWindow.document.title = current ? `${current.title} — SubhuMusic` : "SubhuMusic Visualizer";
      pipWindow.document.body.style.background = pipBackgroundStyle(settings.playerBackground, current?.thumbnail, accent);
      pipWindow.document.body.style.backgroundSize = "cover";
      pipWindow.document.body.style.backgroundPosition = "center";
    }
  }, [current?.id, current?.title, current?.artist, current?.thumbnail, settings.playerBackground, accent]);

  useEffect(() => {
    const previous = visualizerPipPreviousLyricRef.current;
    const active = visualizerPipCurrentLyricRef.current;
    const next = visualizerPipNextLyricRef.current;
    const label = visualizerPipLyricsStatusRef.current;
    if (!previous || !active || !next || !label) return;

    const hasLyrics = !!lyricLines?.length;
    if (lyricsLoading) {
      previous.textContent = "";
      active.textContent = "Finding lyrics…";
      next.textContent = "";
      label.textContent = "LYRICS";
      return;
    }
    if (!hasLyrics) {
      previous.textContent = "";
      active.textContent = "";
      next.textContent = "";
      label.textContent = "NO LYRICS FOUND";
      return;
    }

    if (lyricsSynced) {
      const index = activeLyricIdx >= 0 ? activeLyricIdx : 0;
      previous.textContent = lyricLines[index - 1]?.text || "";
      active.textContent = lyricLines[index]?.text || "";
      next.textContent = lyricLines[index + 1]?.text || "";
      label.textContent = "LIVE LYRICS · SYNCED";
    } else {
      previous.textContent = "";
      active.textContent = lyricLines[0]?.text || "";
      next.textContent = lyricLines[1]?.text || "";
      label.textContent = "LYRICS · NOT SYNCED";
    }
  }, [visualizerPipOpen, lyricLines, lyricsSynced, lyricsLoading, activeLyricIdx]);

  /* ---------- full player ---------- */
  const seekPct = duration && duration > 0 ? (curTime / duration) * 100 : 0;
  const renderFullPlayer = () => {
    if (!current) return null;
    const t = resolveLocal(current);
    const fullPlayerBackground: React.CSSProperties = settings.playerBackground === "Black"
      ? { background: "#000000" }
      : settings.playerBackground === "Artwork" && t.thumbnail
        ? { backgroundImage: `linear-gradient(180deg, rgba(8,8,14,.78), rgba(0,0,0,.94)), url(${JSON.stringify(t.thumbnail)})`, backgroundSize: "cover", backgroundPosition: "center" }
        : settings.playerBackground === "Gradient"
          ? { background: `radial-gradient(900px 520px at 50% -8%, ${rgba(accent, 0.28)}, transparent 62%), linear-gradient(180deg, #171523, #050508 76%)` }
          : { background: `radial-gradient(900px 520px at 50% -8%, var(--accent-soft), transparent 62%), linear-gradient(180deg, var(--surface), var(--bg) 76%)` };
    fullPlayerBackground.color = settings.playerBackground === "Theme" && themeMode === "Light" ? "var(--text)" : "#ffffff";
    return (
      <div className={`full-player layout-${settings.playerLayout.toLowerCase()} player-buttons-${settings.playerButtonStyle.toLowerCase()}`} data-playing={isPlaying ? "true" : "false"} style={fullPlayerBackground}>
        <div className="full-inner">
          <div className="full-top">
            <button className="icon-btn" onClick={() => setPlayerOpen(false)} title="Minimize"><Ic n="chevDown" s={26} /></button>
            <span className="now">Now playing</span>
            <button className="icon-btn" title="More actions" onClick={() => setActionTrack(t)}><Ic n="more" s={22} /></button>
          </div>
          <div className="full-grid">
            <div
              ref={videoFrameRef}
              className={videoMode ? "full-art video-art" : `full-art art-${settings.artworkShape.toLowerCase()}`}
              style={videoMode ? { aspectRatio: "16 / 9", borderRadius: 18, clipPath: "none" } : undefined}
            >
              {videoMode
                ? <div aria-label="Video is loading" style={{ width: "100%", height: "100%", background: "#000" }} />
                : t.thumbnail ? <Thumb src={t.thumbnail} fallback={<div className="fallback"><Ic n="note" s={96} /></div>} /> : <div className="fallback"><Ic n="note" s={96} /></div>}
            </div>
            <div>
              <div className={`full-title title-align-${settings.titleAlign.toLowerCase()} title-size-${settings.titleSize.toLowerCase()} title-weight-${settings.titleWeight.toLowerCase()} ${settings.titleScroll ? "title-scroll" : ""}`}>{t.title}{t.explicit ? <span className="explicit-badge">E</span> : null}</div>
              <div className="full-artist">
                {t.artistId ? <button style={{ color: "inherit", fontWeight: 650 }} onClick={() => void openCollection({ kind: "artist", id: t.artistId!, browseId: t.artistId!, title: t.artist })}>{t.artist}</button> : t.artist}
                {t.album ? <span> • {t.album}</span> : null}
              </div>
              <div className={`full-controls-card progress-${settings.progressStyle.toLowerCase()}`} style={{ marginTop: 16, "--progress-thickness": settings.progressThickness } as React.CSSProperties}>
                <div className="seek-row">
                  {(settings.timeLabels === "Both" || settings.timeLabels === "Elapsed") && <span className="t">{fmtTime(curTime)}</span>}
                  <input type="range" className={`seek seek-${settings.progressStyle.toLowerCase()}`} min={0} max={duration || 0} step={0.1} value={curTime}
                    style={{ "--fill": `${seekPct}%` } as React.CSSProperties}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setCurTime(v);
                      if (embedModeRef.current) embedSend("seekTo", [v, true]);
                      else if (audioRef.current) audioRef.current.currentTime = v;
                      if (videoModeRef.current && !embedModeRef.current) {
                        embedTimeRef.current = v;
                        embedSend("seekTo", [v, true]);
                      }
                    }} />
                  {(settings.timeLabels === "Both" || settings.timeLabels === "Time left") && <span className="t right">{settings.timeLabels === "Time left" ? `-${fmtTime(Math.max(0, (duration || 0) - curTime))}` : fmtTime(duration)}</span>}
                </div>
                <div className="transport">
                  <button className={`icon-btn ${shuffle ? "on" : ""}`} title="Shuffle" onClick={toggleShuffle}><Ic n="shuffle" s={22} /></button>
                  <button className="icon-btn" title="Previous" onClick={handlePrev}><Ic n="prev" s={28} /></button>
                  <button className="play-main" title={isPlaying ? "Pause" : "Play"} onClick={togglePlay}><Ic n={isPlaying ? "pause" : "play"} s={32} /></button>
                  <button className="icon-btn" title="Next" onClick={handleNext}><Ic n="next" s={28} /></button>
                  <button className={`icon-btn ${repeat !== "off" ? "on" : ""}`} title={repeat === "one" ? "Repeat one" : repeat === "all" ? "Repeat all" : "Repeat off"} onClick={cycleRepeat}>
                    <Ic n={repeat === "one" ? "repeatOne" : "repeat"} s={22} />
                  </button>
                </div>
                <div className="tool-row">
                  <button className={`icon-btn ${lyricsOpen ? "on" : ""}`} title={lyricsOpen ? "Hide lyrics" : "Show lyrics"} aria-label={lyricsOpen ? "Hide lyrics" : "Show lyrics"} onClick={() => setLyricsOpen((v) => !v)}><Ic n="lyrics" s={21} /></button>
                  <button className={`icon-btn ${visualizerPipOpen ? "on" : ""}`} title={visualizerPipOpen ? "Close floating player" : "Open picture-in-picture player"} aria-label={visualizerPipOpen ? "Close floating player" : "Open picture-in-picture player"} onClick={() => void toggleVisualizerPiP()}><Ic n={visualizerPipOpen ? "close" : "pip"} s={21} /></button>
                  {t.source === "online" && t.videoId && (
                    <button className={`icon-btn ${videoMode ? "on" : ""}`} title={videoMode ? "Switch to audio" : "Watch video"} aria-label={videoMode ? "Switch to audio" : "Watch video"} onClick={toggleVideoMode}>
                      <Ic n={videoMode ? "audio" : "video"} s={21} />
                    </button>
                  )}
                  <button className="icon-btn" title="Queue" onClick={() => setQueueOpen(true)}><Ic n="queue" s={21} /></button>
                  <button className={`icon-btn ${sleep.mode !== "off" ? "on" : ""}`} title="Sleep timer" onClick={() => setSleepOpen(true)}>
                    <Ic n="timer" s={21} />
                    {sleepRemaining != null && <span className="badge">{Math.floor(sleepRemaining / 60)}:{String(sleepRemaining % 60).padStart(2, "0")}</span>}
                    {sleep.mode === "track" && <span className="badge">♪</span>}
                  </button>
                  <button className={`icon-btn ${isFav(t) ? "on" : ""}`} title="Like" onClick={() => toggleFav(t)}><Ic n={isFav(t) ? "heartFill" : "heart"} s={21} /></button>
                  <button className="icon-btn" title="Playback speed" onClick={() => setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length])} style={{ width: "auto", padding: "0 12px", borderRadius: 999, fontWeight: 800, fontSize: ".84rem" }}>{speed}×</button>
                  <button className="icon-btn" title="Share" onClick={() => void shareTrack(t)}><Ic n="share" s={20} /></button>
                </div>
                <div className="vol-row">
                  <button className="icon-btn" title={muted ? "Unmute" : "Mute"} onClick={() => { setMuted((m) => !m); if (audioRef.current) audioRef.current.muted = !muted; if (embedModeRef.current) embedSend(muted ? "unMute" : "mute"); }}><Ic n="volume" s={20} /></button>
                  <input type="range" className="vol" min={0} max={1} step={0.01} value={muted ? 0 : volume}
                    style={{ "--fill": `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties}
                    onChange={(e) => { const v = Number(e.target.value); setVolume(v); setMuted(false); if (audioRef.current) { audioRef.current.volume = v; audioRef.current.muted = false; } if (embedModeRef.current) { embedSend("unMute"); embedSend("setVolume", [Math.round(v * 100)]); } }} />
                </div>
                {!settings.visualizer && (
                  <button className="visualizer-off" onClick={() => setSettings((s) => ({ ...s, visualizer: true }))}>
                    <span className="visualizer-dot" /> Visualiser off — tap to show the spectrum
                  </button>
                )}
                {settings.visualizer && <section className={`visualizer-box visualizer-${settings.visualizerStyle.toLowerCase()} visualizer-color-${settings.visualizerColor.toLowerCase()}`} aria-label="Audio visualizer">
                    <div className="visualizer-head">
                      <div className="visualizer-label"><span className={isPlaying ? "visualizer-dot active" : "visualizer-dot"} /> Audio spectrum</div>
                      <div className="visualizer-head-actions">
                        <span className={`visualizer-mode ${visualizerLive ? "live" : ""}`}>
                          {visualizerLive ? (isPlaying ? (visualizerSignal ? "LIVE AUDIO" : "WAITING FOR AUDIO") : "SPECTRUM READY") : (isPlaying ? "SOURCE LIMITED" : "STANDBY")}
                        </span>
                        <span className="visualizer-hint">{visualizerDiag}</span>
                      </div>
                    </div>
                    <canvas ref={canvasRef} width={960} height={180} aria-hidden="true" />
                    <div className="visualizer-foot"><span>LOW</span><span>MID</span><span>HIGH</span></div>
                  </section>}
              </div>

              {lyricsOpen && (
                <section className={`lyrics-section lyrics-size-${settings.lyricsTextSize.toLowerCase()} lyrics-align-${settings.lyricsAlignment.toLowerCase()} lyrics-font-${settings.lyricsFont.toLowerCase()}`}>
                  <div className="lyrics-heading">
                    <div className="lyrics-heading-copy">
                      <div className="lyrics-title-row">
                        <b>Lyrics</b>
                        <span className={`lyrics-status ${lyricsSynced ? "synced" : ""}`}>
                          {lyricsLoading ? "SEARCHING" : lyricsSynced ? "TIME-SYNCED" : lyricLines?.length ? "PLAIN TEXT" : "LRCLIB"}
                        </span>
                      </div>
                      <p className="lyrics-subtitle">
                        {lyricsLoading ? "Matching this track…" : lyricsSynced ? "Tap any line to jump to that moment." : lyricLines?.length ? "These lyrics are not time-synced." : "Lyrics are matched by song title, artist and duration."}
                      </p>
                    </div>
                    <div className="lyrics-actions">
                      <button className="btn small" disabled={lyricsLoading} title="Search for lyrics again"
                        onClick={() => { lyricLoadedRef.current = null; lyricForRef.current = null; setLyricsRetry((v) => v + 1); }}>
                        <Ic n="refresh" s={15} /> Retry
                      </button>
                      <button className="btn small" onClick={() => setLyricsOpen(false)}>Close</button>
                    </div>
                  </div>
                  {lyricsLoading && (
                    <div className="lyrics-panel lyrics-loading">
                      <div className="lyrics-empty">
                        <span className="lyrics-loading-mark"><Ic n="lyrics" s={24} /></span>
                        <b>Finding the right lyrics</b>
                        <span>Checking the song title, artist and timing…</span>
                      </div>
                    </div>
                  )}
                  {!lyricsLoading && lyricLines && lyricLines.length > 0 && (
                    <div className="lyrics-panel" ref={lyricsPanelRef}>
                      <div className="lyrics-list">
                        {lyricLines.map((ln, i) => (
                          <button
                            type="button"
                            key={`${i}-${ln.time ?? "plain"}-${ln.text}`}
                            data-lyric={i}
                            className={`lyric-line ${i === activeLyricIdx ? "active" : ""} ${lyricsSynced && ln.time != null ? "synced" : ""}`}
                            aria-current={i === activeLyricIdx ? "true" : undefined}
                            disabled={!lyricsSynced || ln.time == null}
                            aria-label={lyricsSynced && ln.time != null ? `Seek to ${fmtTime(ln.time)}: ${ln.text}` : ln.text}
                            onClick={() => {
                              if (!lyricsSynced || ln.time == null) return;
                              setCurTime(ln.time);
                              if (embedModeRef.current) embedSend("seekTo", [ln.time, true]);
                              else if (audioRef.current) audioRef.current.currentTime = ln.time;
                            }}
                          >
                            {lyricsSynced && ln.time != null && <span className="lyric-timestamp">{fmtTime(ln.time)}</span>}
                            <span className="lyric-text">{ln.text || "♪"}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {!lyricsLoading && (!lyricLines || lyricLines.length === 0) && (
                    <div className="lyrics-panel">
                      <div className="lyrics-empty">
                        <span className="lyrics-empty-icon"><Ic n="mic" s={26} /></span>
                        <b>No confident lyric match found</b>
                        <span>Try searching again, or this track may not have published lyrics.</span>
                        <button className="btn small primary" onClick={() => { lyricLoadedRef.current = null; lyricForRef.current = null; setLyricsRetry((v) => v + 1); }}>
                          <Ic n="refresh" s={15} /> Search again
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  /* ---------- sheets ---------- */
  const renderQueueSheet = () => queueOpen && (
    <>
      <div className="overlay" onClick={() => setQueueOpen(false)} />
      <div className="sheet">
        <div className="sheet-grab" />
        <h3>Queue · {queue.length}</h3>
        <p style={{ color: "var(--text-dim)", fontSize: ".85rem", padding: "0 8px 10px" }}>Drag to reorder. Tap a song to jump to it.</p>
        <div>
          {queue.map((t, i) => (
            <div key={i} className={`song-row queue-item ${i === qIndex ? "playing" : ""}`} draggable
              onDragStart={() => { dragIdxRef.current = i; }}
              onDragOver={(e) => { e.preventDefault(); const from = dragIdxRef.current; if (from != null && from !== i) { moveInQueue(from, i); dragIdxRef.current = i; } }}
              onDragEnd={() => { dragIdxRef.current = null; }}>
              <span style={{ color: "var(--text-faint)", flex: "none" }}><Ic n="grip" s={18} /></span>
              <div className="row-art">{t.thumbnail ? <Thumb src={t.thumbnail} fallback={<div className="fallback"><Ic n="note" s={20} /></div>} /> : <div className="fallback"><Ic n="note" s={20} /></div>}</div>
              <button className="row-meta" style={{ textAlign: "left" }} onClick={() => startTrackImmediately(t, i)}>
                <div className="row-title">{t.title}</div>
                <div className="row-sub">{t.artist}</div>
              </button>
              {i === qIndex && renderEq(isPlaying)}
              <span className="row-dur">{t.durationLabel || (t.duration ? fmtTime(t.duration) : "")}</span>
            </div>
          ))}
          {queue.length === 0 && <div className="empty"><div className="big">Queue is empty</div><p>Play any song and it will show up here.</p></div>}
        </div>
        <button className="btn" style={{ margin: "10px 8px 2px" }} onClick={() => setQueueOpen(false)}>Close</button>
      </div>
    </>
  );

  const renderSleepSheet = () => sleepOpen && (
    <>
      <div className="overlay" onClick={() => setSleepOpen(false)} />
      <div className="sheet">
        <div className="sheet-grab" />
        <h3>Sleep timer</h3>
        <p style={{ color: "var(--text-dim)", padding: "2px 8px 4px", fontSize: ".9rem" }}>
          {sleep.mode === "minutes" && sleep.endsAt ? `Stopping in ${fmtTime(Math.max(0, (sleep.endsAt - nowTick) / 1000))}` : sleep.mode === "track" ? "Stops at the end of this track" : "Timer is off"}
        </p>
        <div className="timer-options">
          {[{ label: "Off", v: 0 }, ...[5, 10, 15, 30, 45, 60].map((m) => ({ label: `${m} min`, v: m })), { label: "End of track", v: -1 }].map((o) => {
            const sel = o.v === -1 ? sleep.mode === "track" : o.v === 0 ? sleep.mode === "off" : sleep.mode === "minutes" && sleep.minutes === o.v;
            return (
              <button key={o.label} className={`timer-chip ${sel ? "sel" : ""}`} onClick={() => {
                if (o.v === -1) setSleep({ mode: "track", endsAt: null, minutes: 0 });
                else if (o.v === 0) setSleep({ mode: "off", endsAt: null, minutes: 0 });
                else setSleep({ mode: "minutes", minutes: o.v, endsAt: Date.now() + o.v * 60000 });
                setSleepOpen(false);
                showToast(o.v === -1 ? "Sleep timer: end of track" : o.v === 0 ? "Sleep timer off" : `Sleep timer: ${o.v} minutes`);
              }}>{o.label}</button>
            );
          })}
        </div>
      </div>
    </>
  );

  const renderActionSheet = () => {
    const t = actionTrack;
    if (!t) return null;
    return (
      <>
        <div className="overlay" onClick={() => setActionTrack(null)} />
        <div className="sheet">
          <div className="sheet-grab" />
          <div style={{ display: "flex", gap: 13, alignItems: "center", padding: "2px 8px 14px" }}>
            <div className="row-art" style={{ width: 54, height: 54 }}>{t.thumbnail ? <Thumb src={t.thumbnail} fallback={<div className="fallback"><Ic n="note" s={24} /></div>} /> : <div className="fallback"><Ic n="note" s={24} /></div>}</div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.title}</div>
              <div style={{ color: "var(--text-dim)", fontSize: ".87rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.artist}{t.album ? ` • ${t.album}` : ""}</div>
            </div>
          </div>
          <button className="sheet-item" onClick={() => { playIntentRef.current = true; setQueue((q) => { const a = [...q]; a.splice(qIndexRef.current + 1, 0, resolveLocal(t)); return a; }); showToast("Will play next"); setActionTrack(null); }}>
            <Ic n="play" s={20} /> Play next
          </button>
          <button className="sheet-item" onClick={() => { setQueue((q) => [...q, resolveLocal(t)]); showToast("Added to queue"); setActionTrack(null); }}>
            <Ic n="queue" s={20} /> Add to queue
          </button>
          <button className="sheet-item" onClick={() => { toggleFav(t); setActionTrack(null); }}>
            <Ic n={isFav(t) ? "heartFill" : "heart"} s={20} /> {isFav(t) ? "Remove from Liked songs" : "Add to Liked songs"}
          </button>
          <button className="sheet-item" onClick={() => { setPlaylistTarget(t); setActionTrack(null); }}>
            <Ic n="plus" s={20} /> Add to playlist
          </button>
          {t.artistId && (
            <button className="sheet-item" onClick={() => { setActionTrack(null); void openCollection({ kind: "artist", id: t.artistId!, browseId: t.artistId!, title: t.artist }); }}>
              <Ic n="explore" s={20} /> Go to artist
            </button>
          )}
          {t.albumId && (
            <button className="sheet-item" onClick={() => { setActionTrack(null); void openCollection({ kind: "album", id: t.albumId!, browseId: t.albumId!, title: t.album || "Album" }); }}>
              <Ic n="library" s={20} /> Go to album
            </button>
          )}
          {t.source === "online" && (
            <button className="sheet-item" onClick={() => { setActionTrack(null); void downloadTrack(t); }}>
              <Ic n="download" s={20} /> Download for offline<span className="sub" style={{ marginLeft: 34, marginTop: -14 }}></span>
            </button>
          )}
          <button className="sheet-item" onClick={() => { void shareTrack(t); setActionTrack(null); }}>
            <Ic n="share" s={20} /> Share
          </button>
          {t.source === "local" && (
            <button className="sheet-item danger" onClick={() => { setActionTrack(null); void removeLocal(t); }}>
              <Ic n="trash" s={20} /> Remove local file
            </button>
          )}
        </div>
      </>
    );
  };

  const renderPlaylistPicker = () => playlistTarget && (
    <>
      <div className="overlay" onClick={() => setPlaylistTarget(null)} />
      <div className="sheet">
        <div className="sheet-grab" />
        <h3>Add to playlist</h3>
        <div style={{ paddingTop: 8 }}>
          {playlists.length === 0 && <p style={{ color: "var(--text-dim)", padding: "4px 8px 10px" }}>No playlists yet — create one below.</p>}
          {playlists.map((pl) => (
            <button key={pl.id} className="sheet-item" onClick={() => addToPlaylist(pl, playlistTarget)}>
              <Ic n="library" s={20} />
              <span>{pl.name}<span className="sub">{pl.tracks.length} songs</span></span>
              {pl.tracks.some((x) => x.id === playlistTarget.id) && <span style={{ marginLeft: "auto", color: "var(--accent)" }}><Ic n="check" s={18} /></span>}
            </button>
          ))}
          <button className="sheet-item" onClick={() => { /* create then add */ const name = window.prompt("Playlist name"); if (name?.trim()) { const pl: Playlist = { id: "pl" + Date.now(), name: name.trim(), tracks: [sanitizeTrack(playlistTarget)], createdAt: Date.now() }; setPlaylists((p) => [...p, pl]); showToast(`Created “${pl.name}”`); setPlaylistTarget(null); } }}>
            <Ic n="plus" s={20} /> Create new playlist
          </button>
        </div>
      </div>
    </>
  );

  useEffect(() => () => {
    if (captureRetryTimerRef.current != null) window.clearTimeout(captureRetryTimerRef.current);
    try {
      for (const preloader of playbackPreloadAudioRef.current.values()) {
        preloader.pause();
        preloader.removeAttribute("src");
        preloader.load();
      }
      playbackPreloadAudioRef.current.clear();
    } catch { /* already released */ }
    mobileCaptureStreamCleanupRef.current?.();
    mobileCaptureStreamCleanupRef.current = null;
    try { visualizerGainRef.current?.disconnect(); mediaSourceRef.current?.disconnect(); } catch { /* graph already closed */ }
    void audioCtxRef.current?.close().catch(() => {});
  }, []);

  const audioDeckProps: import("react").AudioHTMLAttributes<HTMLAudioElement> = {
    preload: "auto",
    crossOrigin: "anonymous",
    loop: false,
    onEmptied: (e) => {
      if (e.currentTarget !== audioRef.current) return;
      resetMobileCapture();
    },
    onPlay: (e) => {
      if (e.currentTarget !== audioRef.current || embedModeRef.current || e.currentTarget.paused) return;
      setPlaybackUi(true);
    },
    onPlaying,
    onPause: (e) => {
      if (e.currentTarget !== audioRef.current || embedModeRef.current || !e.currentTarget.paused) return;
      try {
        if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
      } catch { /* Media Session is optional */ }
      // A delayed pause event during a deck handoff must not cancel the new
      // track's playback intent.
      if (!playIntentRef.current) setPlaybackUi(false);
    },
    onTimeUpdate: (e) => {
      if (e.currentTarget !== audioRef.current || embedModeRef.current) return;
      const a = e.currentTarget;
      const remaining = Number.isFinite(a.duration) && a.duration > 0 ? a.duration - a.currentTime : Infinity;
      const bufferedEnd = a.buffered.length ? a.buffered.end(a.buffered.length - 1) : 0;
      // Arm the end-of-track handoff a few seconds out, once per track.
      if (remaining < 4) armPreRoll(a);
      if (remaining < 45 || (a.currentTime >= 20 && bufferedEnd >= a.currentTime + 20)) preloadNextTrack();
      const now = performance.now();
      if (now - lastProgressUiAtRef.current < 300) return;
      lastProgressUiAtRef.current = now;
      setCurTime(a.currentTime);
      if (videoModeRef.current && !embedModeRef.current) {
        const syncNow = performance.now();
        if (Math.abs(embedTimeRef.current - a.currentTime) > 1.25 && syncNow - lastVideoSyncAtRef.current > 1200) {
          lastVideoSyncAtRef.current = syncNow;
          embedSend("seekTo", [a.currentTime, true]);
        }
      }
    },
    onLoadedMetadata: (e) => {
      if (e.currentTarget !== audioRef.current || embedModeRef.current) return;
      const d = e.currentTarget.duration;
      if (isFinite(d) && d > 0) {
        setDuration(d);
        const cur = currentRef.current;
        if (cur && !cur.duration) setQueue((q) => q.map((x, i) => (i === qIndexRef.current ? { ...x, duration: d, durationLabel: fmtTime(d) } : x)));
      }
    },
    onEnded: (e) => {
      if (e.currentTarget !== audioRef.current || embedModeRef.current) return;
      switchTriggerRef.current = "song ended";
      switchStartedAtRef.current = performance.now();
      const generation = playbackGenerationRef.current;
      if (lastAutoAdvanceGenerationRef.current === generation) return;
      lastAutoAdvanceGenerationRef.current = generation;
      void advance("auto");
    },
    onError: (e) => { void onError(e); },
  };
  /* ---------- shell ---------- */
  return (
    <div className="app-shell" style={rootStyle} data-theme={themeMode.toLowerCase()}>
      <h1 className="sr-only">SubhuMusic Web — Free Online Music Player</h1>
      <audio ref={attachPrimaryAudio} {...audioDeckProps} />
      <audio ref={secondaryAudioRef} {...audioDeckProps} />
      <audio ref={tertiaryAudioRef} {...audioDeckProps} />
      {embedSrc && (
        <iframe
          ref={embedIframeRef}
          key={embedSrc}
          src={embedSrc}
          title={videoMode ? "SubhuMusic video player" : "YouTube audio fallback"}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={onEmbedLoad}
          style={playerOpen && videoMode && videoFrameRect
            ? { position: "fixed", left: videoFrameRect.left, top: videoFrameRect.top, width: videoFrameRect.width, height: videoFrameRect.height, opacity: 1, pointerEvents: "auto", border: 0, borderRadius: 18, zIndex: 65, background: "#000" }
            : { position: "fixed", left: -210, bottom: 0, width: 200, height: 200, opacity: 0, pointerEvents: "none", border: 0 }}
        />
      )}

      <aside className="sidebar">
        <div className="logo">
          <a href="https://github.com/subhadip2217/SubHuMusic" target="_blank" rel="noreferrer" aria-label="Open SubhuMusic GitHub repository" title="Open SubhuMusic on GitHub" style={{ display: "inline-flex", flex: "none" }}>
            <img className="logo-image" src="/icon.svg" alt="SubhuMusic app logo" />
          </a>
          <span>
            <a className="logo-name" href="https://github.com/subhadip2217/SubHuMusic" target="_blank" rel="noreferrer" title="Open SubhuMusic on GitHub" style={{ color: "inherit", textDecoration: "none" }}>SubhuMusic</a><br />
            <span className="logo-sub">Web Player</span>
          </span>
        </div>
        <span className="adfree-badge"><span className="dot" /> No pop-up ads</span>
        {navItems.map((n) => (
          <button key={n.id} className={`nav-item ${activeNav === n.id ? "active" : ""}`}
            onClick={() => { setView(n.id); if (n.id === "explore") window.scrollTo(0, 0); }}>
            <Ic n={n.icon} s={23} /> {n.label}
          </button>
        ))}
        <div className="sidebar-foot">
          <b>{`${favs.length} liked · ${playlists.length} playlists`}</b>
          {history[0] ? <>Last played: {history[0].track.title}</> : "Play a song and it'll appear in Listen again."}
          <div style={{ marginTop: 10 }}>
            <a href="https://github.com/subhadip2217/SubhuMusic/releases/latest/download/SubhuMusic-Android.apk" target="_blank" rel="noreferrer" style={{ color: "var(--accent)", fontWeight: 700, textDecoration: "none" }}>Get the Android app →</a>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="mobile-logo">
            <img className="logo-image" src="/icon.svg" alt="" style={{ width: 32, height: 32, borderRadius: 10 }} />
            SubhuMusic
          </div>
          <div className="search-wrap">
            <form className="search-box" onSubmit={(e) => { e.preventDefault(); void doSearch(searchInput); }}>
              <Ic n="search" s={20} />
              <input
                value={searchInput}
                placeholder="Search songs, artists, albums…"
                onChange={(e) => { setSearchInput(e.target.value); setSuggestSel(-1); }}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => window.setTimeout(() => setSearchFocused(false), 180)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setSuggestSel((s) => Math.min(s + 1, suggestions.length - 1)); }
                  if (e.key === "ArrowUp") { e.preventDefault(); setSuggestSel((s) => Math.max(s - 1, -1)); }
                }}
              />
              {searchInput && (
                <button type="button" className="icon-btn" style={{ width: 30, height: 30 }} onClick={() => setSearchInput("")}><Ic n="close" s={16} /></button>
              )}
            </form>
            {searchFocused && (suggestions.length > 0 || suggestItems.length > 0) && (
              <div className="suggest">
                {suggestItems.map((it, i) => (
                  <button key={"si" + i} className="suggest-item" onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { if (isSong(it)) playSingle(it); else void openCollection(it as Collection); }}>
                    {isSong(it) && it.thumbnail ? <Thumb src={it.thumbnail} fallback={<span style={{ width: 38, height: 38, borderRadius: 10, display: "grid", placeItems: "center", background: "var(--surface-3)", color: "var(--accent)", flex: "none" }}><Ic n={isSong(it) ? "note" : "library"} s={18} /></span>} /> : <span style={{ width: 38, height: 38, borderRadius: 10, display: "grid", placeItems: "center", background: "var(--surface-3)", color: "var(--accent)", flex: "none" }}><Ic n={isSong(it) ? "note" : "library"} s={18} /></span>}
                    <span style={{ minWidth: 0 }}><span className="t" style={{ display: "block" }}>{it.title}</span><span className="s" style={{ display: "block" }}>{isSong(it) ? (it as Track).artist : (it as Collection).kind}</span></span>
                  </button>
                ))}
                {suggestions.map((sg, i) => (
                  <button key={"sg" + i} className={`suggest-item ${suggestSel === i ? "sel" : ""}`} onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { setSearchInput(sg); void doSearch(sg); }}>
                    <span style={{ color: "var(--text-faint)", display: "grid", placeItems: "center", width: 38 }}><Ic n="search" s={18} /></span>
                    <span className="t">{sg}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="avatar" title={settings.displayName || "SubhuMusic"}>{(settings.displayName || "S").trim().charAt(0).toUpperCase()}</div>
        </header>

        <div className="view-scroll">
          {view === "explore" && renderExplore()}
          {view === "search" && renderSearch()}
          {view === "detail" && renderDetail()}
          {view === "library" && renderLibrary()}
          {view === "local" && renderLocal()}
          {view === "settings" && renderSettings()}
        </div>
      </div>

      {current && (
        <div className={`mini-player mini-${settings.miniPlayerStyle.toLowerCase()} control-${settings.miniPlayerControlShape.toLowerCase()} mini-progress-${settings.miniPlayerProgress.toLowerCase()}`} style={{ "--mini-progress": `${seekPct}%` } as React.CSSProperties}>
          {duration && settings.miniPlayerProgress === "Line" ? <div className="mini-progress"><i style={{ width: `${seekPct}%` }} /></div> : null}
          <button className="mini-track" onClick={() => setPlayerOpen(true)}>
            <span className="mini-art">
            {current.thumbnail ? <Thumb src={current.thumbnail} fallback={<span className="fallback"><Ic n="note" s={22} /></span>} /> : <span className="fallback"><Ic n="note" s={22} /></span>}
            {settings.miniPlayerProgress === "Ring" && <i className="mini-art-ring" />}
          </span>
            <span style={{ minWidth: 0 }}>
              <span className="mini-title" style={{ display: "block" }}>{current.title}</span>
              <span className="mini-artist" style={{ display: "block" }}>{current.artist}</span>
            </span>
          </button>
          <div className="mini-controls">
            <button className={`icon-btn ${isFav(current) ? "on" : ""} hide-mobile`} onClick={() => toggleFav(resolveLocal(current))} title="Like"><Ic n={isFav(current) ? "heartFill" : "heart"} s={20} /></button>
            <button className="icon-btn hide-mobile" title="Previous" onClick={handlePrev}><Ic n="prev" s={23} /></button>
            <button className="play-main" onClick={togglePlay} title={isPlaying ? "Pause" : "Play"}><Ic n={isPlaying ? "pause" : "play"} s={22} /></button>
            <button className="icon-btn" title="Next" onClick={handleNext}><Ic n="next" s={23} /></button>
            <button className="icon-btn hide-mobile" title="Queue" onClick={() => setQueueOpen(true)}><Ic n="queue" s={21} /></button>
            <button className="icon-btn hide-mobile" title="Open player" onClick={() => setPlayerOpen(true)}><span style={{ display: "grid", transform: "rotate(180deg)" }}><Ic n="chevDown" s={21} /></span></button>
          </div>
        </div>
      )}

      <nav className={`bottom-nav nav-labels-${settings.navLabels.toLowerCase()}`}>
        {navItems.map((n) => (
          <button key={n.id} className={activeNav === n.id ? "active" : ""} onClick={() => setView(n.id)}>
            <Ic n={n.icon} s={22} /><span>{n.label}</span>
          </button>
        ))}
      </nav>

      {playerOpen && renderFullPlayer()}
      {renderQueueSheet()}
      {renderSleepSheet()}
      {renderActionSheet()}
      {renderPlaylistPicker()}

      {createOpen && (
        <>
          <div className="overlay" onClick={() => setCreateOpen(false)} />
          <div className="modal-center">
            <div className="modal-card">
              <h3>New playlist</h3>
              <p style={{ marginBottom: 14 }}>Give it a name — you can add songs from any track's ⋯ menu.</p>
              <input className="mini-input" autoFocus placeholder="Playlist name" value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && newPlaylistName.trim()) { setPlaylists((p) => [...p, { id: "pl" + Date.now(), name: newPlaylistName.trim(), tracks: [], createdAt: Date.now() }]); setCreateOpen(false); setNewPlaylistName(""); showToast("Playlist created"); } }} />
              <div className="modal-actions">
                <button className="btn small" onClick={() => setCreateOpen(false)}>Cancel</button>
                <button className="btn primary small" disabled={!newPlaylistName.trim()} onClick={() => { setPlaylists((p) => [...p, { id: "pl" + Date.now(), name: newPlaylistName.trim(), tracks: [], createdAt: Date.now() }]); setCreateOpen(false); setNewPlaylistName(""); showToast("Playlist created"); }}>Create</button>
              </div>
            </div>
          </div>
        </>
      )}

      {playbackHelp && (
        <div className="toast" role="button" style={{ cursor: "pointer", background: "linear-gradient(135deg, rgba(111,168,255,.25), rgba(111,168,255,.12))", border: "1px solid rgba(111,168,255,.5)" }} onClick={() => { window.location.href = "/?diag=embed"; }}>
          Playback keeps failing on this network? Tap to run the 10-second check →
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
      {perfDebug && perfLines.length > 0 && (
        <div style={{
          position: "fixed", left: 8, bottom: 8, zIndex: 300, maxWidth: "min(92vw, 420px)",
          background: "rgba(0,0,0,.82)", color: "#9be7ff", border: "1px solid rgba(155,231,255,.35)",
          borderRadius: 10, padding: "7px 9px", pointerEvents: "none",
          font: "11px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace", whiteSpace: "pre-wrap",
        }}>
          {perfLines.join("\n")}
        </div>
      )}
    </div>
  );
}
