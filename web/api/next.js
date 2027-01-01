import { innertube, webRemixCtx, collect, sendJson, q, makeLru, EDGE_CACHE_NEXT } from "./_lib.js";

function findAutomixPlaylist(data) {
  let found = null;
  const walk = (n) => {
    if (!n || typeof n !== "object" || found) return;
    if (n.watchPlaylistEndpoint?.playlistId?.startsWith("RDAMVM")) { found = n.watchPlaylistEndpoint.playlistId; return; }
    if (n.automixPlaylistVideoRenderer?.navigationEndpoint?.watchPlaylistEndpoint?.playlistId) {
      found = n.automixPlaylistVideoRenderer.navigationEndpoint.watchPlaylistEndpoint.playlistId; return;
    }
    Object.values(n).forEach(walk);
  };
  walk(data);
  return found;
}

function songItems(data, currentId) {
  return collect(data)
    .filter((item) => item.kind === "song" && item.videoId && item.videoId !== currentId)
    .slice(0, 18);
}

// Recommendations are the one part of the queue that needs a network round
// trip at track end, so this endpoint is on the instant-playback critical
// path twice: the client prefetches it, and this module keeps a per-instance
// LRU plus edge-cache headers so a repeat call is answered without touching
// YouTube at all.
const nextCache = makeLru(200);

function reply(res, playlistId, items) {
  // Only a real list may be cached at the edge: a transient resolver failure
  // returns no items, and caching that would silence Autoplay for minutes.
  return sendJson(res, 200, { items, playlistId }, items.length ? EDGE_CACHE_NEXT : "no-store");
}

// Match the Android app's Autoplay flow: try a generated RDAMVM radio mix
// first, then the ordinary Up Next list, then any automix playlist exposed
// by the normal response. This gives single-track playback a queue to continue.
export default async function handler(req, res) {
  try {
    const params = q(req);
    // Warm-up ping: boots the function while the user is still browsing, so
    // the recommendation request at track end is not paying a cold start.
    if (params.get("warm") === "1") {
      res.statusCode = 204;
      res.setHeader("Cache-Control", "no-store");
      return res.end();
    }
    const videoId = params.get("videoId");
    const requestedPlaylistId = params.get("playlistId");
    if (!videoId) return sendJson(res, 400, { error: "missing videoId" });

    const cacheKey = `${videoId}|${requestedPlaylistId || ""}`;
    const cached = nextCache.get(cacheKey);
    if (cached) return reply(res, cached.playlistId, cached.items);

    const radioPlaylistId = requestedPlaylistId || `RDAMVM${videoId}`;
    // The radio mix and the plain Up Next list are independent requests, so
    // run them together. Sequentially they cost two full InnerTube round
    // trips (~1.4s at track end) before the next song can even be chosen.
    const [radio, normal] = await Promise.allSettled([
      innertube("next", { context: webRemixCtx(), videoId, playlistId: radioPlaylistId }),
      innertube("next", { context: webRemixCtx(), videoId }),
    ]);

    let items = [];
    if (radio.status === "fulfilled") {
      items = songItems(radio.value, videoId);
    }
    if (!items.length && normal.status === "fulfilled") {
      items = songItems(normal.value, videoId);
    }

    if (!items.length) {
      const source = normal.status === "fulfilled" ? normal.value
        : radio.status === "fulfilled" ? radio.value
        : null;
      const automix = findAutomixPlaylist(source);
      if (automix && automix !== radioPlaylistId) {
        try {
          const mixed = await innertube("next", {
            context: webRemixCtx(),
            videoId,
            playlistId: automix,
          });
          items = songItems(mixed, videoId);
        } catch { /* no recommendations available for this track */ }
      }
    }

    if (items.length) nextCache.set(cacheKey, { items, playlistId: radioPlaylistId });
    return reply(res, radioPlaylistId, items);
  } catch (e) {
    return sendJson(res, 502, { error: String(e.message || e) });
  }
}
