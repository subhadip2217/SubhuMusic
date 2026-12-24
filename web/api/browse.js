import { innertube, webRemixCtx, collect, collectShelves, pageHeader, sendJson, q } from "./_lib.js";

// Album/playlist tracklists have blank artist columns — the artist lives
// in the page header (strapline / subtitle), so backfill it when missing.
function headerArtist(header) {
  if (!header) return null;
  if (header.artist) return header.artist;
  const parts = (header.subtitle || "").split("•").map((x) => x.trim()).filter(Boolean);
  const useful = parts.filter((p) =>
    !/^(album|single|ep|playlist|artist|podcast)$/i.test(p) &&
    !/^\d{4}$/.test(p) &&
    !/\bsongs?\b/i.test(p) &&
    !/^\d{1,2}:\d{2}(:\d{2})?$/.test(p)
  );
  return useful[0] || null;
}

export default async function handler(req, res) {
  try {
    const browseId = q(req).get("browseId");
    if (!browseId) return sendJson(res, 400, { error: "missing browseId" });
    const data = await innertube("browse", { context: webRemixCtx(), browseId });
    const header = pageHeader(data);
    const artist = headerArtist(header);
    const items = collect(data).map((it) =>
      it.kind === "song" && artist && (!it.artist || it.artist === "Unknown artist")
        ? { ...it, artist }
        : it
    );
    return sendJson(res, 200, {
      header,
      items,
      shelves: collectShelves(data).filter((s) => s.items.length),
    });
  } catch (e) {
    return sendJson(res, 502, { error: String(e.message || e) });
  }
}
