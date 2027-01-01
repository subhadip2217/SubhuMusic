# SubhuMusic Web — ad-free web player

This folder (`web/` at the repo root) is the **web version of the SubhuMusic
Android app**, living on the `web-player` branch of
[`subhadip2217/SubhuMusic`](https://github.com/subhadip2217/SubhuMusic).
Nothing on `master` (the Android app) is changed by this branch — every file
here is new, under `web/`.

**Live:** https://subhumusic-web.vercel.app

## Totally ad-free

- No ad networks, no sponsored slots, no analytics/trackers, no third-party
  scripts. The only requests are to this project's own `/api/*` functions,
  artwork image hosts, and LRCLIB for lyrics.
- `vercel.json` sends a strict **Content-Security-Policy**
  (`script-src 'self'`, `object-src 'none'`, `frame-src 'none'`, …) so no ad
  or tracker script can load even if one were ever added by mistake.
- Playback is **audio-only**: the stream is resolved the same way the APK
  does (InnerTube `ANDROID`/`ANDROID_VR`/`IOS`/`IOS_PRODUCER` clients).
  YouTube bot-checks serverless/datacenter IPs on every player client
  (verified live — see `/api/stream-url?diag=1`), so resolution normally
  happens in the user's browser on their own connection
  (`browserResolveStream` in `src/lib.ts`), with the server audio proxy
  (`api/_lib.js`, HTTP Range/seek support) as fallback where server egress
  is not flagged. Either way the stream is audio-only — there is no video
  an ad can ever be inserted into, and seeking works.
- **Instant playback (why it is fast now).** Every tap used to pay a
  serverless round trip before the first byte: `/api/audio` resolved the
  stream *inside* the function (cold start + InnerTube call, 8–15s when the
  datacenter IP was bot-walled) and only then started proxying bytes through
  Vercel. Songs now use the same three tricks as YouTube Music/Spotify:
  1. **Direct CDN playback.** The stream URL is resolved from the visitor's
     own IP and the `<audio>` element plays straight from `googlevideo.com`
     — no serverless function, no proxy hop, first byte in ~100–300ms.
     Raw CDN URLs reject CORS, so they play without `crossorigin` (instant
     music, flat visualizer bars); URLs that *do* allow CORS (home resolver,
     mirror proxies) keep the live analyser.
  2. **URL cache + prefetch.** `prefetchStreamUrl` caches each resolved URL
     for hours (they live ~6h), dedupes concurrent resolves, and runs on
     hover/focus, on the visible song list, on the top search results and on
     the next few queue entries — so a tap is a cache hit, not a resolve.
     A cold tap starts the proxy as a safety net and swaps to the direct URL
     the moment it lands (only if no audio has started yet).
  3. **Staged fallback.** A failed direct URL retries through the warm
     proxy first; home resolver, mirrors and the YouTube embed stay as later
     stages, and the mirror CORS probing that used to block playback for
     seconds is gone.
  4. **Track switches cost nothing.** The queues described above are warmed
     *ahead* of the transition, and the switch itself is a deck swap that
     keeps the prepared element's bytes. On top of the deck preload,
     `preloadTrackBytes` downloads the next track in full when the browser
     refuses to buffer an idle element (Safari) or stops early (Chrome), so
     the handoff can play from a `blob:` with zero network — same-origin, so
     the analyser keeps working. `/api/next` runs its radio and Up-Next
     requests in parallel, keeps a per-instance LRU and is edge-cached
     (`s-maxage`), and the Autoplay prefetch starts a track early.
  5. **Cold starts are paid while browsing.** `warmPlaybackBackend()` boots
     `/api/audio` and `/api/next` on idle, and prefetching a track calls
     `/api/audio?videoId=…&resolve=1` (the *same* function that will stream
     the bytes, so its resolve cache is warm) instead of the sibling
     `/api/stream-url`, which kept separate module state and forced a second
     full InnerTube resolve on the tap path. Speculative warms run at most
     two at a time and always yield to the track the user actually asked
     for, and each client now resolves with the two CORS *simple* variants
     first — a pageful of prefetches used to fire ~200 preflighted requests
     and push the wanted track's resolve to the back of the queue.
     Add `?perf=1` to log `track switch → sound: Nms` per transition.
- Diagnostics: `/api/stream-url?videoId=…&diag=1` returns per-client player
  results (status/reason/format counts, no stream URLs). The page
  `?diag=playback` runs every browser-side resolution attempt (InnerTube
  clients + Piped instances) from the visitor's own network and shows
  exactly why each succeeds or fails — the first place to look when a
  track won't play on a particular network.
- Browser resolution tries ANDROID_VR, IOS_PRODUCER, ANDROID, IOS and
  embedded-player InnerTube clients in parallel, then public Piped
  instances (`piped.video`, `piped.adminforge.de`, `piped.privacy.com.de`)
  as a fallback for the same audio-only googlevideo URLs. Scripts remain
  strictly `'self'` in the CSP — no third-party code ever runs.

## Features (mirroring the Android app)

- **Explore** — home shelves + charts, mood chips, quick picks, Listen again
- **Search** — All / Songs / Videos / Albums / Artists / Playlists with live
  suggestions and a best-match card, like the app's search ranking
- **Player** — queue with drag-reorder, shuffle/repeat (all + one), seek,
  volume, playback speed, autoplay/Up-Next when the queue ends
- **Synced lyrics** — LRCLIB, tap a line to seek (Android: `LRCLIB` provider)
- **Sleep timer** — 5/10/15/30/45/60 min or end-of-track, optional default
- **Visualizer** — live WebAudio bars in the full player (falls back to
  animated bars for direct-CDN fallback streams)
- **Library** — Liked songs, custom playlists (create/add/delete), History
  with play counts and stats (localStorage, like the app's Room DB)
- **Local Music** — add files or a whole folder; ID3 title/artist/album/cover
  are read from the files and they persist in IndexedDB on the device
- **Settings** — the app's exact accent presets (Ocean, Violet, Emerald…),
  AMOLED black, dynamic album-colour theme, UI density
- **Background playback** — Media Session API (lock-screen/OS controls),
  PWA installable, queue survives reloads

## Run it

```bash
cd web
npm install
npm run dev        # http://localhost:5173 (API included via Vite middleware)
npm run build      # typecheck + production build → dist/
```

## Deploy on Vercel (separate project — does not touch the cinematic site)

The existing `subhumusic-cinema` Vercel project (root `website/`, production
branch `master`, domain `subhumusic.vercel.app`) is untouched. The web player
has its own project **`subhumusic-web`**:

1. Vercel → Add New Project → import `subhadip2217/SubhuMusic` (if not already connected)
2. **Root Directory:** `web`
3. **Framework:** Vite — `vercel.json` already sets build/output/rewrites and
   the ad-free security headers; `api/*.js` become serverless functions automatically
4. Set the project's **Production Branch** to `web-player` so pushes/merges to
   this branch deploy production, while `master` keeps powering the
   cinematic site. (Preview deployments work for any branch.)

`web/vercel.json` is committed, so no dashboard build settings are needed
beyond Root Directory = `web` and Production Branch = `web-player`.

## API (serverless, `web/api/`)

| Route | Purpose |
| --- | --- |
| `GET /api/home` | Explore shelves (`FEmusic_home` + charts) |
| `GET /api/search?q=&filter=` | Search (params copied from the app's `SearchFilter`) |
| `GET /api/suggestions?q=` | Type-ahead suggestions + entity rows |
| `GET /api/browse?browseId=` | Album / artist / playlist pages |
| `GET /api/next?videoId=` | Watch-next / automix autoplay queue |
| `GET /api/stream-url?videoId=&quality=` | Direct audio URL (fallback only) |
| `GET /api/audio?videoId=&quality=` | **Ad-free audio proxy** (Range/seek support) |

The same handlers are mounted by `vite.config.js` in dev, so local and
Vercel behaviour match exactly.

Optional env var: `YOUTUBE_INNERTUBE_API_KEY` — overrides the public
InnerTube key the Android app ships with (server-side only).

## Notes & limits

- Online availability depends on region/rights, same as the app.
- Local files persist per-browser (IndexedDB): they stay on the device that
  added them, like files on a phone.
- Lyrics come from LRCLIB; instrumental/unmatched tracks show a friendly
  empty state.

Made with ❤️ — SubhuMusic · [Android app](https://github.com/subhadip2217/SubhuMusic/releases/latest) · [Cinematic site](https://subhumusic.vercel.app/)

## Self-hosted resolver (optional — for server-blocked tracks)

Some tracks (many Indian film songs) cannot be resolved from any
data-center IP: YouTube hard-blocks them (verified live from Vercel
US/Mumbai egress, with and without valid PO tokens), browsers cannot
call YouTube's API directly (no CORS grant), and the public
Piped/Invidious/Cobalt instances are dead or auth-walled. For those
tracks, run the tiny resolver in [`../resolver`](../resolver/README.md)
on your own home network (Node or Docker + a free Cloudflare quick
tunnel), then paste its `https://…trycloudflare.com` URL into
**Settings → Playback → Self-hosted resolver URL**. The app then
resolves those tracks from your residential IP first. Everything else
keeps using the hosted serverless resolver as before. Still totally
ad-free: the resolver only returns direct YouTube audio URLs.
