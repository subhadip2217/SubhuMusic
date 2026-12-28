import { innertube, webRemixCtx, collect, sendJson, q } from "./_lib.js";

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

// Match the Android app's Autoplay flow: try a generated RDAMVM radio mix
// first, then the ordinary Up Next list, then any automix playlist exposed
// by the normal response. This gives single-track playback a queue to continue.
export default async function handler(req, res) {
  try {
    const videoId = q(req).get("videoId");
    const requestedPlaylistId = q(req).get("playlistId");
    if (!videoId) return sendJson(res, 400, { error: "missing videoId" });

    const radioPlaylistId = requestedPlaylistId || `RDAMVM${videoId}`;
    let radioResponse = null;
    let items = [];

    try {
      radioResponse = await innertube("next", {
        context: webRemixCtx(),
        videoId,
        playlistId: radioPlaylistId,
        isAudioOnly: true,
      });
      items = songItems(radioResponse, videoId);
    } catch { /* fall back to the normal Up Next request below */ }

    let normalResponse = null;
    if (!items.length) {
      try {
        normalResponse = await innertube("next", {
          context: webRemixCtx(),
          videoId,
          isAudioOnly: true,
        });
        items = songItems(normalResponse, videoId);
      } catch { /* retain any radio results, if available */ }
    }

    const automix = findAutomixPlaylist(normalResponse || radioResponse);
    if (!items.length && automix && automix !== radioPlaylistId) {
      try {
        const mixed = await innertube("next", {
          context: webRemixCtx(),
          videoId,
          playlistId: automix,
          isAudioOnly: true,
        });
        items = songItems(mixed, videoId);
      } catch { /* no recommendations available for this track */ }
    }

    return sendJson(res, 200, { items, playlistId: radioPlaylistId });
  } catch (e) {
    return sendJson(res, 502, { error: String(e.message || e) });
  }
}
