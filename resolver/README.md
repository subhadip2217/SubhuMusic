# SubhuMusic self-hosted resolver

Some tracks (many Indian film songs) can't be resolved by the hosted web
app: YouTube hard-blocks stream resolution from data-center IPs (Vercel,
public Piped/Invidious/Cobalt instances), and browsers can't call
YouTube's API directly (no CORS permission). This tiny server fixes that
by resolving **from your home network** — your residential IP isn't
blocked — using a real PO token (BgUtils/BotGuard) + ANDROID_VR player
request. It returns the direct audio URL; the app plays it. Nothing else.

## Option A — Docker (easiest)

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/).
2. In this `resolver/` folder, run:
   ```
   docker compose up -d
   docker compose logs tunnel
   ```
3. The tunnel logs show a URL like `https://xxxx.trycloudflare.com`.
   Copy it into SubhuMusic Web → **Settings → Playback → Self-hosted
   resolver URL**, save, and play a song.

## Option B — Node directly (Windows/Mac/Linux)

1. Install [Node.js 22 LTS](https://nodejs.org/) and
   [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).
2. Terminal 1:
   ```
   cd resolver
   npm install
   npm start
   ```
3. Terminal 2:
   ```
   cloudflared tunnel --url http://localhost:8080
   ```
4. Copy the `https://…trycloudflare.com` URL from cloudflared's output
   into SubhuMusic Web's resolver URL setting (same as above).

## Option C — Android phone with Termux (no computer needed)

1. Install **Termux** from F-Droid (https://f-droid.org/packages/com.termux/),
   then open it and run:
   ```
   pkg update -y && pkg install -y nodejs git
   git clone https://github.com/subhadip2217/SubhuMusic.git
   cd SubhuMusic/resolver && npm install
   curl -L -o $PREFIX/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64
   chmod +x $PREFIX/bin/cloudflared
   termux-wake-lock
   npm start
   ```
2. Swipe in from the left edge → **New session**, then run:
   ```
   cloudflared tunnel --url http://localhost:8080
   ```
3. Copy the `https://xxxx.trycloudflare.com` URL from cloudflared into
   SubhuMusic Web → **Settings → Playback → Self-hosted resolver URL**,
   save, and play a song. Keep Termux open (and the phone charging) while
   listening; the tunnel URL changes if you restart cloudflared.

## Notes

- **Keep the computer on** (and online) while listening. Stop it and
  those tracks fall back to the hosted resolver, which works for most
  other songs.
- The quick-tunnel URL changes every time cloudflared restarts — just
  paste the new one into the app setting.
- The URL is effectively public while the tunnel runs: anyone with it
  can ask your resolver for stream URLs (only YouTube audio URLs — no
  personal data). Keep it to yourself; restart the tunnel to kill it.
- Test anytime in a browser: `https://YOUR-URL/health` →
  `{"ok":true,...}`, and `https://YOUR-URL/resolve?videoId=fsiPzT50ZiM`
  should return a JSON with a `url` field.
- Troubleshooting: run the same `/resolve` test URL; if it returns an
  error like "Sign in to confirm you're not a bot", your home IP is
  being treated as a bot too (rare on residential connections — try
  restarting your router for a fresh IP).
