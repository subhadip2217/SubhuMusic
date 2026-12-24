import { innertube, webRemixCtx, collect, sendJson, q } from "./_lib.js";

export default async function handler(req, res) {
  try {
    const query = (q(req).get("q") || "").trim();
    if (!query) return sendJson(res, 200, { suggestions: [], items: [] });
    const data = await innertube("music/get_search_suggestions", { context: webRemixCtx(), input: query });
    const suggestions = [];
    const walk = (n) => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      if (n.searchSuggestionRenderer) {
        const r = n.searchSuggestionRenderer;
        const t = r.navigationEndpoint?.searchEndpoint?.query
          || (r.suggestion?.runs || r.suggestionQuery?.runs || []).map((x) => x.text || "").join("");
        if (t) suggestions.push(t);
      }
      Object.values(n).forEach(walk);
    };
    walk(data);
    return sendJson(res, 200, { suggestions: suggestions.slice(0, 10), items: collect(data).slice(0, 6) });
  } catch (e) {
    return sendJson(res, 502, { error: String(e.message || e) });
  }
}
