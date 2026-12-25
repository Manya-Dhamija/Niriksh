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
/** Wet-bulb temperature from air temperature and dew point, °C (Stull 2011, J. Appl. Meteor. Climatol.). */
export function wetBulb(t, td) {
  const rh = Math.max(5, Math.min(99, 100 * Math.exp(17.625 * td / (243.04 + td) - 17.625 * t / (243.04 + t))));
  return t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(t + rh) - Math.atan(rh - 1.676331) + 0.00391838 * rh ** 1.5 * Math.atan(0.023101 * rh) - 4.686035;
}
/** WBGT in the shade or indoors without cooling, light air: 0.7 wet bulb + 0.3 air (the form used by the ILO 2019 and the Lancet Countdown). */
export const wbgt = (t, td) => 0.7 * wetBulb(t, td) + 0.3 * t;
const rhOf = (t, td) => 100 * Math.exp(17.625 * td / (243.04 + td) - 17.625 * t / (243.04 + t));
const dewFrom = (t, rh) => { const g = Math.log(Math.max(1, Math.min(100, rh)) / 100) + 17.625 * t / (243.04 + t); return 243.04 * g / (17.625 - g); };
/** Hothaps work capacity (Kjellstrom et al. 2018, as corrected in Orlov et al. 2020): capacity = 0.1 + 0.9 / (1 + (WBGT / a)^b). */
export const HOTHAPS = { light: [34.64, 22.72], moderate: [32.93, 17.81], heavy: [30.94, 16.64] };
export const workLoss = (w, k) => { const [a, b] = HOTHAPS[k]; return 0.9 - 0.9 / (1 + (w / a) ** b); };
/** Share of a 12-hour working day lost, by the ILO "4+4+4" method: 4 hours near the day's maximum WBGT, 4 near its mean, 4 halfway. */
export const dayLoss = (wMax, wMean, k) => (workLoss(wMax, k) + workLoss((wMax + wMean) / 2, k) + workLoss(wMean, k)) / 3;
const STEPS = 61, STEP = 0.05; // tables run from +0 to +3 °C

/** Daily weather (NASA POWER layout) to the climate facts we use. bias: °C added to each day's maximum and mean, from the check against IMD normals. */
export function climate(json, D, bias = 0, local = null) {
  const P = json.properties.parameter, T = P.T2M_MAX, R = P.PRECTOTCORR, G = P.ALLSKY_SFC_SW_DWN || {}, TM = P.T2M, TD = P.T2MDEW, by = {}, tmax = [], humid = [];
  let ghi = 0, gn = 0;
  for (const k of Object.keys(T)) {
    const y = +k.slice(0, 4), r = R[k], g = G[k]; if (T[k] <= -900 || r <= -900) continue; const t = T[k] + bias;
    const o = (by[y] ??= { y, n: 0, hot40: 0, hot45: 0, rain: 0, vheavy: 0, wettest: 0, wb30: 0 });
    o.n++; o.hot40 += t >= 40; o.hot45 += t >= 45; o.rain += r; o.vheavy += r >= 115.6; o.wettest = Math.max(o.wettest, r); tmax.push(t);
    if (TM && TD && TM[k] > -900 && TD[k] > -900 && TM[k] != null && TD[k] != null) { const tm = TM[k] + bias, td = Math.min(TD[k], tm); humid.push([t, tm, td]); o.wb30 += wbgt(t, td) >= 30; }
    if (g > -900 && g != null) { ghi += g; gn++; }
  }
  const years = Object.values(by).filter((o) => o.n >= 360).sort((a, b) => a.y - b.y); if (years.length < 10) throw new Error('too few years');
  const m = (k) => years.reduce((s, o) => s + o[k], 0) / years.length, nY = years.length;
  const hotAt = (dT, th = 40) => tmax.reduce((s, t) => s + (t + dT >= th), 0) / nY;
  // 2050 change at this place from the CMIP6 ensemble where we have it; otherwise the IPCC range for South Asia.
  const [lo, mid, hi] = local?.dT || D.climate.dT, rp = D.climate.rainPerC, wetUp = local?.rx != null ? local.rx / 100 : rp * mid, rhUp = local?.rh || 0;
  // Work lost to heat: the same days warmed by dT, dew point raised with them so relative humidity stays about the same.
  let loss = null, wb30At = null;
  if (humid.length > 300 * nY) {
    // dew point moves so relative humidity changes as the models say, scaled to this much warming
    const shift = (t, td, dT) => dewFrom(t + dT, rhOf(t, td) + rhUp * dT / mid);
    const at = (dT, k) => { let s = 0; for (const [t, tm, td] of humid) s += dayLoss(wbgt(t + dT, shift(t, td, dT)), wbgt(tm + dT, shift(tm, td, dT)), k); return s / humid.length; };
    loss = Object.fromEntries(Object.keys(HOTHAPS).map((k) => [k, Array.from({ length: STEPS }, (_, i) => at(i * STEP, k))]));
    wb30At = (dT) => humid.reduce((s, [t, , td]) => s + (wbgt(t + dT, shift(t, td, dT)) >= 30), 0) / nY;
  }
  return {
    years, hot40: m('hot40'), hot45: m('hot45'), rain: m('rain'), vheavy: m('vheavy'), wettest: Math.max(...years.map((o) => o.wettest)), ghi: gn ? ghi / gn : null,
    wb30: loss ? m('wb30') : null, loss,
    // 2050: the same days, warmer by the IPCC range; very heavy rain grows about 7% for each degree.
    dT: [lo, mid, hi], local: !!local?.dT,
    y2050: { hot40: [hotAt(lo), hotAt(mid), hotAt(hi)], hot45: hotAt(mid, 45), wettest: Math.max(...years.map((o) => o.wettest)) * (1 + wetUp), wetUp, wb30: wb30At ? wb30At(mid) : null },
    table: Array.from({ length: STEPS }, (_, i) => hotAt(i * STEP)), // days of 40 °C or more at +0 to +3 °C
  };
}
const warmBy = (year, dT2050) => Math.max(0, dT2050 * (year - 2005) / 45);
const look = (tab, dT) => { const i = Math.min(STEPS - 1.001, dT / STEP), k = Math.floor(i); return tab[k] + (tab[k + 1] - tab[k]) * (i - k); };
/** Hot days in a year, warming in a straight line from the 1995-2014 base (centred on 2005) to the 2041-2060 level (centred on 2050). */
export const hotDays = (clim, year, dT2050) => look(clim.table, warmBy(year, dT2050));
/** Share of working hours lost to heat in a year, for a work intensity, on the same warming path. */
export const heatLoss = (clim, k, year, dT2050) => look(clim.loss[k], warmBy(year, dT2050));
/** Share of working hours lost to heat now (1995-2024 weather) and around 2050 on the middle path. */
export const lossNow = (clim, k) => clim.loss[k][0], loss2050 = (clim, k) => look(clim.loss[k], clim.dT[1]);

/** Yearly flood chance at the buildings: measured in Assam; elsewhere river floods from the JRC maps (see riverAt) and local
 *  flooding (waterlogging, small streams the maps leave out) from satellite history and low ground. */
export function floodChance(f, river = null, D = null, mix = null) {
  if (!f && !mix) return null;
  if (f?.assam != null) { const p = f.assam; return { lo: p * 0.7, mid: p, hi: Math.min(0.95, p * 1.3), src: 'assam' }; }
  // Landsat sees water only on clear days, so years with water seen are a floor. Low ground keeps an allowance that depends on
  // how much land within 1 km floods now and then: a big river's floodplain (over a tenth), some (over 1%), or none (flat dry plains are low everywhere).
  const seen = f?.recur || 0, low = f?.low || 0, w = f?.wetNear, plain = w != null && w > 0.1;
  const a = (plain ? 0.05 : w == null || w > 0.01 ? 0.01 : 0.0025) * low;
  const local = { lo: seen, mid: Math.min(0.95, seen * 1.5 + a), hi: Math.min(0.95, seen * 2 + 4 * a) };
  if (!mix || !D?.flood?.mid) return { ...local, src: 'satellite', plain, river: null };
  // Radar-calibrated: each 30 m cell's chance from its river class and height above drain. The plot's chance is that water covers
  // a tenth of it or more: the cell chance that a tenth of the plot reaches.
  const tab = (k) => mix.map(([i, j]) => D.flood[k][i][j]), share = mix.map((m) => m[2]);
  const tenth = (ps) => { const o = ps.map((p, i) => [p, share[i]]).sort((a, b) => b[0] - a[0]); let c = 0; for (const [p, w] of o) { c += w; if (c >= 0.1 - 1e-9) return p; } return 0; };
  const P3 = { lo: tab('lo'), mid: tab('mid'), hi: tab('hi') };
  return { lo: tenth(P3.lo), mid: tenth(P3.mid), hi: tenth(P3.hi), src: 'radar', plain: false, cells: P3, share, river: river && river.wet.some((v) => v > 0) ? river : null };
}
/** Share of the plot's 30 m cells in each river class x height band: [[class, band, share], ...]. Null without both maps. */
export function floodMix(s, D) {
  if (!s.hand?.v?.length || !s.river?.cls) return null;
  const R = s.river, H = D.flood.hand, K = D.flood.cls, n = {}; let all = 0;
  s.hand.v.forEach((h, i) => {
    const [a, b] = s.hand.pos[i], c = R.cls.get(`${Math.floor((R.n - a) * 1200)},${Math.floor((b - R.e) * 1200)}`); if (c == null || !(h >= 0)) return;
    const ci = K.findIndex((r) => c <= r), key = `${ci < 0 ? K.length : ci},${H.filter((e) => h >= e).length}`; n[key] = (n[key] || 0) + 1; all++;
  });
  return all ? Object.entries(n).map(([k, v]) => [...k.split(',').map(Number), v / all]) : null;
}
/** River water on the plot in a year whose flood is a 1-in-T-year event: JRC depth and wet share, log-interpolated between return
 *  periods. The maps start at 10 years; below that, water starts at T0 (from the radar calibration) and deepens to the 10-year depth. */
export function riverAt(rv, T, T0) {
  const rp = rv.rp, n = rp.length, k = rv.wet.findIndex((v) => v > 0); if (k < 0) return null;
  const tStart = k === 0 ? T0 : rp[k - 1];
  if (T < tStart) return null;
  if (T < rp[k]) return { wet: rv.wet[k], depth: rv.depth[k] * Math.log(T / tStart) / Math.log(rp[k] / tStart) };
  if (T >= rp[n - 1]) return { wet: rv.wet[n - 1], depth: rv.depth[n - 1] };
  const i = rp.findIndex((r) => r > T) - 1, g = Math.log(T / rp[i]) / Math.log(rp[i + 1] / rp[i]);
  return { wet: rv.wet[i] + (rv.wet[i + 1] - rv.wet[i]) * g, depth: rv.depth[i] + (rv.depth[i + 1] - rv.depth[i]) * g };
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
  const fc = x.pFlood != null ? { lo: x.pFlood, mid: x.pFlood, hi: x.pFlood, src: 'yours' } : floodChance(s.flood, s.river, D, floodMix(s, D)), curve = x.project === 'solar' ? 'industrial' : P.curve;
  const lnM = Math.log(C.depthMedian), sd = C.depthSd, floor = x.floor + raise, now = new Date().getFullYear();
  const items = { flood: [], heat: [], truck: [], earth: [], line: [], raise: [] }, hit = [];
  for (const f of F) {
    // Flood: damage above the floor, and days shut while water stands in the buildings.
    let fl = 0, any = 0;
    if (fc) {
      const pick = (o) => (f.pf < 0.5 ? o.lo + (o.mid - o.lo) * f.pf * 2 : o.mid + (o.hi - o.mid) * (f.pf - 0.5) * 2);
      const cost = (d, share) => { if (d <= 0 || share <= 0) return 0; const days = share >= 0.25 ? C.downDays[0] + C.downDays[1] * d * (0.5 + f.down) : 0; return damage(D, curve, d) * share * Z.atRiskCr + days * Z.dayLakh / 100; };
      if (fc.src === 'radar') {
        // one draw a year sets how big the year's flood is: cells more prone than the draw are under water (the same storm floods the lowest first)
        const ps = fc.cells.mid.map((m, i) => pick({ lo: fc.cells.lo[i], mid: m, hi: fc.cells.hi[i] })), top = Math.max(...ps);
        for (let t = 0; t < Y; t++) {
          if (f.u[t] >= top) continue; let w = 0; ps.forEach((p, i) => { if (p > f.u[t]) w += fc.share[i]; });
          // depth rises with how rare the year is for this plot: a few cm when water only just arrives, about 0.6 m at ten times rarer
          const [d0, dk, dsd] = C.localDepth; let d = (d0 + dk * Math.log(top / Math.max(f.u[t], 1e-6))) * Math.exp(dsd * f.n[t]);
          if (fc.river) { const r = riverAt(fc.river, 1 / Math.max(f.u[t], 1e-6), 1 / top); if (r) d = Math.max(d, r.depth * Math.exp(C.riverDepthSd * f.n[t])); }
          const c = cost(d - floor, w); if (c > 0) { any = 1; fl += c * disc[t]; }
        }
      } else {
        const p = pick(fc);
        for (let t = 0; t < Y; t++) if (f.u[t] < p) { const c = cost(Math.exp(lnM + sd * f.n[t]) - floor, 1); if (c > 0) { any = 1; fl += c * disc[t]; } }
      }
    }
    items.flood.push(fl); hit.push(any);
    // Heat: shift hours lost on days of 40 °C or more, rising with the climate.
    let ht = 0;
    if (s.clim && x.workers) {
      const dT = tri(s.clim.dT || D.climate.dT, f.dT);
      if (s.clim.loss) { const k = P.intensity, mult = tri(C.heatCurve, f.heat); for (let t = 0; t < Y; t++) ht += heatLoss(s.clim, k, now + t, dT) * mult * WORK_DAYS * x.workers * x.wage / 1e7 * disc[t]; }
      else { const lost = tri(C.heatHoursLost, f.heat); for (let t = 0; t < Y; t++) ht += hotDays(s.clim, now + t, dT) * WORK_DAYS / 365 * lost * x.workers * x.wage / 1e7 * disc[t]; }
    }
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
  const P = (v) => (v > 0 && v < 0.01 ? 'under 1%' : Math.round(v * 100) + '%'), solar = x.project === 'solar', fc = x.pFlood != null ? { mid: x.pFlood, src: 'yours' } : floodChance(s.flood, s.river, D, floodMix(s, D));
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
  const rv = s.river, m = (d) => d.toFixed(1) + ' m', first = rv ? rv.wet.findIndex((v) => v > 0) : -1, i100 = rv ? rv.rp.indexOf(100) : -1;
  const riverText = !rv ? '' : first >= 0
    ? `On the EC JRC river flood maps, a ${rv.rp[first]}-year river flood puts water on ${P(rv.wet[first])} of this plot, ${m(rv.depth[first])} deep on average${rv.wet[i100] ? `; a 100-year flood, ${P(rv.wet[i100])} at ${m(rv.depth[i100])}` : ''}. These maps leave out embankments. `
    : 'The EC JRC river flood maps show no river water on this plot, even in a 500-year flood. ';
  const localText = s.flood ? `${s.flood.recur > 0.0005 ? `Satellites saw water on this plot in ${P(s.flood.recur)} of years from 1984 to 2021.` : 'Satellites never saw standing water on this plot from 1984 to 2021.'} ${P(s.flood.low || 0)} of it lies within 2 m of the nearest drain. ` : '';
  const R = (v) => (v < 0.001 ? 'under 0.1%' : v < 0.01 ? (v * 100).toFixed(1) + '%' : P(v));
  if (fc) add('flood', 'Flooding', fc.mid >= 0.1 ? 'bad' : fc.mid >= 0.02 ? 'warn' : 'good', fc.src === 'assam' ? 'measured' : fc.src === 'yours' ? 'assumed' : 'derived',
    fc.src === 'assam' ? `Our Assam model, built from radar flood maps of 2017 to 2024, gives this plot about a ${P(fc.mid)} chance of flooding in a monsoon.` : fc.src === 'yours' ? `You set a ${P(fc.mid)} chance of flooding each year.` :
      fc.src === 'radar' ? `${riverText}${localText}From the river maps and the height of each 30 m of ground, checked against radar flood records of 2017 to 2024, water covers a tenth of this plot or more in about ${R(fc.mid)} of years (${R(fc.lo)} to ${R(fc.hi)}).`
        : `${localText}${fc.plain ? 'Seasonal water covers more than a tenth of the land within 1 km, so we treat this as a river floodplain. ' : ''}Our estimate of the yearly chance of a flood is ${P(fc.mid)}. The river flood maps did not load, and satellites miss floods under monsoon cloud, so treat this as a floor.`,
    fc.mid >= 0.02 ? 'Commission a drainage study. Compare raising the floor with the flood cost below.' : 'Heavy rain can still waterlog yards. Check local drainage on a site visit.', fc.src === 'assam' ? ['assam'] : fc.src === 'radar' ? ['jrcflood', 'radar', 'hand'] : ['gsw', 'hand']);
  else add('flood', 'Flooding', 'na', 'derived', 'The water history did not load.', 'Run the checks again.', []);
  // Coast: rules within 500 m of the tide line, wind design further in.
  if (s.coastKm != null && s.coastKm < 80) {
    const east = D.cyclone.east.includes(s.state), lv = s.coastKm < 0.5 ? 'bad' : s.coastKm < 2 || (east && s.coastKm < 40) ? 'warn' : 'good';
    add('coast', 'Coast and cyclones', lv, 'rule', `${s.coastKm < 1 ? 'Under 1' : Math.round(s.coastKm)} km from the coast${east ? ', on the Bay of Bengal side where most cyclones land' : ''}.`, s.coastKm < 2 ? 'Coastal Regulation Zone rules limit building within 500 m of the high tide line, and further along creeks. Get the CRZ map for this plot.' : lv === 'warn' || s.coastKm < 20 ? 'Design roofs and cladding for cyclone wind loads. Insurers will ask.' : 'No coastal rules at this distance. Standard wind design applies.', ['crz', 'ne']);
  }
  // Groundwater, for a factory: the district's figure where CGWB gives one, with its stressed blocks by name; else the state's.
  const gw = D.groundwater[s.state], dg = s.gw;
  if (x.project === 'factory') {
    const list = (a, n = 6) => a.slice(0, n).join(', ') + (a.length > n ? ` and ${a.length - n} more` : '');
    if (dg && dg.soe != null) {
      const bad = dg.soe > 100 || dg.oe.length > 0 && dg.soe > 90, warn = !bad && (dg.soe > 70 || dg.oe.length + dg.crit.length > 0);
      add('water', 'Groundwater', bad ? 'bad' : warn ? 'warn' : 'good', 'measured',
        `${s.district} district pumps ${Math.round(dg.soe)}% of the groundwater that refills each year${gw != null ? `; ${s.state} as a whole, ${Math.round(gw)}%` : ''} (2025). ` +
        (dg.oe.length ? `Over-exploited blocks here: ${list(dg.oe)}. ` : '') + (dg.crit.length ? `Critical: ${list(dg.crit, 4)}. ` : '') + (!dg.oe.length && !dg.crit.length ? 'No block in this district is over-exploited or critical. ' : ''),
        dg.oe.length || dg.crit.length ? 'Find which block the plot is in. In over-exploited blocks new industries usually get no permission to pump; price surface or treated water instead.' : 'You still need a groundwater permission (NOC) from the Central Ground Water Authority.', ['cgwb', 'cgwa']);
    } else if (gw == null) add('water', 'Groundwater', 'na', 'measured', 'No groundwater record for this place.', 'Ask the Central Ground Water Authority for the block’s category.', ['cgwb']);
    else add('water', 'Groundwater', gw > 100 ? 'bad' : gw > 70 ? 'warn' : 'good', 'measured', `${s.state} pumps ${Math.round(gw)}% of the groundwater that refills each year (2025). ${gw > 100 ? 'More than refills.' : ''} CGWB gives no figure for this district on our map.`,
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
