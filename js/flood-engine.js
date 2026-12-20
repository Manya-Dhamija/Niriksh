// Niriksh flood engine: return periods, live outlook and exposure sums. No DOM.

/** Years with a radar picture of each place. */
export const YEARS = [2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024];
/** Years with a flooded-area total: ISRO measured 1998 to 2023; 2024 and 2025 come from our yearly model. */
export const HIST = Array.from({ length: 28 }, (_, i) => 1998 + i), MEASURED = 2023;
/** Level n is all land with at least this chance of flooding in the next monsoon. Places in one level do not all flood in the same year. */
export const SCENARIOS = [
  { id: 1, name: 'More likely than not', freq: '50% chance or more next monsoon', land: 'more likely than not to flood next monsoon', min: 0.5, T: 2 },
  { id: 2, name: '1 in 4 or more', freq: '25% chance or more', land: 'with at least a 1 in 4 chance of flooding next monsoon', min: 0.25, T: 4 },
  { id: 3, name: '1 in 10 or more', freq: '10% chance or more', land: 'with at least a 1 in 10 chance of flooding next monsoon', min: 0.1, T: 10 },
  { id: 4, name: '1 in 50 or more', freq: '2% chance or more: rare, severe floods', land: 'with at least a 1 in 50 chance of flooding next monsoon', min: 0.02, T: 50 },
];
/** Tiles store the chance in 32 steps, evenly spaced in log-odds. */
export const chance = (step) => (step ? 1 / (1 + Math.exp(5.3 - 0.25 * step)) : 0);
export const level = (p) => SCENARIOS.find((s) => p >= s.min)?.id ?? 0;
export const LEVEL_OF = Array.from({ length: 32 }, (_, k) => level(chance(k)));
/** Chance of at least one flood in n monsoons, if years are independent. */
export const within = (p, n) => 1 - (1 - p) ** n;

/** Return period in years of a discharge, from the station's Gumbel fit. */
export function returnPeriod(st, q) {
  const q2 = st.rp[2], a = (st.rp[100] - q2) / (4.600149 - 0.366513), u = q2 - 0.366513 * a;
  return 1 / (1 - Math.exp(-Math.exp(-(q - u) / a)));
}
export const scenarioFor = (T) => (T >= 15 ? 4 : T >= 6 ? 3 : T >= 3 ? 2 : T >= 1.5 ? 1 : 0);

/** Normal flow for a date from the 5-day climatology table. */
export function normalFlow(st, iso, key = 'p50') {
  const d = new Date(iso + 'T00:00Z'), doy = Math.min(364, Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5)), c = st.clim[key];
  const x = doy / 5, i = Math.floor(x) % c.length, j = (i + 1) % c.length, f = x - Math.floor(x); return c[i] * (1 - f) + c[j] * f;
}

/**
 * Turn one forecast into a plain status.
 * f: {time[], mid[], lo[], hi[], max[]}; today: ISO date.
 * level 0 none, 1 small chance, 2 possible, 3 more likely than not, 4 likely.
 */
export function outlook(st, f, today) {
  const ix = f.time.map((t, i) => i).filter((i) => f.time[i] >= today && f.mid[i] != null);
  if (!ix.length) return null;
  const peakOf = (a) => ix.reduce((m, i) => (a[i] != null && a[i] > m.q ? { q: a[i], day: f.time[i] } : m), { q: -1, day: null });
  const mid = peakOf(f.mid), hi = peakOf(f.hi), lo = peakOf(f.lo), mx = peakOf(f.max), thr = st.rp[2];
  const level = lo.q >= thr ? 4 : mid.q >= thr ? 3 : hi.q >= thr ? 2 : mx.q >= thr ? 1 : 0;
  const ref = level >= 3 ? f.mid : level === 2 ? f.hi : f.max, cross = level ? ix.find((i) => ref[i] >= thr) : null;
  const T = returnPeriod(st, mid.q), Thi = returnPeriod(st, hi.q);
  return { level, peak: mid, high: hi, T, Thi, scenario: scenarioFor(level >= 3 ? T : level === 2 ? Thi : 0), crossDay: cross != null ? f.time[cross] : null, now: f.mid[ix[0]], normal: normalFlow(st, f.time[ix[0]]), pctOfFlood: mid.q / thr, end: f.time[ix.at(-1)], horizon: ix.length };
}

const add = (a, n) => { let s = 0; for (let i = 1; i <= n; i++) s += a[i]; return s; };
/** Exposure of one or more districts at a chance level (1..4) or in a past year. */
export function exposure(ds, sel) {
  const o = { people: 0, crop: 0, built: 0, area: 0, roads: 0 };
  for (const d of ds) {
    if (sel.year) { const y = d.hist[HIST.indexOf(sel.year)]; o.people += y[0]; o.crop += y[1]; o.area += y[2]; o.built = null; o.roads = null; } else { for (const k of ['people', 'crop', 'built', 'area', 'roads']) o[k] += add(d[k], sel.scenario); }
  }
  return o;
}
/** The year since 1998 that reached the most people. */
export const worstYear = (ds) => yearly(ds).reduce((a, b) => (b.people > a.people ? b : a));
/** Exposure in every year since 1998. */
export function yearly(ds) { const s = (i, k) => ds.reduce((t, d) => t + d.hist[i][k], 0); return HIST.map((year, i) => ({ year, people: s(i, 0), crop: s(i, 1), area: s(i, 2) })); }
/** Odds of a severe season: flooded area at least as large as the worst quarter of years since 1998. w: weight of each year. */
export function severe(ds, w) {
  const a = yearly(ds).map((y) => y.area), cut = [...a].sort((x, y) => y - x)[Math.floor(a.length / 4) - 1];
  return { cut, p: a.reduce((s, v, i) => s + (v >= cut ? w[i] : 0), 0), years: HIST.filter((_, i) => a[i] >= cut) };
}

/** Relief quantities. Water and shelter space follow Sphere minimums; the rest are the user's planning figures. */
export function relief(people, a) {
  const s = people * a.share;
  return { shelter: s, water: s * 15 * a.days, meals: s * 3 * a.days, space: s * 3.5, boats: Math.ceil((people * a.evac) / (a.seats * a.trips)) };
}

/** Decode one tile pixel. */
export function decode(r, g, b) {
  if (r === 255) return null;
  const bits = b;
  const p = chance(g & 31);
  return { height: r / 10, p, cls: LEVEL_OF[g & 31], use: g >> 5, bits, years: YEARS.filter((_, i) => (bits >> i) & 1) };
}
export const USE = ['Open land', 'Cropland', 'Built-up land', 'Permanent water', 'Trees or grass', 'Wetland'];

const N11 = 2 ** 11 * 256;
export const toPx = (lat, lon) => [(lon + 180) / 360 * N11, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * N11];
/** Find a point in the districts by ray casting. */
export function districtAt(ds, lat, lon) {
  const hit = (r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > lat) !== (r[j][1] > lat) && lon < (r[j][0] - r[i][0]) * (lat - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
  return ds.findIndex((d) => d.ring.some(hit));
}
/** Verdict for one place: average chance over the land within about 150 m. near: decoded pixels. */
export function placeVerdict(here, near) {
  const inC = near.filter(Boolean), land = inC.filter((p) => p.use !== 3), p = land.length ? land.reduce((s, q) => s + q.p, 0) / land.length : 0;
  return { p, cls: level(p), years: YEARS.filter((y) => inC.some((q) => q.years.includes(y))), water: here?.use === 3, height: here?.height };
}
