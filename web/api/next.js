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

// Watch-next / autoplay (RDAMVM…) queue — web equivalent of the Android
// app's auto-advance when a queue ends.
export default async function handler(req, res) {
  try {
    const videoId = q(req).get("videoId");
    const playlistId = q(req).get("playlistId");
    if (!videoId) return sendJson(res, 400, { error: "missing videoId" });

    const first = await innertube("next", { context: webRemixCtx(), videoId, isAudioOnly: true, ...(playlistId ? { playlistId } : {}) });
    let items = collect(first).filter((i) => i.kind === "song" && i.videoId !== videoId);

    const automix = !playlistId ? findAutomixPlaylist(first) : null;
    if (automix && automix !== playlistId) {
      try {
        const second = await innertube("next", { context: webRemixCtx(), videoId, playlistId: automix, isAudioOnly: true });
        const more = collect(second).filter((i) => i.kind === "song" && i.videoId !== videoId);
        if (more.length) items = more;
      } catch { /* keep first-pass items */ }
    }
    return sendJson(res, 200, { items });
  } catch (e) {
    return sendJson(res, 502, { error: String(e.message || e) });
  }
}
