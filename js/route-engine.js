// Niriksh route-to-market risk: will the plant find a buyer, get on the grid and get paid?
// Pure functions over data/india-risk.json, so the same file runs in the browser and in tests.
// Every input is tagged measured, derived or assumed, and the page shows the tag.
import { requiredTariff } from './solar-engine.js';

export const ROUTE_DEFAULTS = { buyer: 'central', stage: 'bid', grid: 'building', target: 24 };
export const STAGES = { bid: 'Bidding now', loa: 'Won, waiting for a buyer to sign', signed: 'Contract signed, not built', built: 'Built, waiting for the grid' };
export const GRIDS = { building: 'Granted, line still being built', ready: 'Firm access on a working line' };

// States missing from the rating tables fall back to their region.
const ZONE_OF = { Goa: 'mid', 'Dadra and Nagar Haveli and Daman and Diu': 'mid', 'Jammu & Kashmir': 'mid', Ladakh: 'mid', Chandigarh: 'mid', Puducherry: 'south', Sikkim: 'east', 'Arunachal Pradesh': 'east', Mizoram: 'east', Nagaland: 'east', 'Andaman & Nicobar': 'east', Lakshadweep: 'south' };
const ALL_INDIA_PAY = 113; // all-India days payable to generators, FY 2024-25 (14th Integrated Rating)

/** What the record says about one state. */
export function profile(data, state) {
  const s = data.states[state], zone = s?.zone || ZONE_OF[state] || 'mid', z = data.zones[zone];
  const pay = s?.pay || [ALL_INDIA_PAY, ALL_INDIA_PAY, ALL_INDIA_PAY];
  // A floor of 25 days put 22 of 24 states inside the 90% range when FY 2023-24 predicted FY 2024-25.
  const spread = Math.max(25, (Math.max(...pay) - Math.min(...pay)) / 2);
  return { state, zone, z, known: !!s, pay, payMean: pay[2], paySd: spread, utils: s?.utils || [] };
}

/** One random future for this route. r is the engine's seeded generator. */
export function sampler(data, prof, route) {
  const { buyer: B, build } = data, z = prof.z, early = route.stage === 'bid' || route.stage === 'loa';
  return (r) => {
    // Always take the same draws in the same order, so two states or two buyers are compared on the same futures.
    const u = [r.u(), r.u(), r.u(), r.u(), r.u()], n = [r.n(), r.n(), r.n()];
    const psa = early && route.buyer === 'central' ? -Math.log(1 - u[0] * 0.999) / B.psaMonthly : 0;
    const make = route.stage === 'built' ? 0 : build.lo + u[1] * (build.hi - build.lo);
    let grid = 0;
    if (route.grid !== 'ready') grid = u[2] < z.late ? Math.min(36, Math.max(4, z.lateMedian * Math.exp(z.lateSd * n[0]))) : u[3] * 4;
    const loss = z.tgna[0] + u[4] * (z.tgna[1] - z.tgna[0]);
    const curtail = Math.min(0.5, z.curtail.median * Math.exp(z.curtail.sd * n[1]));
    const pay = route.buyer === 'central' ? B.centralPayDays : Math.max(0, prof.payMean + prof.paySd * n[2]);
    return { psa, make, grid, loss, curtail, pay, start: psa + make + grid, cancel: psa > B.cancelAfter };
  };
}

/** Engine scenario terms for one future: energy lost while waiting for firm access, and slow payment. */
export const terms = (f, sim) => ({ delay: 0, lost: sim.energy * Math.min(f.grid, 36) / 12 * f.loss, pay: f.pay });

/** Median future, used for the cost bars. */
export function typical(data, prof, route) {
  const z = prof.z, early = route.stage === 'bid' || route.stage === 'loa';
  const grid = route.grid === 'ready' ? 0 : z.late * z.lateMedian * Math.exp(z.lateSd ** 2 / 2) + (1 - z.late) * 2; // expected wait
  return { psa: early && route.buyer === 'central' ? Math.log(2) / data.buyer.psaMonthly : 0, grid, loss: (z.tgna[0] + z.tgna[1]) / 2, curtail: z.curtail.median, pay: route.buyer === 'central' ? data.buyer.centralPayDays : prof.payMean };
}

/** Paise per unit each route risk adds to the tariff you need. p.curtail must already be the state's typical curtailment. */
export function routeCosts(p, sim, t, dueDays) {
  const base = { delay: 0, lost: sim.energy * t.grid / 12 * t.loss, pay: t.pay }, ref = requiredTariff(p, sim, base);
  const off = (patch) => (ref - requiredTariff(p, sim, { ...base, ...patch })) * 100;
  return [
    { name: 'Grid curtailment', paise: off({ yield: 1 / (1 - p.curtail) }), kind: 'curtail' },
    { name: 'Waiting for firm grid access', paise: off({ lost: 0 }), kind: 'grid' },
    { name: 'Late payment by the buyer', paise: t.pay > dueDays ? off({ pay: 0 }) : 0, kind: 'pay' },
  ];
}

/** Summary of the futures: when the plant sells its full output, and how often the award is at risk. */
export function timeline(futures, target) {
  const n = futures.length, st = futures.map((f) => f.start).sort((a, b) => a - b), q = (x) => st[Math.min(n - 1, Math.floor(x * n))];
  return { pBy: futures.filter((f) => f.start <= target).length / n, p10: q(0.1), p50: q(0.5), p90: q(0.9), pCancel: futures.filter((f) => f.cancel).length / n, pPsa12: futures.filter((f) => f.psa <= 12).length / n };
}

/** Share of inter-state transmission charges the buyer still pays, for a plant starting on this date. */
export function istsShare(data, date) {
  const d = date.toISOString().slice(0, 10), step = data.ists.find(([until]) => d <= until);
  return step ? 1 - step[1] : 1;
}

/** Point-in-polygon lookup over the bundled district file: [state, district, [rings of [lon, lat]]]. */
export function locate(districts, lat, lon) {
  const inRing = (ring) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  for (const [state, district, rings] of districts) if (rings.some(inRing)) return { state, district };
  // Simplified borders leave small gaps: take the district with the nearest vertex within ~15 km.
  let best = null, bd = 0.15 ** 2;
  for (const [state, district, rings] of districts) for (const ring of rings) for (const [x, y] of ring) {
    const d = (x - lon) ** 2 + (y - lat) ** 2; if (d < bd) { bd = d; best = { state, district, near: true }; }
  }
  return best;
}
