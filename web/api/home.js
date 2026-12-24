import { innertube, webRemixCtx, collect, collectShelves, sendJson } from "./_lib.js";

// Home feed: same browseId the Android Explore screen uses
// (YouTubeMusic.getHome → FEmusic_home), enriched with the charts page
// shelves so logged-out visitors still get a rich Explore.
export default async function handler(req, res) {
  try {
    const [homeData, chartsData] = await Promise.all([
      innertube("browse", { context: webRemixCtx(), browseId: "FEmusic_home" }),
      innertube("browse", { context: webRemixCtx(), browseId: "FEmusic_charts" }).catch(() => null),
    ]);
    const shelves = collectShelves(homeData);
    const seen = new Set(shelves.map((s) => s.title.toLowerCase()));
    if (chartsData) {
      for (const s of collectShelves(chartsData)) {
        if (!seen.has(s.title.toLowerCase()) && s.items.length) {
          shelves.push(s);
          seen.add(s.title.toLowerCase());
        }
      }
    }
    const items = collect(homeData);
    if (!shelves.length && items.length) shelves.push({ title: "Explore music", items });
    return sendJson(res, 200, { shelves: shelves.slice(0, 10), items });
  } catch (e) {
    return sendJson(res, 502, { error: String(e.message || e) });
  }
}
