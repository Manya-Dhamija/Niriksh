// Live facts for one plot: land, water, climate, roads, coast, rules. Each part fails on its own and is then reported as not checked.
import { getJSON } from './ui.js';
import * as C from './site-checks.js';
import * as RT from './route-engine.js';
import * as F from './flood-engine.js';
import * as E from './sthal-engine.js';
import * as MVT from './mvt.js';

const once = (url) => { let p; return () => (p ??= getJSON(url).catch((e) => { p = null; throw e; })); };
export const sthalData = once('data/sthal.json');
const riskData = once('data/india-risk.json'), districts = once('data/india-districts.json'), coast = once('data/india-coast.json'), access = once('data/india-access.json'), assamGrid = once('data/assam/grid.json'); const groundwater = once('data/india-groundwater.json');
const c2050 = once('data/india-climate2050.json');
/** CMIP6 change by 2040-2059 at the nearest 0.25-degree cell: [p10, median, p90] warming of daily maxima, wettest-day %, humidity points. */
async function change2050(lat, lon) {
  try {
    const g = await c2050(), i = Math.round((lat - g.lat0) / g.step), j = Math.round((lon - g.lon0) / g.step);
    if (i < 0 || j < 0 || i >= g.nlat || j >= g.nlon) return null; const k = i * g.nlon + j;
    return g.t50[k] == null ? null : { dT: [g.t10[k] / 10, g.t50[k] / 10, g.t90[k] / 10], rx: g.rx[k], rh: g.rh[k] / 10 };
  } catch { return null; }
}
const pad = (v, w) => String(v).padStart(w, '0');

/** Where the plot is: state and district from simplified borders. */
export async function place(lat, lon) { try { return RT.locate(await districts(), lat, lon) || { state: '', district: '' }; } catch { return { state: '', district: '' }; } }

/** Years with water seen, averaged over the plot (0 where never seen); and whether land within 1 km floods now and then. */
/** River flood depth on the plot for return periods of 10 to 500 years: EC JRC GloFAS flood hazard maps v2.1 (90 m), served as COGs on Source Cooperative.
 *  Returns, per return period, the share of the plot under water and the mean depth there. Null outside the maps. */
const JRC_ID = { '40,60': 177, '30,60': 178, '40,70': 183, '30,70': 184, '20,70': 185, '10,70': 186, '40,80': 191, '30,80': 192, '20,80': 193, '10,80': 194, '40,90': 199, '30,90': 200, '20,90': 201, '10,90': 202, '30,100': 209 };
export const JRC_RP = [10, 20, 50, 75, 100, 200, 500];
async function riverDepths(poly) {
  const [la, lo] = C.centre(poly), n = Math.floor(la / 10) * 10 + 10, e = Math.floor(lo / 10) * 10, id = JRC_ID[`${n},${e}`]; if (!id) return null;
  const base = `https://data.source.coop/nlebovits/jrc-glofas`, tile = `ID${id}_N${n}_E${e}`;
  const rows = await Promise.all(JRC_RP.map((rp) => C.readCog(`${base}/depth-rp${rp}/${tile}/${tile}_RP${rp}_depth.tif`, poly, 1 / 1200, true)));
  // the first return period that wets each 90 m cell (1000 = none), keyed by its row and column in the tile
  const cls = new Map(); rows[0].pos.forEach(([a, b], i) => { const k = JRC_RP.find((_, r) => rows[r][i] > 0) ?? 1000; cls.set(`${Math.floor((n - a) * 1200)},${Math.floor((b - e) * 1200)}`, k); });
  return { n, e, cls, rp: JRC_RP, wet: rows.map((v) => v.filter((d) => d > 0).length / v.length), depth: rows.map((v) => { const w = v.filter((d) => d > 0); return w.length ? w.reduce((a, b) => a + b, 0) / w.length : 0; }) };
}
async function recurrence(poly) {
  const [la, lo] = C.centre(poly), url = `https://storage.googleapis.com/global-surface-water/downloads2021/recurrence/recurrence_${Math.floor(lo / 10) * 10}E_${Math.floor(la / 10) * 10 + 10}Nv1_4_2021.tif`;
  const v = await C.readCog(url, poly, 0.00025), side = Math.sqrt(C.polyArea(poly) * 1e4) + 2000;
  const ring = await C.readCog(url, C.squareAround(la, lo, side * side / 1e4), 0.00025).catch(() => null);
  return { recur: v.reduce((s, x) => s + (x > 0 && x <= 100 ? x / 100 : 0), 0) / v.length, wetNear: ring ? ring.filter((x) => x > 0 && x < 90).length / ring.length : null };
}

/** Assam only: the flood model's chance for each 76 m map pixel inside the plot, averaged over land. */
const tiles = new Map();
const img = (src) => { if (!tiles.has(src)) tiles.set(src, new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => { tiles.delete(src); no(new Error('tile')); }; i.src = src; })); return tiles.get(src); };
async function assamChance(poly) {
  const g = await assamGrid(), have = new Set(g.tiles), px = poly.map(([a, b]) => F.toPx(a, b));
  const x0 = Math.floor(Math.min(...px.map((p) => p[0]))) - 1, x1 = Math.ceil(Math.max(...px.map((p) => p[0]))) + 1, y0 = Math.floor(Math.min(...px.map((p) => p[1]))) - 1, y1 = Math.ceil(Math.max(...px.map((p) => p[1]))) + 1;
  const W = x1 - x0, H = y1 - y0; if (W * H > 250000) throw new Error('plot too large');
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d', { willReadFrequently: true });
  for (let a = x0 >> 8; a <= (x1 - 1) >> 8; a++) for (let b = y0 >> 8; b <= (y1 - 1) >> 8; b++) if (have.has(`${a}_${b}`)) c.drawImage(await img(`data/assam/tiles/${a}_${b}.png`), a * 256 - x0, b * 256 - y0);
  const d = c.getImageData(0, 0, W, H).data, N = 2 ** 11 * 256; let s = 0, n = 0, all = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const la = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + y0 + 0.5) / N))) * 180 / Math.PI, lo = (x + x0 + 0.5) / N * 360 - 180; if (!C.inside(poly, la, lo)) continue; all++;
    const i = (y * W + x) * 4; if (!d[i + 3]) continue; const v = F.decode(d[i], d[i + 1], d[i + 2]); if (!v || v.use === 3) continue; s += v.p; n++;
  }
  if (!all) { const [la, lo] = C.centre(poly), [X, Y] = F.toPx(la, lo), i = ((Math.floor(Y) - y0) * W + Math.floor(X) - x0) * 4, v = d[i + 3] ? F.decode(d[i], d[i + 1], d[i + 2]) : null; if (v) return v.p; }
  if (!n) throw new Error('outside the flood map');
  return s / n;
}

/** Daily weather for 30 years: ERA5 through Open-Meteo, or NASA POWER if that fails. NASA POWER runs hot on the hottest days in north and central India (see the method page), so the result says which one was used. */
const wx = new Map();
const era5 = (lat, lon) => getJSON(`https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&start_date=1995-01-01&end_date=2024-12-31&daily=temperature_2m_max,temperature_2m_mean,dew_point_2m_mean,precipitation_sum,shortwave_radiation_sum&timezone=Asia%2FKolkata`, { timeout: 60000, tries: 2 })
  .then((j) => { const d = j.daily, P = { T2M_MAX: {}, T2M: {}, T2MDEW: {}, PRECTOTCORR: {}, ALLSKY_SFC_SW_DWN: {} }; d.time.forEach((t, i) => { const k = t.replaceAll('-', ''); if (d.temperature_2m_max[i] == null) return; P.T2M_MAX[k] = d.temperature_2m_max[i]; P.T2M[k] = d.temperature_2m_mean[i] ?? -999; P.T2MDEW[k] = d.dew_point_2m_mean[i] ?? -999; P.PRECTOTCORR[k] = d.precipitation_sum[i] ?? 0; P.ALLSKY_SFC_SW_DWN[k] = d.shortwave_radiation_sum[i] == null ? -999 : d.shortwave_radiation_sum[i] / 3.6; }); return { properties: { parameter: P }, src: 'era5' }; });
const power = (lat, lon) => getJSON(`https://power.larc.nasa.gov/api/temporal/daily/point?parameters=T2M_MAX,T2M,T2MDEW,PRECTOTCORR,ALLSKY_SFC_SW_DWN&community=RE&longitude=${lon.toFixed(2)}&latitude=${lat.toFixed(2)}&start=19950101&end=20241231&format=JSON`, { timeout: 90000 }).then((j) => ({ ...j, src: 'power' }));
export function weather(lat, lon) {
  const k = `${(Math.round(lat * 4) / 4).toFixed(2)},${(Math.round(lon * 4) / 4).toFixed(2)}`;
  if (!wx.has(k)) wx.set(k, Promise.all([sthalData(), era5(lat, lon).catch(() => power(lat, lon)), change2050(lat, lon)])
    .then(([D, j, local]) => ({ ...E.climate(j, D, D.climate.bias[j.src], local), src: j.src })).catch((e) => { wx.delete(k); throw e; }));
  return wx.get(k);
}

/** Major roads near a point, from OpenStreetMap vector tiles (OpenFreeMap); the small-scale map if the tiles do not load. */
const tileJSON = once('https://tiles.openfreemap.org/planet'), MAJOR = new Set(['motorway', 'trunk', 'primary']);
const vt = new Map();
async function roadTile(z, x, y) {
  const k = `${z}/${x}/${y}`;
  if (!vt.has(k)) vt.set(k, (async () => { const t = (await tileJSON()).tiles[0].replace('{z}', z).replace('{x}', x).replace('{y}', y), r = await fetch(t, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('tile ' + r.status); return MVT.lines(new Uint8Array(await r.arrayBuffer()), 'transportation', (p) => MAJOR.has(p.class), z, x, y); })().catch((e) => { vt.delete(k); throw e; }));
  return vt.get(k);
}
export async function roads(lat, lon) {
  const z = 10, n = 2 ** z, X = Math.floor((lon + 180) / 360 * n), Y = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n), jobs = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) jobs.push(roadTile(z, X + dx, Y + dy));
  try { const lines = (await Promise.all(jobs)).flat(); if (lines.length) return { lines, src: 'osm' }; } catch { /* fall back */ }
  const a = await access(); return { lines: a.roads, src: 'ne' };
}
export async function city(lat, lon, min = 5e5) {
  const a = await access(); let best = null;
  for (const [name, pop, lo, la] of a.towns) if (pop >= min) { const d = C.km(lat, lon, la, lo); if (!best || d < best.km) best = { name, pop, km: d }; }
  return best;
}

/**
 * All facts for a plot. onPart(facts) is called as each part arrives.
 * opts.light: skip climate (taken from the main plot) for nearby candidates.
 */
export async function facts(poly, opts = {}, onPart = () => {}) {
  const [lat, lon] = C.centre(poly), s = { lat, lon, ha: C.polyArea(poly) }, R = await riskData().catch(() => null);
  Object.assign(s, await place(lat, lon)); onPart(s);
  try { const g = (await groundwater()).d[`${s.state}|${s.district}`]; if (g) s.gw = { soe: g[0], oe: g[1], crit: g[2], semi: g[3] }; } catch {}
  const job = async (k, f) => { try { await f(); } catch (e) { console.warn('sthal', k, e); s[k] ??= null; } onPart(s); };
  await Promise.all([
    job('checks', async () => {
      const c = await C.runChecks(poly); s.slope = c.terrain; s.land = c.land; s.protect = c.nature;
      if (c.subs?.[0]) { s.subKm = c.subs[0].d; s.subName = `${c.subs[0].name}, ${c.subs[0].kv} kV`; s.sub = c.subs[0]; }
      if (c.water) { s.flood = { ...(s.flood || {}), seen: c.water.seen, low: c.water.low }; s.hand = c.water.hand; }
    }),
    job('river', async () => { s.river = await riverDepths(poly).catch(() => riverDepths(poly)); }),
    job('recur', async () => { const r = await recurrence(poly).catch(() => recurrence(poly)); s.flood = { ...(s.flood || {}), ...r }; }),
    s.state === 'Assam' ? job('assam', async () => { s.flood = { ...(s.flood || {}), assam: await assamChance(poly) }; }) : null,
    job('coast', async () => { s.coastKm = E.lineKm(await coast(), lat, lon); }),
    job('road', async () => { const r = await roads(lat, lon); s.hwKm = E.lineKm(r.lines, lat, lon); s.hwSrc = r.src; s.city = await city(lat, lon); }),
    opts.clim ? (s.clim = opts.clim, null) : job('clim', async () => { s.clim = await weather(lat, lon); }),
  ]);
  // The flood estimate needs both the water history and the height above drainage; without the history there is no estimate.
  if (s.flood && s.flood.recur == null && s.flood.assam == null) s.flood = null;
  if (R) { const g = R.gib.districts[s.district]; s.gib = g === 'Rajasthan' || (g === 'Gujarat' && C.km(lat, lon, 23.25, 68.83) < 40); s.gibNote = R.gib.note; }
  return s;
}
