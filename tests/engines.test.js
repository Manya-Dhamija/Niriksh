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
