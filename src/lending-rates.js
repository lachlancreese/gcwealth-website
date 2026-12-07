// GET /api/lending-rates: the Reserve Bank's average variable rates on new home loans, from its monthly table F6
// (rba.gov.au/statistics/tables), cached for 12 hours. The calculators start their rate fields at these averages.
// Always answers 200: { ok: true, owner, investor, month, source } or { ok: false } if the table can't be read,
// in which case the pages keep the figures built in from data/rates.json.
const SOURCE = "https://www.rba.gov.au/statistics/tables/csv/f6-data.csv";
// New loans funded in the month, variable rate, all institutions.
const SERIES = { owner: "FLRHOFVA", investor: "FLRHIFVA" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function cells(line) {
  const out = [];
  let cur = "", quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

export function parseF6(csv) {
  const lines = String(csv).split(/\r?\n/);
  const idLine = lines.find((l) => l.startsWith("Series ID,"));
  if (!idLine) return null;
  const ids = cells(idLine);
  const col = { owner: ids.indexOf(SERIES.owner), investor: ids.indexOf(SERIES.investor) };
  if (col.owner < 1 || col.investor < 1) return null;
  const rows = lines.filter((l) => /^\d{2}\/\d{2}\/\d{4},/.test(l)).map(cells);
  // The latest month with both figures.
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i], owner = parseFloat(r[col.owner]), investor = parseFloat(r[col.investor]);
    if (owner > 1 && owner < 20 && investor > 1 && investor < 20) {
      const [, mm, yyyy] = r[0].split("/");
      return { owner: String(owner), investor: String(investor), month: `${MONTHS[Number(mm) - 1]} ${yyyy}` };
    }
  }
  return null;
}

export async function handleLendingRates(request, ctx) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(new URL("/api/lending-rates", request.url).toString());
  if (cache) {
    const hit = await cache.match(key);
    if (hit) return hit;
  }
  let body = { ok: false };
  try {
    const res = await fetch(SOURCE, { headers: { "User-Agent": "gcwealth.com.au lending rates check", Accept: "text/csv" }, cf: { cacheTtl: 3600 } });
    if (res.ok) {
      const got = parseF6(await res.text());
      if (got) body = { ok: true, ...got, source: "https://www.rba.gov.au/statistics/tables/#interest-rates" };
    }
  } catch (err) {
    console.error("lending rates", err);
  }
  const response = Response.json(body, { headers: { "Cache-Control": `public, max-age=${body.ok ? 43200 : 600}` } });
  if (cache && ctx) ctx.waitUntil(cache.put(key, response.clone()));
  return response;
}
