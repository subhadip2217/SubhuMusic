import { innertube, webRemixCtx, collect, sendJson, q } from "./_lib.js";

// Filter params copied from Android InnerTubeModels.SearchFilter
const FILTERS = {
  songs: "EgWKAQIIAWoMEA4QChADEAQQCRAF",
  videos: "EgWKAQIQAWoMEA4QChADEAQQCRAF",
  albums: "EgWKAQIYAWoMEA4QChADEAQQCRAF",
  artists: "EgWKAQIgAWoMEA4QChADEAQQCRAF",
  playlists: "EgWKAQIoAWoMEA4QChADEAQQCRAF",
  podcasts: "EgWKAQJQAWoMEA4QChADEAQQCRAF",
};

function topResult(data) {
  let top = null;
  const walk = (n) => {
    if (!n || typeof n !== "object" || top) return;
    if (n.musicCardShelfRenderer) {
      const c = n.musicCardShelfRenderer;
      const items = collect(c.contents || c);
      top = items[0] || null;
      return;
    }
    Object.values(n).forEach(walk);
  };
  walk(data);
  return top;
}

export default async function handler(req, res) {
  try {
    const query = (q(req).get("q") || "").trim();
    const filter = q(req).get("filter") || "all";
    if (!query) return sendJson(res, 400, { error: "missing q" });
    const payload = { context: webRemixCtx(), query };
    if (FILTERS[filter]) payload.params = FILTERS[filter];
    const data = await innertube("search", payload);
    let items = collect(data);
    let top = filter === "all" ? topResult(data) : null;

    // The unfiltered response's songs carry no artist/album columns
    // ("Song • 5:21"), so enrich them from a parallel Songs-filter search.
    if (filter === "all") {
      try {
        const songsData = await innertube("search", { context: webRemixCtx(), query, params: FILTERS.songs });
        const byId = new Map(collect(songsData).filter((i) => i.videoId).map((i) => [i.videoId, i]));
        const merge = (it) => {
          const hit = it && it.videoId ? byId.get(it.videoId) : null;
          if (!hit) return it;
          return {
            ...it,
            artist: it.artist && it.artist !== "Unknown artist" ? it.artist : hit.artist,
            artistId: it.artistId || hit.artistId,
            album: it.album || hit.album,
            albumId: it.albumId || hit.albumId,
            durationLabel: it.durationLabel || hit.durationLabel,
            duration: it.duration || hit.duration,
            thumbnail: it.thumbnail || hit.thumbnail,
          };
        };
        items = items.map(merge);
        top = merge(top);
      } catch { /* enrichment is best-effort */ }
    }
    return sendJson(res, 200, { items, top });
  } catch (e) {
    return sendJson(res, 502, { error: String(e.message || e) });
  }
}
