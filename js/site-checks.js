// Live site screening for any plot in India. Each check fails on its own,
// and a failed check is reported as "not checked", never as a pass.
import { getJSON } from './ui.js';

const R = 6371, RAD = Math.PI / 180;
export const km = (a, b, c, d) => {
  const s = Math.sin((c - a) * RAD / 2) ** 2 + Math.cos(a * RAD) * Math.cos(c * RAD) * Math.sin((d - b) * RAD / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};
/** Square plot of a given area. Plots are arrays of [lat, lon]. */
export function squareAround(lat, lon, hectares) {
  const dy = Math.sqrt(hectares / 100) / 2 / 111.2, dx = dy / Math.cos(lat * RAD);
  return [[lat - dy, lon - dx], [lat - dy, lon + dx], [lat + dy, lon + dx], [lat + dy, lon - dx]];
}
export function polyArea(p) { // hectares
  const k = 111.32, c = Math.cos(p[0][0] * RAD); let a = 0;
  p.forEach((q, i) => { const n = p[(i + 1) % p.length]; a += q[1] * c * n[0] - n[1] * c * q[0]; });
  return Math.abs(a) / 2 * k * k * 100;
}
export const centre = (p) => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
export const inside = (p, la, lo) => {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][0] > la) !== (p[j][0] > la) && lo < (p[j][1] - p[i][1]) * (la - p[i][0]) / (p[j][0] - p[i][0]) + p[i][1]) c = !c;
  return c;
};
const bbox = (p) => [Math.min(...p.map((q) => q[1])), Math.min(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0]))];
const pad = (v, w) => String(v).padStart(w, '0');
const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => no(new Error('tile')); i.src = src; });

/** Slope over a ~270 m baseline from Terrarium elevation tiles. */
async function terrain(poly) {
  const z = 12, n = 2 ** z, [w, s, e, nn] = bbox(poly);
  const X = (lo) => (lo + 180) / 360 * n * 256, Y = (la) => (1 - Math.asinh(Math.tan(la * RAD)) / Math.PI) / 2 * n * 256;
  const x0 = Math.floor(X(w)) - 9, x1 = Math.ceil(X(e)) + 9, y0 = Math.floor(Y(nn)) - 9, y1 = Math.ceil(Y(s)) + 9, W = x1 - x0, H = y1 - y0;
  if (W * H > 4e6) throw new Error('plot too large');
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true }), jobs = [];
  for (let tx = x0 >> 8; tx <= (x1 - 1) >> 8; tx++) for (let ty = y0 >> 8; ty <= (y1 - 1) >> 8; ty++)
    jobs.push(loadImg(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${tx}/${ty}.png`).then((i) => g.drawImage(i, tx * 256 - x0, ty * 256 - y0)));
  await Promise.all(jobs);
  const d = g.getImageData(0, 0, W, H).data, raw = new Float32Array(W * H), el = new Float32Array(W * H);
  for (let i = 0; i < raw.length; i++) raw[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
  // Elevation noise of 2-3 m reads as false slope on flat land, so smooth over ~240 m first.
  const box = (src, dst) => { for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { let t = 0; for (let a = -2; a < 3; a++) for (let b = -2; b < 3; b++) t += src[(y + a) * W + x + b]; dst[y * W + x] = t / 25; } };
  const tmp = raw.slice(); box(raw, tmp); el.set(tmp); box(tmp, el);
  const m = 40075016 * Math.cos(centre(poly)[0] * RAD) / (n * 256), sl = []; let lo = 1e9, hi = -1e9;
  for (let y = 9; y < H - 9; y++) for (let x = 9; x < W - 9; x++) {
    const la = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + y0 + 0.5) / (n * 256)))) / RAD, ln = (x + x0 + 0.5) / (n * 256) * 360 - 180;
    if (!inside(poly, la, ln)) continue;
    const i = y * W + x, gx = (el[i + 4] - el[i - 4]) / (8 * m), gy = (el[i + 4 * W] - el[i - 4 * W]) / (8 * m);
    sl.push(Math.hypot(gx, gy) * 100); lo = Math.min(lo, el[i]); hi = Math.max(hi, el[i]);
  }
  if (!sl.length) throw new Error('plot too small');
  return { mean: sl.reduce((a, b) => a + b) / sl.length, steep: sl.filter((v) => v > 8).length / sl.length, lo, hi };
}

const LC = { 10: 'Trees', 20: 'Shrubs', 30: 'Grass', 40: 'Cropland', 50: 'Buildings', 60: 'Bare ground', 70: 'Snow', 80: 'Water', 90: 'Wetland', 95: 'Mangrove', 100: 'Moss' };
async function landCover(poly) {
  const [la, lo] = centre(poly), t3 = (v, w) => pad(Math.floor(v / 3) * 3, w);
  const id = `ESA_WorldCover_10m_2021_v200_N${t3(la, 2)}E${t3(lo, 3)}`, ring = [...poly, poly[0]].map(([a, b]) => [b, a]);
  const j = await getJSON(`https://planetarycomputer.microsoft.com/api/data/v1/item/statistics?collection=esa-worldcover&item=${id}&assets=map&categorical=true&max_size=512`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }) });
  const [c, k] = Object.values(j.properties.statistics)[0].histogram, t = c.reduce((a, b) => a + b, 0), o = {};
  k.forEach((v, i) => { if (c[i] && LC[v]) o[LC[v]] = c[i] / t; });
  if (!Object.keys(o).length) throw new Error('no land cover');
  return o;
}

/** Read only the pixels inside the plot from a cloud-hosted GeoTIFF. */
/** Pixel values inside the plot. With pos, also each pixel's centre as [lat, lon] (out.pos). */
export async function readCog(url, poly, res, pos = false) {
  const im = await (await GeoTIFF.fromUrl(url)).getImage(), [ox, oy] = im.getOrigin(), [w, s, e, n] = bbox(poly);
  const win = [Math.max(0, Math.floor((w - ox) / res)), Math.max(0, Math.floor((oy - n) / res)), Math.min(im.getWidth(), Math.ceil((e - ox) / res)), Math.min(im.getHeight(), Math.ceil((oy - s) / res))];
  if (Math.floor((w - ox) / res) < 0 || Math.floor((oy - n) / res) < 0 || Math.ceil((e - ox) / res) > im.getWidth() || Math.ceil((oy - s) / res) > im.getHeight()) throw new Error('plot crosses a data tile'); // never report on part of a plot
  const [d] = await im.readRasters({ window: win }), ww = win[2] - win[0], out = [], at = [];
  for (let i = 0; i < d.length; i++) { const la = oy - (win[1] + Math.floor(i / ww) + 0.5) * res, lo = ox + (win[0] + i % ww + 0.5) * res; if (inside(poly, la, lo)) { out.push(d[i]); if (pos) at.push([la, lo]); } }
  if (pos) out.pos = at;
  if (!out.length) throw new Error('plot too small');
  return out;
}
async function water(poly) {
  const [la, lo] = centre(poly);
  const [hand, occ] = await Promise.all([
    readCog(`https://glo-30-hand.s3.amazonaws.com/v1/2021/Copernicus_DSM_COG_10_N${pad(Math.floor(la), 2)}_00_E${pad(Math.floor(lo), 3)}_00_HAND.tif`, poly, 1 / 3600, true),
    readCog(`https://storage.googleapis.com/global-surface-water/downloads2021/occurrence/occurrence_${Math.floor(lo / 10) * 10}E_${Math.floor(la / 10) * 10 + 10}Nv1_4_2021.tif`, poly, 0.00025),
  ]);
  // hand: height above the nearest drain for every 30 m cell, with its position, for the flood model
  return { low: hand.filter((v) => v >= 0 && v < 2).length / hand.length, seen: occ.filter((v) => v > 0 && v <= 100).length / occ.length, hand: { v: Array.from(hand), pos: hand.pos } };
}

let subs, parks;
async function bundled() { subs ??= await getJSON('data/india-substations.json'); parks ??= await getJSON('data/india-protected.json'); }
export async function nearestSubs(la, lo, minKv = 110, n = 5) {
  await bundled();
  return subs.filter((s) => s[2] >= minKv && Math.abs(s[1] - la) < 1.5 && Math.abs(s[0] - lo) < 1.7)
    .map((s) => ({ lon: s[0], lat: s[1], kv: s[2], name: s[3] || 'Unnamed substation', d: km(la, lo, s[1], s[0]) })).sort((a, b) => a.d - b.d).slice(0, n);
}
async function nature(la, lo) {
  await bundled();
  return parks.map((p) => ({ name: p[2], d: km(la, lo, Math.max(p[4], Math.min(p[6], la)), Math.max(p[3], Math.min(p[5], lo))) })).sort((a, b) => a.d - b.d)[0];
}

/** onPart(partial) is called as each check finishes; a check still running is undefined. */
export async function runChecks(poly, onPart = () => {}) {
  const [la, lo] = centre(poly), jobs = { terrain: () => terrain(poly), land: () => landCover(poly), water: () => water(poly), subs: () => nearestSubs(la, lo), nature: () => nature(la, lo) }, out = {};
  await Promise.all(Object.entries(jobs).map(async ([k, f]) => { try { out[k] = await f().catch(() => f()); } catch (e) { console.warn(k, e); out[k] = null; } onPart(out); }));
  return out;
}

const P = (v) => (v > 0 && v < 0.01 ? 'under 1%' : Math.round(v * 100) + '%');
/** Raw checks to rows: {name, level: good|warn|bad|na, finding, next}. */
export function judge(c) {
  const rows = [], add = (name, level, finding, next) => rows.push({ name, level, finding, next });
  const na = (name, v) => v === undefined ? add(name, 'wait', 'Still reading the data.', '') : add(name, 'na', 'The data did not load, or the plot crosses the edge of a data tile.', 'Run the checks again, or check this by hand.');
  if (c.terrain) {
    const t = c.terrain, lv = t.mean < 3 && t.steep < 0.05 ? 'good' : t.mean < 7 ? 'warn' : 'bad';
    add('Slope', lv, `Average ${t.mean.toFixed(1)}%. ${P(t.steep)} of the plot is steeper than 8%. Height runs from ${Math.round(t.lo)} to ${Math.round(t.hi)} m.`, lv === 'good' ? 'Confirm with a topographic survey.' : 'Get a drone survey and an earthwork quote before signing for land.');
  } else na('Slope', c.terrain);
  if (c.land) {
    const l = c.land, hard = (l.Trees || 0) + (l.Water || 0) + (l.Wetland || 0) + (l.Mangrove || 0), bld = l.Buildings || 0, soft = (l.Cropland || 0) + bld;
    const top = Object.entries(l).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k.toLowerCase()} ${P(v)}`).join(', ');
    add('Land use', hard > 0.25 || bld > 0.1 ? 'bad' : hard > 0.08 || soft > 0.2 ? 'warn' : 'good', top[0].toUpperCase() + top.slice(1) + ' (2021 satellite).',
      bld > 0.1 ? 'Buildings stand on this plot. Move it to open land nearby.' : hard > 0.08 ? 'Check forest and wetland status with the state forest department.' : soft > 0.2 ? 'Farmland: check land conversion rules, tenancy and grazing rights.' : 'Verify ownership, grazing use and revenue records.');
  } else na('Land use', c.land);
  if (c.water) {
    const w = c.water, lv = w.seen > 0.15 || (w.seen > 0.03 && w.low > 0.5) ? 'bad' : w.seen > 0.01 || w.low > 0.25 ? 'warn' : 'good';
    add('Flooding', lv, `Satellites saw water on ${P(w.seen)} of the plot at some time from 1984 to 2021. ${P(w.low)} lies within 2 m of the nearest drainage level.`, lv === 'good' ? 'Confirm local drainage on a site visit.' : 'Commission a drainage study. Raise inverters and transformers.');
  } else na('Flooding', c.water);
  if (c.subs) {
    const s = c.subs[0];
    if (s) add('Grid', s.d < 15 ? 'good' : s.d < 40 ? 'warn' : 'bad', `${s.name}, ${s.kv} kV, is ${s.d.toFixed(1)} km away in a straight line.`, 'Ask the transmission utility for spare capacity and its date. Distance shows neither.');
    else add('Grid', 'bad', 'No substation of 110 kV or more is mapped within about 150 km.', 'Confirm with the state transmission utility.');
  } else na('Grid', c.subs);
  if (c.nature) {
    const n = c.nature;
    add('Protected areas', n.d < 1 ? 'bad' : n.d < 10 ? 'warn' : 'good', n.d < 1 ? `Inside or beside the outer limits of ${n.name}.` : `Nearest is ${n.name}, at least ${n.d.toFixed(0)} km away.`,
      (n.d < 10 ? 'Check the eco-sensitive zone and wildlife clearance. ' : '') + 'In Rajasthan and Gujarat, also check Great Indian Bustard zones, which are not in this data.');
  } else na('Protected areas', c.nature);
  return rows;
}
