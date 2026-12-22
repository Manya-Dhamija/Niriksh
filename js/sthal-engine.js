// Niriksh Sthal engine: turns what we know about a plot into money, rules and a verdict for one project. No DOM.
// Every future draws the same random numbers, so two plots, or two floor heights, are compared on the same futures.

export const PROJECTS = ['warehouse', 'factory', 'solar'];
export const INTENTS = { buy: 'Buy the land', build: 'Build on land I have', both: 'Buy and build' };
const SQFT = 10.7639, RUNS = 1000, WORK_DAYS = 300;

/** Small seeded generator, so a result is the same every time it is run. */
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const normal = (r) => { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };
/** Triangular draw from [lo, mode, hi] at uniform u. */
export const tri = ([a, c, b], u) => { if (b <= a) return c; const f = (c - a) / (b - a); return u < f ? a + Math.sqrt(u * (b - a) * (c - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - c)); };
const q = (s, f) => s[Math.min(s.length - 1, Math.floor(s.length * f))];
const spread = (v) => { const s = Float64Array.from(v).sort(); return { p10: q(s, 0.1), p50: q(s, 0.5), p90: q(s, 0.9), p99: q(s, 0.99), mean: s.reduce((a, b) => a + b, 0) / s.length }; };

/** Share of value lost at a water depth in metres, from a depth-damage curve. */
export function damage(D, curve, depth) {
  const x = D.damage.depth, y = D.damage[curve]; if (depth <= 0) return 0;
  for (let i = 1; i < x.length; i++) if (depth <= x[i]) return y[i - 1] + (y[i] - y[i - 1]) * (depth - x[i - 1]) / (x[i] - x[i - 1]);
  return y.at(-1);
}

/** Daily weather (NASA POWER layout) to the climate facts we use. bias: °C added to each day's maximum, from the check against IMD normals. */
export function climate(json, D, bias = 0) {
  const P = json.properties.parameter, T = P.T2M_MAX, R = P.PRECTOTCORR, G = P.ALLSKY_SFC_SW_DWN || {}, by = {}, tmax = [];
  let ghi = 0, gn = 0;
  for (const k of Object.keys(T)) {
    const y = +k.slice(0, 4), r = R[k], g = G[k]; if (T[k] <= -900 || r <= -900) continue; const t = T[k] + bias;
    const o = (by[y] ??= { y, n: 0, hot40: 0, hot45: 0, rain: 0, vheavy: 0, wettest: 0 });
    o.n++; o.hot40 += t >= 40; o.hot45 += t >= 45; o.rain += r; o.vheavy += r >= 115.6; o.wettest = Math.max(o.wettest, r); tmax.push(t);
    if (g > -900 && g != null) { ghi += g; gn++; }
  }
  const years = Object.values(by).filter((o) => o.n >= 360).sort((a, b) => a.y - b.y); if (years.length < 10) throw new Error('too few years');
  const m = (k) => years.reduce((s, o) => s + o[k], 0) / years.length, nY = years.length;
  const hotAt = (dT, th = 40) => tmax.reduce((s, t) => s + (t + dT >= th), 0) / nY;
  const [lo, mid, hi] = D.climate.dT, rp = D.climate.rainPerC;
  return {
    years, hot40: m('hot40'), hot45: m('hot45'), rain: m('rain'), vheavy: m('vheavy'), wettest: Math.max(...years.map((o) => o.wettest)), ghi: gn ? ghi / gn : null,
    // 2050: the same days, warmer by the IPCC range; very heavy rain grows about 7% for each degree.
    y2050: { hot40: [hotAt(lo), hotAt(mid), hotAt(hi)], hot45: hotAt(mid, 45), wettest: Math.max(...years.map((o) => o.wettest)) * (1 + rp * mid) },
    table: Array.from({ length: 41 }, (_, i) => hotAt(i * 0.05)), // days of 40 °C or more at +0 to +2 °C
  };
}
/** Hot days in a year, warming in a straight line from the 1995-2014 base (centred on 2005) to the 2041-2060 level (centred on 2050). */
export function hotDays(clim, year, dT2050) {
  const dT = Math.max(0, dT2050 * (year - 2005) / 45), i = Math.min(39.999, dT / 0.05), k = Math.floor(i);
  return clim.table[k] + (clim.table[k + 1] - clim.table[k]) * (i - k);
}

/** Yearly flood chance at the buildings: measured in Assam, estimated from satellite history elsewhere. */
export function floodChance(f) {
  if (!f) return null;
  if (f.assam != null) { const p = f.assam; return { lo: p * 0.7, mid: p, hi: Math.min(0.95, p * 1.3), src: 'assam' }; }
  // Landsat sees water only on clear days, so years with water seen are a floor. Low ground keeps an allowance that depends on
  // how much land within 1 km floods now and then: a big river's floodplain (over a tenth), some (over 1%), or none (flat dry plains are low everywhere).
  // In Assam's floodplain, low land that satellites never saw wet still floods about one year in five on the measured model.
  const seen = f.recur || 0, low = f.low || 0, w = f.wetNear, plain = w != null && w > 0.1;
  const a = (plain ? 0.05 : w == null || w > 0.01 ? 0.01 : 0.0025) * low;
  return { lo: seen, mid: Math.min(0.95, seen * 1.5 + a), hi: Math.min(0.95, seen * 2 + 4 * a), src: 'satellite', plain };
}

/** Distance in km from a point to the nearest of a set of lines given as [lon, lat] points. */
export function lineKm(lines, lat, lon) {
  const c = Math.cos(lat * Math.PI / 180), X = (p) => (p[0] - lon) * c * 111.32, Y = (p) => (p[1] - lat) * 111.32; let best = Infinity;
  for (const L of lines) for (let i = 1; i < L.length; i++) {
    const ax = X(L[i - 1]), ay = Y(L[i - 1]), bx = X(L[i]), by = Y(L[i]), dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    if (Math.abs(ax) > best + 60 && Math.abs(bx) > best + 60) continue;
    const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0, d = Math.hypot(ax + t * dx, ay + t * dy); if (d < best) best = d;
  }
  return best;
}

/** Inputs for a project on a plot of ha hectares, before the user changes anything. */
export function defaults(D, project, ha) {
  const P = D.projects[project], o = { project, intent: 'both', ha, years: P.years, rate: D.costs.rate, stamp: D.costs.stamp, landLakhAcre: 30, pFlood: null, wage: D.costs.wage };
  if (project === 'solar') return { ...o, mw: Math.max(1, Math.round(ha * 2.471 / P.acresPerMW)), crPerMW: 3.9, floor: 1, tariff: 2.55, cuf: 0.27, workers: 0, trucks: 0 };
  const sqft = ha * 1e4 * P.coverage * SQFT, buildCr = sqft * P.buildPerSqft / 1e7;
  return { ...o, coverage: P.coverage, buildPerSqft: P.buildPerSqft, contentsCr: +(buildCr * P.contentsPerBuild).toFixed(1), floor: project === 'warehouse' ? 1.2 : 0.45,
    dayLakh: +(project === 'warehouse' ? sqft * P.rentPerSqftMonth / 30 / 1e5 : (buildCr * (1 + P.contentsPerBuild)) * P.profitShare / WORK_DAYS * 100).toFixed(2),
    trucks: P.trucks, workers: P.workers };
}
/** Size of what gets built, in m² of floor and ₹ crore. */
export function size(D, x) {
  if (x.project === 'solar') { const cap = x.mw * x.crPerMW; return { floorM2: 0, padM2: x.ha * 1e4, buildCr: cap, atRiskCr: cap * 0.33, valueCr: cap, dayLakh: x.mw * 24 * x.cuf * 1000 * x.tariff / 1e5 }; }
  const floorM2 = x.ha * 1e4 * x.coverage, buildCr = floorM2 * SQFT * x.buildPerSqft / 1e7;
  return { floorM2, padM2: Math.min(x.ha * 1e4, floorM2 * 1.6), buildCr, atRiskCr: buildCr + x.contentsCr, valueCr: buildCr + x.contentsCr, dayLakh: x.dayLakh };
}

/** Draws shared by every plot and option: one row per future. */
export function draws(years, runs = RUNS, seed = 7) {
  const r = rng(seed), Y = years, out = [];
  for (let i = 0; i < runs; i++) {
    const u = new Float32Array(Y), n = new Float32Array(Y); for (let y = 0; y < Y; y++) { u[y] = r(); n[y] = normal(r); }
    out.push({ u, n, pf: r(), dT: r(), heat: r(), truck: r(), earth: r(), fill: r(), line: r(), down: r() });
  }
  return out;
}

/**
 * Money: present value, in ₹ crore, of what this plot costs the project beyond a flat, dry, well-connected plot.
 * s: facts about the plot (see the app). x: inputs. Returns cost items, each with a spread over the futures.
 */
export function assess(D, x, s, F, raise = 0) {
  const P = D.projects[x.project], C = D.costs, Z = size(D, x), Y = x.years, disc = Array.from({ length: Y }, (_, t) => (1 + x.rate) ** -(t + 1)), annuity = disc.reduce((a, b) => a + b, 0);
  const fc = x.pFlood != null ? { lo: x.pFlood, mid: x.pFlood, hi: x.pFlood, src: 'yours' } : floodChance(s.flood), curve = x.project === 'solar' ? 'industrial' : P.curve;
  const lnM = Math.log(C.depthMedian), sd = C.depthSd, floor = x.floor + raise, now = new Date().getFullYear();
  const items = { flood: [], heat: [], truck: [], earth: [], line: [], raise: [] }, hit = [];
  for (const f of F) {
    // Flood: damage above the floor, and days shut while water stands in the buildings.
    let fl = 0, any = 0;
    if (fc) {
      const p = f.pf < 0.5 ? fc.lo + (fc.mid - fc.lo) * f.pf * 2 : fc.mid + (fc.hi - fc.mid) * (f.pf - 0.5) * 2;
      for (let t = 0; t < Y; t++) if (f.u[t] < p) {
        const d = Math.exp(lnM + sd * f.n[t]) - floor; if (d <= 0) continue; any = 1;
        const days = C.downDays[0] + C.downDays[1] * d * (0.5 + f.down);
        fl += (damage(D, curve, d) * Z.atRiskCr + days * Z.dayLakh / 100) * disc[t];
      }
    }
    items.flood.push(fl); hit.push(any);
    // Heat: shift hours lost on days of 40 °C or more, rising with the climate.
    let ht = 0;
    if (s.clim && x.workers) { const dT = tri(D.climate.dT, f.dT), lost = tri(C.heatHoursLost, f.heat); for (let t = 0; t < Y; t++) ht += hotDays(s.clim, now + t, dT) * WORK_DAYS / 365 * lost * x.workers * x.wage / 1e7 * disc[t]; }
    items.heat.push(ht);
    // Trucks: every truck drives to the highway and back.
    items.truck.push(s.hwKm != null && x.trucks ? x.trucks * 2 * s.hwKm * C.detour * WORK_DAYS * tri(C.truckPerKm, f.truck) / 1e7 * annuity : 0);
    // Earthwork to level the building pads, paid once.
    const slope = s.slope ? Math.max(0, s.slope.mean - 0.5) / 100 : 0; // pads keep about 0.5% fall for drainage
    items.earth.push(x.project === 'solar' ? x.mw * 1.4 * 0.02 * Math.max(0, s.slope ? s.slope.mean - 2 : 0) : Z.padM2 * slope * Math.sqrt(Z.padM2) / 8 * 2 * tri(C.earthPerM3, f.earth) / 1e7);
    // Grid line: a solar plant's line to the substation, or a factory's high-voltage connection.
    items.line.push(s.subKm == null ? 0 : x.project === 'solar' ? s.subKm * 1.25 * 0.6 * (0.8 + 0.4 * f.line) : x.project === 'factory' ? s.subKm * 1.2 * tri(C.lineCrPerKm, f.line) : 0);
    items.raise.push(raise && Z.floorM2 ? Z.floorM2 * 1.15 * raise * tri(C.fillPerM3, f.fill) / 1e7 : 0);
  }
  const NAME = { flood: 'Flood damage and days shut', heat: 'Work lost to heat', truck: 'Trucks to the highway', earth: 'Levelling the ground', line: x.project === 'solar' ? 'Line to the substation' : 'Power connection', raise: 'Raising the floor' };
  const out = Object.entries(items).map(([k, v]) => ({ key: k, name: NAME[k], ...spread(v) })).filter((i) => i.mean > 0 || i.key === 'flood');
  const total = spread(F.map((_, i) => Object.values(items).reduce((a, v) => a + v[i], 0)));
  return { items: out, total, pct: total.mean / Z.valueCr, size: Z, fc, pHit: hit.reduce((a, b) => a + b, 0) / F.length, years: Y };
}

/** Floor heights to try against the flood: cost of fill now versus flood cost later. */
export function raiseOptions(D, x, s, F) {
  if (x.project === 'solar') return [];
  return [0, 0.5, 1, 1.5].map((r) => { const a = assess(D, x, s, F, r); return { raise: r, flood: a.items.find((i) => i.key === 'flood').mean, fill: a.items.find((i) => i.key === 'raise')?.mean || 0, pHit: a.pHit, total: a.total.mean }; });
}

/** Rules and records that can stop the project, as rows: {key, name, level good|warn|bad|na, finding, next, tag, src[]}. */
export function rules(D, x, s) {
  const rows = [], add = (key, name, level, tag, finding, next, src = []) => rows.push({ key, name, level, tag, finding, next, src });
  const P = (v) => (v > 0 && v < 0.01 ? 'under 1%' : Math.round(v * 100) + '%'), solar = x.project === 'solar', fc = x.pFlood != null ? { mid: x.pFlood, src: 'yours' } : floodChance(s.flood);
  // Protected areas
  if (s.protect) { const n = s.protect; add('protect', 'Protected area', n.d < 1 ? 'bad' : n.d < 10 ? 'warn' : 'good', 'measured', n.d < 1 ? `Inside or beside the outer limits of ${n.name}.` : `Nearest is ${n.name}, at least ${n.d.toFixed(0)} km away.`, n.d < 1 ? 'Building inside a sanctuary or national park needs wildlife board clearance and is usually refused. Look elsewhere.' : n.d < 10 ? 'Eco-sensitive zones can reach 10 km. Ask the forest department for the notified limit before you pay for land.' : 'No action.', ['osm']); }
  else add('protect', 'Protected area', 'na', 'measured', 'The protected-area data did not load.', 'Check with the state forest department.', []);
  // Land use
  if (s.land) {
    const l = s.land, bld = l.Buildings || 0, tree = l.Trees || 0, wet = (l.Water || 0) + (l.Wetland || 0) + (l.Mangrove || 0), crop = l.Cropland || 0;
    const lv = bld > 0.1 || tree > 0.25 || wet > 0.15 ? 'bad' : bld > 0.03 || tree > 0.08 || wet > 0.03 || crop > 0.2 ? 'warn' : 'good';
    add('land', 'Land use', lv, 'measured', `From 2021 satellite land cover: ${Object.entries(l).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k.toLowerCase()} ${P(v)}`).join(', ')}.`,
      bld > 0.03 ? 'People live or work on part of this plot. Buying it means negotiating with each of them; move the plot to open land if you can.' : tree > 0.08 ? 'Tree cover may be recorded as forest, which needs central forest clearance. Check the revenue and forest records.' : wet > 0.03 ? 'Water bodies and wetlands cannot usually be filled. Keep the buildings off them.' : crop > 0.2 ? 'Farmland must be converted to non-farm use before you build. Ask the revenue office how long conversion takes in this district.' : 'Check grazing use and common land in the revenue records.', ['wc']);
  } else add('land', 'Land use', 'na', 'measured', 'The land cover data did not load.', 'Run the checks again.', []);
  // Flood
  if (fc) add('flood', 'Flooding', fc.mid >= 0.1 ? 'bad' : fc.mid >= 0.02 ? 'warn' : 'good', fc.src === 'assam' ? 'measured' : fc.src === 'yours' ? 'assumed' : 'derived',
    fc.src === 'assam' ? `Our Assam model, built from radar flood maps of 2017 to 2024, gives this plot about a ${P(fc.mid)} chance of flooding in a monsoon.` : fc.src === 'yours' ? `You set a ${P(fc.mid)} chance of flooding each year.` :
      `${s.flood.recur > 0.0005 ? `Satellites saw water on this plot in ${P(s.flood.recur)} of years on average, from 1984 to 2021.` : 'Satellites never saw standing water on this plot from 1984 to 2021.'} ${P(s.flood.low || 0)} of it lies within 2 m of the nearest drain. ${fc.plain ? 'Seasonal water covers more than a tenth of the land within 1 km, so we treat this as a river floodplain. ' : ''}Our estimate of the yearly chance of a flood is ${P(fc.mid)}. Satellites miss floods under monsoon cloud, so treat this as a floor.`,
    fc.mid >= 0.02 ? 'Commission a drainage study. Compare raising the floor with the flood cost below.' : 'Heavy rain can still waterlog yards. Check local drainage on a site visit.', fc.src === 'assam' ? ['assam'] : ['gsw', 'hand']);
  else add('flood', 'Flooding', 'na', 'derived', 'The water history did not load.', 'Run the checks again.', []);
  // Coast: rules within 500 m of the tide line, wind design further in.
  if (s.coastKm != null && s.coastKm < 80) {
    const east = D.cyclone.east.includes(s.state), lv = s.coastKm < 0.5 ? 'bad' : s.coastKm < 2 || (east && s.coastKm < 40) ? 'warn' : 'good';
    add('coast', 'Coast and cyclones', lv, 'rule', `${s.coastKm < 1 ? 'Under 1' : Math.round(s.coastKm)} km from the coast${east ? ', on the Bay of Bengal side where most cyclones land' : ''}.`, s.coastKm < 2 ? 'Coastal Regulation Zone rules limit building within 500 m of the high tide line, and further along creeks. Get the CRZ map for this plot.' : lv === 'warn' || s.coastKm < 20 ? 'Design roofs and cladding for cyclone wind loads. Insurers will ask.' : 'No coastal rules at this distance. Standard wind design applies.', ['crz', 'ne']);
  }
  // Groundwater, for a factory
  const gw = D.groundwater[s.state];
  if (x.project === 'factory') {
    if (gw == null) add('water', 'Groundwater', 'na', 'measured', 'No groundwater record for this place.', 'Ask the Central Ground Water Authority for the block’s category.', ['cgwb']);
    else add('water', 'Groundwater', gw > 100 ? 'bad' : gw > 70 ? 'warn' : 'good', 'measured', `${s.state} pumps ${Math.round(gw)}% of the groundwater that refills each year (2025). ${gw > 100 ? 'More than refills.' : ''}`,
      gw > 70 ? 'In blocks marked over-exploited, new large industries get no permission to pump. Find the block’s category, and price surface or treated water instead.' : 'You still need a groundwater permission (NOC). Check the block’s category; it can be worse than the state’s.', ['cgwb', 'cgwa']);
  }
  // Earthquakes
  const sz = D.seismic.districts[s.district] ? [D.seismic.districts[s.district], D.seismic.districts[s.district]] : D.seismic.states[s.state];
  if (sz) { const R = ['', 'I', 'II', 'III', 'IV', 'V'], z = sz[0] === sz[1] ? `Zone ${R[sz[0]]}` : `Zone ${R[sz[0]]} to ${R[sz[1]]} across the state`; add('quake', 'Earthquakes', sz[1] >= 5 ? 'warn' : sz[1] >= 4 && sz[0] >= 4 ? 'warn' : 'good', 'rule', `${z}${s.district && D.seismic.districts[s.district] ? ` (${s.district})` : ''}, on the national seismic code.`, sz[1] >= 4 ? 'Design the structure to IS 1893 for the higher zone until the official map shows the district’s zone.' : 'Standard design rules apply.', ['is1893', 'zones']); }
  // Slope
  if (s.slope) { const t = s.slope; add('slope', 'Slope', t.mean < 3 ? 'good' : t.mean < 7 ? 'warn' : 'bad', 'measured', `Average ${t.mean.toFixed(1)}%, ${P(t.steep)} of the plot steeper than 8%.`, t.mean < 3 ? 'Confirm with a survey.' : 'Get a survey and an earthwork quote. The cost below is a first estimate.', []); }
  // Access, for buildings that trucks serve
  if (!solar && s.hwKm != null) add('road', 'Highway', s.hwKm < 3 ? 'good' : s.hwKm < 12 ? 'warn' : 'bad', s.hwSrc === 'osm' ? 'measured' : 'derived', `${s.hwKm < 1 ? 'Under 1' : s.hwKm.toFixed(1)} km in a straight line to the nearest national, state or major road${s.hwSrc === 'osm' ? '' : ', from a small-scale map'}.${s.city ? ` ${s.city.name}, a city of about ${Math.round(s.city.pop / 1e5) / 10} million, is ${Math.round(s.city.km)} km away.` : ''}`,
    s.hwKm < 3 ? 'Check that the approach road can take heavy trucks all year.' : 'Ask the district whether the approach road will be widened, and who pays.', s.hwSrc === 'osm' ? ['omt'] : ['ne']);
  // Grid
  if (x.project !== 'warehouse' && s.subKm != null) add('grid', 'Grid', s.subKm < 15 ? 'good' : s.subKm < 40 ? 'warn' : 'bad', 'measured', `Nearest substation of 110 kV or more is ${s.subKm.toFixed(1)} km away${s.subName ? `: ${s.subName}` : ''}.`, 'Ask the state transmission utility for spare capacity. Distance shows neither capacity nor date.', ['osm']);
  // Great Indian Bustard: power lines and solar plants in its priority areas.
  if (s.gib) add('gib', 'Great Indian Bustard', solar ? 'bad' : 'warn', 'rule', `${s.gibNote || 'The Great Indian Bustard priority areas restrict solar plants and overhead lines.'} This plot is in ${s.district}.`, 'Ask the state forest department, in writing, whether the plot and its line route are inside the priority area.', []);
  return rows;
}
export const BLOCKERS = new Set(['protect', 'land', 'flood', 'coast', 'gib', 'water']);

/** One line the person can act on. */
export function verdict(D, x, res, rows) {
  const name = D.projects[x.project].name.toLowerCase(), stop = rows.filter((r) => r.level === 'bad' && BLOCKERS.has(r.key)), pct = res.pct;
  if (stop.length) return { level: 'bad', head: `Possible blocker${stop.length > 1 ? 's' : ''} for a ${name}: ${stop.map((r) => (r.key === 'gib' ? r.name : r.name.toLowerCase())).join(', ')}`, stop };
  if (pct < 0.05) return { level: 'good', head: `A strong plot for a ${name}`, stop };
  if (pct < 0.15) return { level: 'warn', head: `A workable plot for a ${name}, with fixes`, stop };
  return { level: 'bad', head: `An expensive plot for a ${name}`, stop };
}

/** Points to test around a plot: rings at about 5 and 12 km, avoiding the plot itself. */
export function candidates(lat, lon, rings = [[5, 6], [12, 8]]) {
  const out = [], c = Math.cos(lat * Math.PI / 180);
  for (const [km, n] of rings) for (let i = 0; i < n; i++) { const a = (i / n + (km > 6 ? 0.5 / n : 0)) * 2 * Math.PI; out.push({ lat: lat + km * Math.cos(a) / 111.32, lon: lon + km * Math.sin(a) / (111.32 * c), km, dir: ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(a / (Math.PI / 4)) % 8] }); }
  return out;
}
