import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import * as S from '../js/solar-engine.js'; import * as F from '../js/flood-engine.js';
const J = (p) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url)));
const d = J('data/sample-weather.json'), run = (o = {}) => { const p = { ...S.DEFAULTS, ...o }; return [p, S.simulate(d.wx, d.lat, d.lon, p)]; };
const ds = J('data/assam/districts.json').districts, st = J('data/assam/stations.json');
test('sun is near overhead at solar noon on the June solstice', () => { const s = S.sunPosition(Date.UTC(2024, 5, 21, 12), 23.44, 0); assert.ok(s.cosZ > 0.999); });
test('IRR of a known cash flow', () => { assert.ok(Math.abs(S.irr([-100, 60, 60]) - 0.13066) < 1e-4); });
test('energy stays inside physical limits', () => { const [p, s] = run(); assert.ok(s.cuf > 0.2 && s.cuf < 0.4); assert.ok(Math.max(...s.profile) <= p.acMW); assert.ok(Math.abs(s.monthly.reduce((a, b) => a + b) - s.energy) < 1); });
test('tracker beats fixed tilt; curtailment, dust and delay raise the tariff', () => { const t = (o) => S.requiredTariff(...run(o)); assert.ok(run()[1].energy > run({ mount: 'fixed' })[1].energy); const b = t(); assert.ok(t({ curtail: 0.2 }) > b); assert.ok(t({ soilRate: 1 }) > b); assert.ok(t({ delayMonths: 18 }) > b); });
test('curtailed share equals the input when there is no battery', () => { const [p, s] = run({ curtail: 0.1 }); assert.ok(Math.abs(s.curtailed / s.potential - 0.1) < 1e-6); });
test('battery never creates energy', () => { const a = run({ curtail: 0.2 })[1], b = run({ curtail: 0.2, bessMW: 50 })[1]; assert.ok(b.energy > a.energy); assert.ok(b.energy <= b.potential * 1.06); assert.ok(b.fromBess <= 50 * 2 * 366); });
test('required tariff earns exactly the hurdle return', () => { const [p, s] = run(), t = S.requiredTariff(p, s); assert.ok(Math.abs(S.irr(S.cashflow(p, s, t).equity) - p.hurdle) < 1e-4); });
test('risk is repeatable and ordered', () => { const [p, s] = run(), a = S.risk(p, s, 0.02, 300), b = S.risk(p, s, 0.02, 300); assert.deepEqual(a.bid, b.bid); assert.ok(a.bid.p90 > a.bid.p50 && a.energy.p90 < a.energy.p50); });
test('return period matches the fitted levels', () => { for (const s of st) for (const T of [2, 10, 100]) assert.ok(Math.abs(F.returnPeriod(s, s.rp[T]) / T - 1) < 0.05, s.id + T); });
test('outlook levels follow the forecast spread', () => { const s = st[0], q = s.rp[2], mk = (m, h, x) => F.outlook(s, { time: ['2026-07-01', '2026-07-02'], mid: [m, m], lo: [m * 0.8, m * 0.8], hi: [h, h], max: [x, x] }, '2026-07-01').level; assert.equal(mk(q * 0.3, q * 0.4, q * 0.5), 0); assert.equal(mk(q * 0.3, q * 0.4, q * 1.1), 1); assert.equal(mk(q * 0.8, q * 1.1, q * 1.3), 2); assert.equal(mk(q * 1.1, q * 1.3, q * 1.5), 3); assert.equal(mk(q * 1.5, q * 2, q * 2), 4); });
test('outlook handles missing data', () => { assert.equal(F.outlook(st[0], { time: ['2026-07-01'], mid: [null], lo: [null], hi: [null], max: [null] }, '2026-07-01'), null); });
test('exposure grows with severity and never exceeds the population', () => { for (const x of ds) { let l = 0; for (let n = 1; n <= 4; n++) { const e = F.exposure([x], { scenario: n }); assert.ok(e.people >= l); l = e.people; } assert.ok(l <= x.people.reduce((a, b) => a + b) + 1); assert.equal(x.hist.length, F.HIST.length); assert.ok(x.stations.length); } });
test('places resolve to the right district', () => { const n = (a, b) => ds[F.districtAt(ds, a, b)]?.name; assert.equal(n(24.83, 92.78), 'Cachar'); assert.equal(n(26.02, 89.98), 'Dhubri'); assert.equal(F.districtAt(ds, 28.6, 77.2), -1); });
test('a chance level covers at least as many people as the worst year', () => { const w = F.worstYear(ds); assert.ok(F.exposure(ds, { scenario: 4 }).people >= w.people); assert.ok(F.yearly(ds).every((y) => y.people <= w.people)); });
test('flooded area matches what ISRO measured', () => { const a = Object.fromEntries(F.yearly(ds).map((y) => [y.year, y.area / 1e5])); for (const [y, v] of [[1998, 9.78], [2009, 2.11], [2020, 12.86], [2022, 12.15], [2023, 7.17]]) assert.ok(Math.abs(a[y] / v - 1) < 0.02, `${y} ${a[y]}`); });
test('chance steps rise and map to levels', () => { for (let k = 1; k < 32; k++) assert.ok(F.chance(k) > F.chance(k - 1)); assert.equal(F.LEVEL_OF[0], 0); assert.equal(F.LEVEL_OF[31], 1); assert.ok(Math.abs(F.within(0.5, 2) - 0.75) < 1e-9); const p = F.decode(20, 31 | (1 << 5), 4); assert.equal(p.use, 1); assert.deepEqual(p.years, [2019]); });
test('next monsoon ranges are ordered and weights sum to one', () => { const n = J('data/assam/districts.json').next; assert.ok(Math.abs(n.w.reduce((a, b) => a + b) - 1) < 0.01); for (const x of [n, ...ds.map((d) => d.next)]) for (const k of ['people', 'crop', 'area']) assert.ok(x[k][1] <= x[k][2] && x[k][2] <= x[k][3]); const s = F.severe(ds, n.w); assert.ok(s.p > 0.1 && s.p < 0.6); });
// route-to-market risk
import * as RT from '../js/route-engine.js';
const RD = J('data/india-risk.json'), DIST = J('data/india-districts.json');
const routeRun = (state, route, runs = 300) => { const pr = RT.profile(RD, state), [p, s] = run({ curtail: pr.z.curtail.median, delayMonths: 0 }); return S.risk(p, s, 0.02, runs, { sample: RT.sampler(RD, pr, route), terms: RT.terms }); };
test('sites land in the right state and district', () => {
  const at = (la, lo) => RT.locate(DIST, la, lo);
  assert.deepEqual(at(27.53, 71.91), { state: 'Rajasthan', district: 'Jodhpur' }); assert.equal(at(17.4, 78.5).state, 'Telangana'); assert.equal(at(14.1, 77.3).state, 'Karnataka'); assert.equal(at(23.9, 69.7).district, 'Kachchh');
});
test('legacy risk is unchanged without a route', () => { const [p, s] = run(), a = S.risk(p, s, 0.02, 200), b = S.risk(p, s, 0.02, 200, null); assert.deepEqual(a.bid, b.bid); assert.equal(a.futures.length, 0); });
test('slow payment and waiting for the grid raise the tariff', () => {
  const [p, s] = run({ delayMonths: 0 }), t = (x) => S.requiredTariff(p, s, { delay: 0, ...x }), b = t({});
  assert.ok(t({ pay: 200 }) > b); assert.equal(t({ pay: 40 }), b); assert.ok(t({ lost: s.energy / 2 }) > b);
});
test('a slower-paying state needs a higher tariff on the same futures', () => {
  const r = { ...RT.ROUTE_DEFAULTS, buyer: 'state', stage: 'signed' };
  assert.ok(routeRun('Telangana', r).bid.p90 > routeRun('Andhra Pradesh', r).bid.p90);
  assert.equal(routeRun('Telangana', { ...r, buyer: 'central' }).bid.p90, routeRun('Andhra Pradesh', { ...r, buyer: 'central' }).bid.p90);
});
test('timeline: a working line and a signed contract start sooner', () => {
  const tl = (route) => RT.timeline(routeRun('Rajasthan', route).futures, 24), a = tl(RT.ROUTE_DEFAULTS), b = tl({ ...RT.ROUTE_DEFAULTS, stage: 'signed' }), c = tl({ ...RT.ROUTE_DEFAULTS, stage: 'built', grid: 'ready' });
  assert.ok(a.pBy < b.pBy && b.pBy < c.pBy); assert.equal(c.pBy, 1); assert.ok(Math.abs(a.pPsa12 - (1 - Math.exp(-12 * RD.buyer.psaMonthly))) < 0.08);
});
test('transmission waiver steps down by date', () => { assert.equal(RT.istsShare(RD, new Date('2026-03-01')), 0.25); assert.equal(RT.istsShare(RD, new Date('2028-01-01')), 0.75); assert.equal(RT.istsShare(RD, new Date('2029-01-01')), 1); });
// Sthal: plot checks for a project
import * as E from '../js/sthal-engine.js'; import * as MVT from '../js/mvt.js';
const SD = J('data/sthal.json');
const fakeJSON = (hotTemps) => { const T = {}, R = {}; for (let y = 2001; y <= 2012; y++) for (let d = 0; d < 365; d++) { const k = `${y}${String(1 + Math.floor(d / 31)).padStart(2, '0')}${String(1 + d % 28).padStart(2, '0')}${d}`; T[k] = d < hotTemps.length ? hotTemps[d] : 30; R[k] = d === 200 ? 130 : 2; } return { properties: { parameter: { T2M_MAX: T, PRECTOTCORR: R } } }; };
const fakeClim = (hotTemps) => { const T = {}, R = {}; let i = 0; for (let y = 2001; y <= 2012; y++) for (let d = 0; d < 365; d++) { const k = `${y}${String(1 + Math.floor(d / 31)).padStart(2, '0')}${String(1 + d % 28).padStart(2, '0')}${d}`; T[k] = d < hotTemps.length ? hotTemps[d] : 30; R[k] = d === 200 ? 130 : 2; i++; } return E.climate({ properties: { parameter: { T2M_MAX: T, PRECTOTCORR: R } } }, SD); };
const plotFacts = (o = {}) => ({ state: 'Gujarat', district: 'Ahmedabad', slope: { mean: 1, steep: 0 }, land: { Grass: 1 }, flood: { recur: 0.02, low: 0.3, wetNear: 0.05 }, hwKm: 3, hwSrc: 'osm', subKm: 8, protect: { name: 'X', d: 30 }, coastKm: 200, clim: fakeClim([41, 41, 41, 39.5, 39.5]), ...o });
test('flood damage follows the Asia curves', () => { assert.equal(E.damage(SD, 'industrial', 0), 0); assert.equal(E.damage(SD, 'industrial', 0.5), 0.283); assert.ok(Math.abs(E.damage(SD, 'commercial', 0.75) - (0.377 + 0.538) / 2) < 1e-9); assert.equal(E.damage(SD, 'industrial', 20), 1); });
test('climate counts hot days, warms them, and takes a station correction', () => { const c = fakeClim([41, 41, 41, 39.5, 39.5]); assert.equal(E.climate(fakeJSON([41, 41, 41, 39.5, 39.5]), SD, 1).hot40, 5); assert.equal(E.climate(fakeJSON([41, 41, 41, 39.5, 39.5]), SD, -1.5).hot40, 0); assert.equal(c.hot40, 3); assert.equal(c.vheavy, 1); assert.ok(c.y2050.hot40[0] >= 3 && c.y2050.hot40[2] >= c.y2050.hot40[1]); assert.equal(c.y2050.hot40[2], 5); assert.ok(E.hotDays(c, 2005, 1) === 3 && E.hotDays(c, 2050, 1) === 5); });
test('flood chance: Assam is measured; elsewhere the range is ordered and floodplains weigh more', () => {
  const a = E.floodChance({ assam: 0.2 }); assert.equal(a.src, 'assam'); assert.equal(a.mid, 0.2);
  const dry = E.floodChance({ recur: 0, low: 1, wetNear: 0 }), some = E.floodChance({ recur: 0, low: 1, wetNear: 0.05 }), plain = E.floodChance({ recur: 0, low: 1, wetNear: 0.3 });
  for (const f of [dry, some, plain]) assert.ok(f.lo <= f.mid && f.mid <= f.hi); assert.ok(dry.mid < some.mid && some.mid < plain.mid && plain.plain);
});
test('plot costs are repeatable and move the right way', () => {
  const x = E.defaults(SD, 'factory', 8), F = E.draws(x.years), base = E.assess(SD, x, plotFacts(), F), tot = (o, xx = x) => E.assess(SD, xx, plotFacts(o), F).total.mean;
  assert.equal(E.assess(SD, x, plotFacts(), F).total.mean, base.total.mean);
  assert.ok(tot({ hwKm: 10 }) > base.total.mean); assert.ok(tot({ subKm: 30 }) > base.total.mean); assert.ok(tot({ slope: { mean: 5, steep: 0.1 } }) > base.total.mean);
  assert.ok(tot({ flood: { recur: 0.2, low: 1, wetNear: 0.3 } }) > base.total.mean); assert.ok(tot({}, { ...x, floor: 2 }) <= base.total.mean);
  assert.ok(tot({ clim: fakeClim(Array(60).fill(43)) }) > base.total.mean);
});
test('raising the floor trades fill now for flood later', () => { const x = E.defaults(SD, 'factory', 8), F = E.draws(x.years), o = E.raiseOptions(SD, x, plotFacts({ flood: { recur: 0.15, low: 1, wetNear: 0.3 } }), F); for (let i = 1; i < o.length; i++) { assert.ok(o[i].flood <= o[i - 1].flood + 1e-9); assert.ok(o[i].fill > o[i - 1].fill); } assert.ok(o[0].pHit > o[3].pHit); });
test('rules: a sanctuary blocks, an over-pumped state warns a factory, a clean plot is strong', () => {
  const x = E.defaults(SD, 'factory', 8), F = E.draws(x.years), v = (o, xx = x) => { const s = plotFacts(o), r = E.rules(SD, xx, s); return E.verdict(SD, xx, E.assess(SD, xx, s, F), r); };
  assert.equal(v({ protect: { name: 'Park', d: 0.2 } }).level, 'bad'); assert.ok(v({ protect: { name: 'Park', d: 0.2 } }).stop.some((r) => r.key === 'protect'));
  assert.equal(E.rules(SD, x, plotFacts({ state: 'Punjab' })).find((r) => r.key === 'water').level, 'bad');
  assert.equal(E.rules(SD, E.defaults(SD, 'warehouse', 8), plotFacts({ state: 'Punjab' })).find((r) => r.key === 'water'), undefined);
  assert.equal(v({ flood: { recur: 0, low: 0, wetNear: 0 }, hwKm: 0.5, subKm: 2 }).level, 'good');
  assert.equal(E.rules(SD, x, plotFacts({ district: 'Kachchh' })).find((r) => r.key === 'quake').finding.startsWith('Zone V'), true);
});
test('distance to a line and nearby plots', () => { assert.ok(Math.abs(E.lineKm([[[72, 23], [73, 23]]], 23.1, 72.5) - 11.13) < 0.05); const c = E.candidates(23, 72); assert.equal(c.length, 14); assert.ok(c.every((p) => Math.abs(C_km(23, 72, p.lat, p.lon) - p.km) < 0.2)); });
const C_km = (a, b, c, d) => { const R = Math.PI / 180, s = Math.sin((c - a) * R / 2) ** 2 + Math.cos(a * R) * Math.cos(c * R) * Math.sin((d - b) * R / 2) ** 2; return 2 * 6371 * Math.asin(Math.sqrt(s)); };
test('road tiles decode to major roads near Sanand', () => { const L = MVT.lines(new Uint8Array(readFileSync(new URL('./fixtures/roads-10-717-444.pbf', import.meta.url))), 'transportation', (p) => ['motorway', 'trunk', 'primary'].includes(p.class), 10, 717, 444); assert.ok(L.length > 50); assert.ok(L.flat().every(([lo, la]) => lo > 71.9 && lo < 72.6 && la > 22.7 && la < 23.3)); assert.ok(E.lineKm(L, 22.95, 72.33) < 3); });
test('state names in the plot data match the district borders', () => { const st = new Set(DIST.map((d) => d[0])); for (const s of st) { assert.ok(s in SD.groundwater, s); assert.ok(s in SD.seismic.states, s); } });

test('sthal: wet bulb, WBGT and work lost to heat follow the published formulas', () => {
  assert.ok(Math.abs(E.wetBulb(20, 9.3) - 13.7) < 0.3); // Stull 2011 example: 20 °C, 50% humidity -> 13.7 °C
  assert.ok(Math.abs(E.wbgt(35, 35) - 35) < 0.3); // saturated air: wet bulb equals air temperature
  const cap = (w, k) => 1 - E.workLoss(w, k); // Hothaps: capacity = 0.1 + 0.9 / (1 + (WBGT / a)^b)
  assert.ok(Math.abs(cap(32.93, 'moderate') - 0.55) < 1e-9); // at WBGT = a, capacity is halfway between 100% and 10%
  assert.ok(E.workLoss(26, 'moderate') < 0.02 && E.workLoss(36, 'moderate') > 0.6);
  assert.ok(E.workLoss(30, 'heavy') > E.workLoss(30, 'moderate') && E.workLoss(30, 'moderate') > E.workLoss(30, 'light'));
  // the same 38 °C day costs more work when it is humid
  assert.ok(E.dayLoss(E.wbgt(38, 26), E.wbgt(32, 26), 'moderate') > 3 * E.dayLoss(E.wbgt(38, 8), E.wbgt(32, 8), 'moderate'));
});

test('sthal: groundwater card uses the district and names its stressed blocks', () => {
  const x = E.defaults(SD, 'factory', 8), base = { state: 'Gujarat', district: 'Mahesana', clim: null, flood: null };
  const r = (gw) => E.rules(SD, x, { ...base, gw }).find((o) => o.key === 'water');
  const bad = r({ soe: 108.7, oe: ['Mahesana', 'Vadnagar'], crit: [], semi: [] });
  assert.equal(bad.level, 'bad'); assert.match(bad.finding, /Mahesana district pumps 109%.*Gujarat as a whole, 56%.*Vadnagar/);
  assert.equal(r({ soe: 40, oe: [], crit: [], semi: [] }).level, 'good');
  assert.equal(r({ soe: 60, oe: ['Somewhere'], crit: [], semi: [] }).level, 'warn');
  assert.match(r(undefined).finding, /Gujarat pumps 56%.*no figure for this district/); // falls back to the state figure
  const G = J('data/india-groundwater.json').d; // built from the CGWB 2025 tables
  assert.ok(G['Punjab|Ludhiana'][0] > 150 && G['Maharashtra|Thane'][0] < 40);
  assert.ok(Object.values(G).reduce((s, v) => s + v[1].length, 0) >= 722); // report: 730 over-exploited units
});

test('sthal: 2050 change comes from the place when the CMIP6 grid has it', () => {
  const j = fakeJSON([41, 41, 41, 39.5, 39.5]), g = J('data/india-climate2050.json');
  const local = E.climate(j, SD, 0, { dT: [0.2, 0.4, 2.5], rx: 20, rh: 0 }), base = E.climate(j, SD, 0);
  assert.deepEqual(local.dT, [0.2, 0.4, 2.5]); assert.equal(local.local, true); assert.deepEqual(base.dT, SD.climate.dT);
  assert.equal(local.y2050.hot40[2], 5); assert.equal(local.y2050.hot40[1], 3); // +2.5 lifts the 39.5 days over 40; +0.4 does not
  assert.ok(Math.abs(local.y2050.wetUp - 0.2) < 1e-9 && Math.abs(local.y2050.wettest - base.wettest * 1.2) < 1e-6);
  const k = Math.round((28.6 - g.lat0) / g.step) * g.nlon + Math.round((77.2 - g.lon0) / g.step); // Delhi
  assert.ok(g.t10[k] < g.t50[k] && g.t50[k] < g.t90[k] && g.t50[k] > 8 && g.t50[k] < 20);
});

test('sthal: river floods follow the JRC depths; flood chance comes from the radar-calibrated table', () => {
  const rv = { rp: [10, 20, 50, 75, 100, 200, 500], wet: [0.5, 0.6, 0.8, 0.8, 0.9, 1, 1], depth: [0.4, 0.6, 1.0, 1.1, 1.3, 1.6, 2.0] };
  assert.equal(E.riverAt(rv, 5, 6.67), null); // below the start of flooding
  assert.ok(Math.abs(E.riverAt(rv, 10, 6.67).depth - 0.4) < 1e-9 && E.riverAt(rv, 8, 6.67).depth < 0.4);
  assert.ok(Math.abs(E.riverAt(rv, Math.sqrt(10 * 20), 6.67).depth - 0.5) < 1e-9); // log-interpolated
  assert.equal(E.riverAt(rv, 5000, 6.67).depth, 2.0);
  // a 2 x 2 cell plot: one 90 m river cell in the 10-year class, the HAND cells inside it low or high
  const n = 30, e = 70, la = 22.5, lo = 72.5, key = `${Math.floor((n - la) * 1200)},${Math.floor((lo - e) * 1200)}`;
  const plot = (cls, hs) => ({ flood: { recur: 0, low: 0 }, river: { ...rv, n, e, cls: new Map([[key, cls]]) }, hand: { v: hs, pos: hs.map(() => [la, lo]) } });
  const T = SD.flood, low = E.floodChance(null, null, SD, E.floodMix(plot(10, [0.5, 0.5, 0.5, 0.5]), SD));
  assert.equal(low.src, 'radar'); assert.equal(low.mid, T.mid[0][0]); assert.ok(low.lo <= low.mid && low.mid <= low.hi);
  const high = E.floodChance(null, null, SD, E.floodMix(plot(1000, [20, 20, 20, 20]), SD)); assert.ok(high.mid < 0.001);
  const mixed = E.floodMix(plot(10, [0.5, 20, 20, 20]), SD); assert.deepEqual(mixed.map((m) => m[2]).sort(), [0.25, 0.75]);
  assert.equal(E.floodChance(null, null, SD, mixed).mid, T.mid[0][0]); // a quarter of the plot is low: a tenth floods as often as that quarter
  // the table falls with height and with rarer river classes
  for (const row of T.mid) for (let j = 1; j < 4; j++) assert.ok(row[j] <= row[j - 1] + 1e-9);
  for (let i = 1; i < 6; i++) assert.ok(T.mid[i][0] <= T.mid[i - 1][0]);
  // deeper river water costs more; a higher floor costs less
  const x = E.defaults(SD, 'factory', 20), F = E.draws(x.years), s = { ...plotFacts({}), ...plot(10, [0.5, 0.5, 1.5, 3]) }, cost = (y, q) => E.assess(SD, y, q, F).items.find((i) => i.key === 'flood').mean, base = cost(x, s);
  assert.ok(base > 0 && cost(x, { ...s, river: { ...s.river, depth: rv.depth.map((d) => d * 3) } }) > base);
  assert.ok(cost({ ...x, floor: 2 }, s) < base);
  assert.ok(cost(x, { ...s, ...plot(1000, [20, 20, 20, 20]) }) < base / 50);
});

test('solar: rear-side view factors and bifacial gain stay physical', () => {
  const iso = S.rearGeometry(0, 0.01, 50); assert.ok(Math.abs(iso.vf.reduce((a, b) => a + b, 0) - 1) < 0.01 && iso.skyG[0] > 0.97);
  const fx = S.rearGeometry(25, 0.4, 0.5), seen = fx.vf.reduce((a, b) => a + b, 0) + fx.skyRear; assert.ok(seen > 0.9 && seen <= 1.0001);
  // shaded ground under the rows lowers the rear light; more albedo raises it
  const p = { ...S.DEFAULTS, mount: 'tracker', gcr: 0.4 }, at = (o) => S.rearIrradiance(800, 100, 900, 0.8, 0.5, 30, -0.5, { ...p, ...o });
  assert.ok(at({ albedo: 0.5 }) > at({ albedo: 0.25 }) && at({ gcr: 0.6 }) < at({ gcr: 0.25 }));
});

test('solar: site dust sets the soiling rate and its season; ten-year P90 sits between P50 and one-year P90', () => {
  const days = 730, time = [], pm10 = [], pm2_5 = [];
  for (let d = 0; d < days; d++) for (let h = 0; h < 24; h++) { const t = new Date(Date.UTC(2023, 0, 1) + (d * 24 + h) * 36e5); time.push(t.toISOString().slice(0, 16)); const summer = t.getUTCMonth() >= 5 && t.getUTCMonth() <= 7; pm10.push(summer ? 150 : 50); pm2_5.push(25); }
  const d = S.dustRate({ hourly: { time, pm10, pm2_5 } });
  assert.ok(d.rate > S.DUST.floor && d.shape[190] > 1.5 && d.shape[30] < 1);
  const clean = S.dustRate({ hourly: { time, pm10: pm10.map(() => 10), pm2_5: pm2_5.map(() => 8) } }); assert.equal(clean.rate, S.DUST.floor);
  const rain = new Float64Array(8760); rain[0] = 10; const flat = S.soilingSeries(rain, 0.3, 0), shaped = S.soilingSeries(rain, 0.3, 0, Float64Array.from({ length: 365 }, () => 2));
  assert.ok(shaped.loss[20] > flat.loss[20] * 1.9);
  const [p, sim] = run(), r = S.risk(p, sim, 0.05, 400); assert.ok(r.energy.p90 < r.energy.p90x10 && r.energy.p90x10 < r.energy.p50);
});
