# SubhuMusic Web — ad-free web player

This folder is the **web version of the SubhuMusic Android app**, living on
the `web-version` branch of
[`subhadip2217/SubhuMusic`](https://github.com/subhadip2217/SubhuMusic).
Nothing on `master` (the Android app) is changed by this branch — every file
here is new, under `web/`.

## Totally ad-free

- No ad networks, no sponsored slots, no analytics/trackers, no third-party
  scripts. The only requests are to this project's own `/api/*` functions,
  artwork CDNs, and LRCLIB for lyrics.
- Playback is **audio-only**: the server resolves the audio stream exactly
  like the APK does (InnerTube `ANDROID`/`IOS` clients, see
  `api/_lib.js`) and proxies the bytes with HTTP Range support, so there is
  no video ad can ever be inserted and seeking works.

## Features (mirroring the Android app)

- **Explore** — home shelves + charts, mood chips, quick picks, Listen again
- **Search** — All / Songs / Videos / Albums / Artists / Playlists with live
  suggestions and a best-match card, like the app's search ranking
- **Player** — queue with drag-reorder, shuffle/repeat (all + one), seek,
  volume, playback speed, autoplay/Up-Next when the queue ends
- **Synced lyrics** — LRCLIB, tap a line to seek (Android: `LRCLIB` provider)
- **Sleep timer** — 5/10/15/30/45/60 min or end-of-track, optional default
- **Visualizer** — live WebAudio bars in the full player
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
npm run build      # production build → dist/
```

## Deploy on Vercel (separate project — does not touch the cinematic site)

The existing `subhumusic-cinema` Vercel project (root `website/`, production
branch `master`, domain `subhumusic.vercel.app`) is untouched. Create a
**new** Vercel project for the web player:

1. Vercel → Add New Project → import `subhadip2217/SubhuMusic`
2. **Root Directory:** `web`
3. **Framework:** Vite (preset) — `vercel.json` already sets
   build/output/rewrites; `api/*.js` become serverless functions automatically
4. Set the project's **Production Branch** to `web-version` so pushes to
   this branch deploy production, while `master` keeps powering the
   cinematic site. (Preview deployments work for any branch.)

`web/vercel.json` is committed, so no dashboard build settings are needed
beyond Root Directory = `web`.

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

## Notes & limits

- Online availability depends on region/rights, same as the app.
- Local files persist per-browser (IndexedDB): they stay on the device that
  added them, like files on a phone.
- Lyrics come from LRCLIB; instrumental/unmatched tracks show a friendly
  empty state.

Made with ❤️ — SubhuMusic · [Android app](https://github.com/subhadip2217/SubhuMusic/releases/latest) · [Cinematic site](https://subhumusic.vercel.app/)
