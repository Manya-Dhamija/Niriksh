// Niriksh solar engine: hourly plant simulation, project finance, risk.
// Pure functions, no DOM, so the same file runs in the browser and in tests.

const RAD = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sum = (a) => a.reduce((s, v) => s + v, 0);

export const DEFAULTS = {
  // plant
  acMW: 100, dcac: 1.4, mount: 'tracker', tilt: 25, gcr: 0.4,
  bifacial: true, albedo: 0.25, bifaciality: 0.7, rearLoss: 0.07, gamma: -0.0034, otherLoss: 0.12, inverterEff: 0.983, acLoss: 0.015,
  // soiling
  soilRate: 0.35, cleanDays: 14, cleanCostPerMWp: 6000,
  // grid
  curtail: 0.05, lineKm: 10, lineCrPerKm: 0.6,
  // storage
  bessMW: 0, bessHours: 2, bessCrPerMWh: 1.2, bessEff: 0.86,
  // costs, crore rupees unless stated
  dcCrPerMWp: 2.35, acCrPerMW: 0.55, trackerCrPerMWp: 0.35, gradeCrPerMWpPerPct: 0.02, slopePct: 1,
  landLakhPerAcre: 0.4, landEsc: 0.03, omLakhPerMWp: 4.5, omEsc: 0.04,
  // finance
  tariff: 2.55, debt: 0.75, rate: 0.09, tenor: 18, hurdle: 0.14, years: 25, tax: 0.2517, taxDep: 0.4, degr: 0.005, degr1: 0.015,
  delayMonths: 3,
};

/** Rear-side view factors for infinite rows, after Marion et al. 2017 and pvlib's infinite sheds model, in 2D across the rows.
 *  Lengths in collector widths: pitch 1/gcr, row centre at height h. Angle r is the signed tilt of the front normal toward +x.
 *  Returns, for a module at r: the view factor from the rear (at mid-row) to each ground strip it sees, past the shade of other rows,
 *  the sky view factor of each strip of one row period, and the rear's own sky view. Cached by whole degree. */
const SEG = 24, VF = new Map();
export function rearGeometry(rDeg, gcr, h) {
  const k = `${rDeg}|${gcr}|${h}`; if (VF.has(k)) return VF.get(k);
  const r = rDeg * RAD, P = 1 / gcr, nx = Math.sin(r), nz = Math.cos(r), tx = Math.cos(r) / 2, tz = -Math.sin(r) / 2, K = 6;
  const ends = (j) => [[j * P - tx, h - tz], [j * P + tx, h + tz]];
  const cross = (ax, az, bx, bz, [[cx, cz], [dx, dz]]) => { // do segments a-b and c-d intersect
    const d = (px, pz, qx, qz, sx, sz) => (qx - px) * (sz - pz) - (qz - pz) * (sx - px);
    return d(ax, az, bx, bz, cx, cz) * d(ax, az, bx, bz, dx, dz) < 0 && d(cx, cz, dx, dz, ax, az) * d(cx, cz, dx, dz, bx, bz) < 0;
  };
  // ground sky view: one minus what the rows hide, from each strip of one period
  const skyG = Float64Array.from({ length: SEG }, (_, i) => {
    const gx = (i + 0.5) * P / SEG; let hid = 0;
    for (let j = -12; j <= 12; j++) { const [[ax, az], [bx, bz]] = ends(j); hid += Math.abs(Math.sin(Math.atan2(bx - gx, bz)) - Math.sin(Math.atan2(ax - gx, az))) / 2; }
    return Math.max(0, 1 - hid);
  });
  // rear: strips from -K to K periods, each with the angle it spans from the rear normal
  const idx = [], vf = []; let seen = 0;
  for (let i = -K * SEG; i < K * SEG; i++) {
    const x0 = i * P / SEG, x1 = x0 + P / SEG, xm = (x0 + x1) / 2;
    if (-(nx * xm) + nz * h <= 0) continue; // behind the rear surface (rear normal is (-nx, -nz); ground point minus centre is (xm, -h))
    let blocked = false; for (let j = -K; j <= K && !blocked; j++) if (j && cross(0, h, xm, 0, ends(j))) blocked = true;
    if (blocked) continue;
    const ang = (x) => Math.atan2(nx * h + nz * x, -nx * x + nz * h); // angle of the ray to (x, 0) from the rear normal, in the plane
    const f = Math.abs(Math.sin(ang(x1)) - Math.sin(ang(x0))) / 2; idx.push(((i % SEG) + SEG) % SEG); vf.push(f); seen += f;
  }
  const out = { idx: Int16Array.from(idx), vf: Float64Array.from(vf), skyG, skyRear: Math.max(0, (1 - Math.cos(r)) / 2), P };
  VF.set(k, out); return out;
}
/** Irradiance on the rear of a module (W/m²): ground light it sees, shaded strips getting only sky light, plus sky and any beam from behind. */
export function rearIrradiance(ghi, dhi, dni, cosZ, sx, rDeg, cosRear, p) {
  const h = p.height ?? (p.mount === 'tracker' ? 0.65 : 0.5), g = rearGeometry(Math.round(rDeg), p.gcr, h), P = g.P, r = Math.round(rDeg) * RAD;
  // shadow of one row on the ground, from the sun's direction in the plane across the rows
  const t = sx / Math.max(cosZ, 0.05), tx = Math.cos(r) / 2, tz = -Math.sin(r) / 2;
  let a = -tx - (h - tz) * t, b = tx - (h + tz) * t; if (a > b) [a, b] = [b, a];
  const beamH = Math.max(0, ghi - dhi), E = new Float64Array(SEG);
  for (let i = 0; i < SEG; i++) {
    const x = (i + 0.5) * P / SEG; let sh = b - a >= P;
    if (!sh) { const off = ((x - a) % P + P) % P; sh = off <= b - a; }
    E[i] = (sh ? 0 : beamH) + dhi * g.skyG[i];
  }
  let ground = 0; for (let i = 0; i < g.idx.length; i++) ground += g.vf[i] * E[g.idx[i]];
  return p.albedo * ground + dhi * g.skyRear + Math.max(0, cosRear) * dni;
}

/** Solar zenith cosine and azimuth (radians, clockwise from north). */
export function sunPosition(ms, lat, lon) {
  const n = ms / 86400000 + 2440587.5 - 2451545;
  const g = (357.528 + 0.9856003 * n) * RAD;
  const L = 280.46 + 0.9856474 * n;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 4e-7 * n) * RAD;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const gmst = (280.46061837 + 360.98564736629 * n) * RAD;
  const ha = gmst + lon * RAD - ra, la = lat * RAD;
  const cosZ = Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha);
  const az = Math.atan2(-Math.sin(ha) * Math.cos(dec), Math.sin(dec) * Math.cos(la) - Math.cos(dec) * Math.sin(la) * Math.cos(ha));
  const E0 = 1 + 0.033 * Math.cos((2 * Math.PI * (n % 365.25 + 1)) / 365.25);
  return { cosZ, az, i0: 1361 * E0 };
}

// Perez 1990 sky model: brightness coefficients by clearness bin (all-sites composite set, as used by pvlib and PVsyst).
const PZ = [[1.065, -0.008, 0.588, -0.062, -0.06, 0.072, -0.022], [1.23, 0.13, 0.683, -0.151, -0.019, 0.066, -0.029], [1.5, 0.33, 0.487, -0.221, 0.055, -0.064, -0.026], [1.95, 0.568, 0.187, -0.295, 0.109, -0.152, -0.014], [2.8, 0.873, -0.392, -0.362, 0.226, -0.462, 0.001], [4.5, 1.132, -1.237, -0.412, 0.288, -0.823, 0.056], [6.2, 1.06, -1.6, -0.359, 0.264, -1.127, 0.131], [Infinity, 0.678, -0.327, -0.25, 0.156, -1.377, 0.251]];
/** Circumsolar and horizon brightness (F1, F2) for one hour. */
export function perez(dhi, dni, i0, cosZ) {
  if (dhi <= 0) return [0, 0];
  const z = Math.acos(clamp(cosZ, 0, 1)), k = 1.041 * z ** 3, eps = ((dhi + dni) / dhi + k) / (1 + k);
  const am = 1 / (Math.max(cosZ, 0.01) + 0.50572 * (96.07995 - z / RAD) ** -1.6364), del = dhi * am / i0, b = PZ.find((r) => eps < r[0]);
  return [Math.max(0, b[1] + b[2] * del + b[3] * z), b[4] + b[5] * del + b[6] * z];
}

/**
 * Weather-dependent part of the simulation: kW of DC per kWp for each hour,
 * before soiling. Reused across designs that share mount, tilt and GCR.
 * wx: {t0 (ms UTC of first hour), ghi, dni, dhi, temp, wind, rain} hourly arrays.
 */
export function dcPerKwp(wx, lat, lon, p) {
  const N = wx.ghi.length, out = new Float64Array(N);
  let poaSum = 0, heatLoss = 0, gross = 0, rearSum = 0;
  for (let i = 0; i < N; i++) {
    const ghi = wx.ghi[i];
    if (!(ghi > 0)) continue;
    const s = sunPosition(wx.t0 + (i + 0.5) * 3600000, lat, lon);
    const cosZ = Math.max(s.cosZ, 0.0);
    if (cosZ < 0.02) continue;
    const dhi = Math.min(wx.dhi[i], ghi);
    const dni = Math.min((ghi - dhi) / Math.max(cosZ, 0.05), 1100);
    const sinZ = Math.sqrt(1 - cosZ * cosZ);
    let tilt, cosI, beamFrac = 1, rotDeg = 0;
    if (p.mount === 'tracker') {
      // horizontal north-south axis; rotation follows the sun's east-west projection
      const sx = sinZ * Math.sin(s.az);
      let rot = Math.atan2(sx, cosZ);
      const c = Math.cos(rot) / p.gcr; // <1 means rows would shade each other
      if (Math.abs(c) < 1) rot -= Math.sign(rot) * Math.acos(clamp(c, -1, 1)); // backtrack
      rot = clamp(rot, -60 * RAD, 60 * RAD);
      rotDeg = rot / RAD;
      tilt = Math.abs(rot);
      cosI = sx * Math.sin(rot) + cosZ * Math.cos(rot);
    } else {
      tilt = p.tilt * RAD;
      const face = lat >= 0 ? Math.PI : 0;
      cosI = cosZ * Math.cos(tilt) + sinZ * Math.sin(tilt) * Math.cos(s.az - face);
      // row-to-row beam shading from the profile angle
      const prof = Math.atan2(cosZ, sinZ * Math.cos(s.az - face));
      if (prof > 0 && prof < Math.PI / 2) {
        const pitch = 1 / p.gcr;
        const shadow = Math.cos(tilt) + Math.sin(tilt) / Math.tan(prof);
        if (shadow > pitch) beamFrac = clamp(pitch / shadow, 0, 1);
      }
    }
    const cosBack = -cosI, sxRow = p.mount === 'tracker' ? sinZ * Math.sin(s.az) : sinZ * Math.cos(s.az - (lat >= 0 ? Math.PI : 0)), rSigned = p.mount === 'tracker' ? rotDeg : p.tilt;
    cosI = Math.max(cosI, 0);
    const iam = cosI > 0.05 ? clamp(1 - 0.05 * (1 / cosI - 1), 0, 1) : 0;
    const rb = Math.min(cosI / Math.max(cosZ, 0.087), 8), [f1, f2] = p.sky === 'hay' ? [clamp(dni / s.i0, 0, 1), 0] : perez(dhi, dni, s.i0, cosZ);
    const sky = Math.max(0, dhi * (f1 * rb * iam * beamFrac + (1 - f1) * (1 + Math.cos(tilt)) / 2 + f2 * Math.sin(tilt)));
    const front = dni * cosI * iam * beamFrac + sky + ghi * p.albedo * (1 - Math.cos(tilt)) / 2;
    const rear = p.bifacial ? rearIrradiance(ghi, dhi, dni, cosZ, sxRow, rSigned, cosBack, p) * (p.bifaciality ?? 0.7) * (1 - (p.rearLoss ?? 0.07)) : 0;
    rearSum += rear;
    const poa = front + rear;
    const w = wx.wind[i] * 0.72; // 10 m wind to module height
    const tc = wx.temp[i] + poa / (25 + 6.84 * w);
    const f = 1 + p.gamma * (tc - 25);
    out[i] = (poa / 1000) * f;
    poaSum += poa; gross += poa / 1000; heatLoss += (poa / 1000) * (1 - f);
  }
  return { dc: out, poa: poaSum / 1000, rearGain: rearSum / Math.max(poaSum - rearSum, 1e-9), heatLossFrac: heatLoss / Math.max(gross, 1e-9) };
}

/** Daily soiling loss fraction. Rain over 5 mm/day or a cleaning resets it. shape: optional dust by day of the year, mean 1. */
export function soilingSeries(rainHourly, ratePct, cleanDays, shape = null) {
  const days = Math.floor(rainHourly.length / 24), loss = new Float64Array(days);
  // Start part-way through a cycle and run the year twice, so January is not artificially clean.
  let s = 0, since = 0, cleans = 0;
  for (let pass = 0; pass < 2; pass++) {
    cleans = 0;
    for (let d = 0; d < days; d++) {
      let r = 0;
      for (let h = 0; h < 24; h++) r += rainHourly[d * 24 + h] || 0;
      since++;
      if (r >= 5) { s = 0; since = 0; }
      else if (cleanDays && since >= cleanDays) { s = 0; since = 0; cleans++; }
      else s = Math.min(s + ratePct / 100 * (shape ? shape[Math.min(d, shape.length - 1)] : 1), 0.3);
      loss[d] = s;
    }
  }
  return { loss, cleans };
}

/** Dust from CAMS hourly PM10 and PM2.5 (µg/m³, Open-Meteo air quality): deposition with the HSU model's velocities (Coello and Boyle 2019),
 *  0.0009 m/s for PM2.5 and 0.004 m/s for the coarser part. Returns the site's dust loss per dry day, scaled so the Rajasthan plant belt we
 *  tested against stays at the default (REF g/m² a day there), with a floor, and the shape over the year (mean 1). */
export const DUST = { ref: 0.0174, base: 0.35, floor: 0.1 };
export function dustRate(json) {
  const h = json.hourly, n = Math.floor(h.time.length / 24), byDay = new Float64Array(366), cnt = new Float64Array(366);
  for (let d = 0; d < n; d++) {
    let g = 0, ok = 0;
    for (let k = d * 24; k < d * 24 + 24; k++) { const a = h.pm10[k], b = h.pm2_5[k]; if (a == null || b == null) continue; g += 3600 * (b * 1e-6 * 0.0009 + Math.max(a - b, 0) * 1e-6 * 0.004); ok++; }
    if (ok < 12) continue; const t = new Date(h.time[d * 24] + 'Z'), doy = Math.min(364, Math.floor((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5));
    byDay[doy] += g * 24 / ok; cnt[doy]++;
  }
  const raw = Array.from({ length: 365 }, (_, i) => (cnt[i] ? byDay[i] / cnt[i] : NaN)), good = raw.filter((v) => v >= 0);
  if (good.length < 200) return null;
  const mean = good.reduce((a, b) => a + b, 0) / good.length;
  // a week's running mean, so one dusty day does not set the season
  const sm = raw.map((_, i) => { let s = 0, c = 0; for (let j = -3; j <= 3; j++) { const v = raw[(i + j + 365) % 365]; if (v >= 0) { s += v; c++; } } return c ? s / c / mean : 1; });
  return { rate: +Math.max(DUST.floor, DUST.base * mean / DUST.ref).toFixed(2), deposition: mean, shape: Float64Array.from(sm) };
}

/** Full-year plant run. Energies in MWh for the whole plant. */
export function simulate(wx, lat, lon, p, cache) {
  const base = cache || dcPerKwp(wx, lat, lon, p);
  const N = wx.ghi.length, dcMW = p.acMW * p.dcac;
  const soil = soilingSeries(wx.rain, p.soilRate, p.cleanDays, wx.dust);
  const ac = new Float64Array(N), tz = Math.round(lon / 15 * 2) / 2;
  let soilLoss = 0, clip = 0, clean = 0, prec = 0;
  const clipH = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const g = base.dc[i] * dcMW * (1 - p.otherLoss); if (!g) continue;
    const sl = g * soil.loss[Math.min(soil.loss.length - 1, (i / 24) | 0)];
    const inv = (g - sl) * p.inverterEff;
    const o = Math.min(inv, p.acMW);
    soilLoss += sl; clip += inv - o; clipH[i] = inv - o; clean += g;
    ac[i] = o * (1 - p.acLoss); prec += ac[i];
  }
  // Curtailment lands between 10:00 and 15:00 local time, where grids are congested.
  let mid = 0;
  const isMid = (i) => { const h = (i + tz) % 24; return h >= 10 && h < 15; };
  for (let i = 0; i < N; i++) if (isMid(i)) mid += ac[i];
  const k = mid > 0 ? Math.min(1, p.curtail * prec / mid) : 0;
  let exportE = 0, curtailed = 0, fromBess = 0, soc = 0;
  const cap = p.bessMW * p.bessHours;
  const monthly = new Float64Array(12), profile = new Float64Array(24), profBase = new Float64Array(24), profBess = new Float64Array(24);
  for (let i = 0; i < N; i++) {
    const cut = isMid(i) ? ac[i] * k : 0;
    let e = ac[i] - cut, spare = cut + clipH[i], b = 0;
    const lh = Math.floor(((i + tz) % 24 + 24) % 24);
    if (cap > 0) {
      if (spare > 0 && soc < cap) {
        const c = Math.min(spare, p.bessMW, cap - soc); soc += c; spare -= c;
      } else if (lh >= 18 && soc > 0) {
        b = Math.min(soc, p.bessMW, Math.max(0, p.acMW - e)); soc -= b; b *= p.bessEff; fromBess += b;
      }
    }
    curtailed += Math.min(spare, cut);
    exportE += e + b;
    monthly[new Date(wx.t0 + i * 3600000).getUTCMonth()] += e + b;
    profile[lh] += e; profBase[lh] += ac[i]; profBess[lh] += b;
  }
  const days = N / 24;
  return {
    hourly: ac, tz, energy: exportE, dcMW, specific: exportE / dcMW, cuf: exportE / (p.acMW * N),
    potential: prec, curtailed, fromBess, clip: clip / Math.max(clean, 1e-9), soiling: soilLoss / Math.max(clean, 1e-9),
    heat: base.heatLossFrac, poa: base.poa, cleans: soil.cleans, monthly: [...monthly],
    profile: [...profile].map((v) => v / days), profBase: [...profBase].map((v) => v / days), profBess: [...profBess].map((v) => v / days),
  };
}

/** Module area at 21.5% efficiency, spread by GCR, plus 25% for roads and yard. */
export const landAcres = (p) => (p.acMW * p.dcac * 1000 / 0.215 / p.gcr * 1.25) / 4046.86;

export function capex(p) {
  const dc = p.acMW * p.dcac;
  const parts = {
    modules: dc * p.dcCrPerMWp,
    tracker: p.mount === 'tracker' ? dc * p.trackerCrPerMWp : 0,
    ac: p.acMW * p.acCrPerMW,
    line: p.lineKm * p.lineCrPerKm,
    grading: dc * p.gradeCrPerMWpPerPct * Math.max(0, p.slopePct - 2),
    storage: p.bessMW * p.bessHours * p.bessCrPerMWh,
  };
  return { parts, total: sum(Object.values(parts)) };
}

export function irr(cf) {
  const npv = (r) => { let v = 0; for (let i = cf.length - 1; i >= 0; i--) v = v / (1 + r) + cf[i]; return v; };
  let a = -0.6, b = 1.5;
  if (npv(a) < 0) return -0.6;
  if (npv(b) > 0) return 1.5;
  for (let i = 0; i < 50; i++) { const m = (a + b) / 2; if (npv(m) > 0) a = m; else b = m; }
  return (a + b) / 2;
}

/**
 * Yearly cash flows in crore rupees.
 * s: scenario multipliers {yield, capex, om, delay (months), years:[per-year resource factor]}
 *    route terms, only when given: lost (MWh taken from the first years while waiting for firm grid access),
 *    pay (days the buyer takes to pay; days past 45 are carried as receivables at the loan rate)
 */
export function cashflow(p, sim, tariff, s = {}) {
  const cx = capex(p).total * (s.capex ?? 1);
  const delay = s.delay ?? p.delayMonths;
  const idc = cx * p.debt * p.rate * (delay / 12); // interest while waiting for the grid
  const cost = cx + idc, debt = cost * p.debt, eq = cost - debt;
  const emi = debt * p.rate / (1 - Math.pow(1 + p.rate, -p.tenor));
  const dc = p.acMW * p.dcac, acres = landAcres(p);
  let bal = debt, wdv = cost, lossCf = 0, minDscr = Infinity, dscrSum = 0, lostLeft = s.lost || 0;
  const late = Math.max(0, (s.pay ?? 0) - 45) / 365;
  const equity = [-eq], project = [-cost], energy = [];
  for (let y = 1; y <= p.years; y++) {
    const deg = (1 - p.degr1) * Math.pow(1 - p.degr, y - 1);
    let e = sim.energy * (s.yield ?? 1) * (s.years ? s.years[y - 1] : 1) * deg; // MWh
    if (lostLeft > 0) { const t = Math.min(lostLeft, e); e -= t; lostLeft -= t; }
    const rev = e * tariff / 1e4; // MWh x Rs/kWh = thousand Rs; /1e4 = crore
    const om = (dc * p.omLakhPerMWp / 100) * Math.pow(1 + p.omEsc, y - 1) * (s.om ?? 1)
      + (sim.cleans * dc * p.cleanCostPerMWp / 1e7) * Math.pow(1 + p.omEsc, y - 1)
      + (acres * p.landLakhPerAcre / 100) * Math.pow(1 + p.landEsc, y - 1);
    const bessSwap = y === 13 && p.bessMW ? p.bessMW * p.bessHours * p.bessCrPerMWh * 0.5 : 0;
    const ebitda = rev - om - rev * late * p.rate;
    const int = y <= p.tenor ? bal * p.rate : 0, prin = y <= p.tenor ? emi - int : 0;
    bal -= prin;
    const dep = wdv * p.taxDep; wdv -= dep;
    let ti = ebitda - int - dep + lossCf;
    if (ti < 0) { lossCf = ti; ti = 0; } else lossCf = 0;
    const tax = ti * p.tax;
    if (y <= p.tenor) { const d = (ebitda - tax) / emi; minDscr = Math.min(minDscr, d); dscrSum += d; }
    equity.push(ebitda - int - prin - tax - bessSwap); project.push(ebitda - tax - bessSwap); energy.push(e);
  }
  return { equity, project, energy, cost, eq, minDscr, avgDscr: dscrSum / p.tenor };
}

/** Lowest tariff at which equity earns the hurdle return. */
export function requiredTariff(p, sim, s) {
  const npv = (t) => { const c = cashflow(p, sim, t, s).equity; let v = 0; for (let i = c.length - 1; i >= 0; i--) v = v / (1 + p.hurdle) + c[i]; return v; };
  let a = 0.2, b = 30;
  for (let i = 0; i < 26; i++) { const m = (a + b) / 2; if (npv(m) > 0) b = m; else a = m; }
  return (a + b) / 2;
}

/** Small seeded generator so a project always gives the same answer. */
export function rng(seed = 1) {
  let s = seed >>> 0;
  const u = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { u, n: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) };
}
export const pct = (arr, q) => { const a = Float64Array.from(arr).sort(); const i = (a.length - 1) * q, f = Math.floor(i); return a[f] + (a[Math.min(f + 1, a.length - 1)] - a[f]) * (i - f); };

/**
 * Monte Carlo over the things that usually break a solar business case.
 * iav: year-to-year variation of irradiance at this site (fraction).
 */
export function risk(p, sim, iav, runs = 1000, route = null) {
  const r = rng(7), irrs = [], req = [], en = [], en10 = [], dscr = [], futures = [];
  for (let i = 0; i < runs; i++) {
    const modelErr = 1 + 0.045 * r.n(), f = route ? route.sample(r) : null;
    // curtailment is skewed: usually near plan, sometimes far worse; with a route it comes from the state's record
    const cut = f ? f.curtail : Math.min(0.6, p.curtail * Math.exp(0.6 * r.n() - 0.18));
    const s = {
      yield: modelErr * (1 - cut) / (1 - p.curtail),
      capex: 1 + 0.02 + 0.06 * r.n(),
      om: 1 + 0.1 * r.n(),
      delay: p.delayMonths * (-Math.log(1 - r.u() * 0.98)),
      years: Array.from({ length: p.years }, () => 1 + iav * r.n()),
      ...(f ? route.terms(f, sim) : {}),
    };
    if (f) futures.push(f);
    const c = cashflow(p, sim, p.tariff, s);
    irrs.push(irr(c.equity)); dscr.push(c.avgDscr); en.push(c.energy[0] / (1 - p.degr1));
    // ten-year average weather, as lenders size debt on: model error stays, year-to-year swings partly cancel
    const k = Math.min(10, s.years.length); en10.push(en[en.length - 1] / s.years[0] * s.years.slice(0, k).reduce((a, b) => a + b, 0) / k);
    req.push(requiredTariff(p, sim, s));
  }
  return {
    runs, irrs, req, energy: { p50: pct(en, 0.5), p75: pct(en, 0.25), p90: pct(en, 0.1), p99: pct(en, 0.01), p90x10: pct(en10, 0.1), sdModel: 0.045, sdYear: iav },
    irr: { p10: pct(irrs, 0.1), p50: pct(irrs, 0.5), p90: pct(irrs, 0.9) },
    bid: { p50: pct(req, 0.5), p75: pct(req, 0.75), p90: pct(req, 0.9) },
    pHurdle: irrs.filter((v) => v >= p.hurdle).length / runs,
    dscr: { p10: pct(dscr, 0.1), p50: pct(dscr, 0.5) },
    futures,
  };
}

/** What each site condition adds to the required tariff, in paise per unit. */
export function siteCosts(wx, lat, lon, p, cache) {
  const ref = requiredTariff(p, simulate(wx, lat, lon, p, cache));
  const without = (patch, c = cache) => { const q = { ...p, ...patch }; return (ref - requiredTariff(q, simulate(wx, lat, lon, q, c))) * 100; };
  const items = [
    ['Dust and cleaning', without({ soilRate: 0, cleanDays: 0 })],
    ['Grid curtailment', without({ curtail: 0 })],
    ['Line to the substation', without({ lineKm: 0 })],
    ['Waiting for the grid', without({ delayMonths: 0 })],
    ['Heat', without({ gamma: 0 }, dcPerKwp(wx, lat, lon, { ...p, gamma: 0 }))],
    ['Earthwork on slopes', without({ slopePct: 0 })],
    ['Land lease', without({ landLakhPerAcre: 0 })],
  ];
  return { ref, items: items.map(([name, paise]) => ({ name, paise })).sort((a, b) => b.paise - a.paise) };
}

/** Search mount, DC/AC ratio and cleaning interval for the lowest required tariff. */
export function optimise(wx, lat, lon, p) {
  const rows = [];
  for (const mount of ['fixed', 'tracker']) {
    const tilts = mount === 'fixed' ? [10, 15, 20, 25, 30] : [0];
    let best = null;
    for (const tilt of tilts) {
      const q = { ...p, mount, tilt }, c = dcPerKwp(wx, lat, lon, q);
      for (let dcac = 1.1; dcac < 1.75; dcac += 0.1) {
        const w = { ...q, dcac: Math.round(dcac * 10) / 10 };
        const t = requiredTariff(w, simulate(wx, lat, lon, w, c));
        rows.push({ mount, tilt, dcac: w.dcac, tariff: t });
        if (!best || t < best.t) best = { t, w, c };
      }
    }
    for (const cleanDays of [5, 7, 10, 14, 21, 30, 45, 0]) {
      const w = { ...best.w, cleanDays };
      rows.push({ mount, tilt: w.tilt, dcac: w.dcac, cleanDays, tariff: requiredTariff(w, simulate(wx, lat, lon, w, best.c)) });
    }
  }
  const top = rows.reduce((a, b) => (b.tariff < a.tariff ? b : a));
  return { rows, best: { mount: top.mount, tilt: top.tilt || p.tilt, dcac: top.dcac, cleanDays: top.cleanDays ?? p.cleanDays, tariff: top.tariff } };
}

/** NASA POWER hourly JSON -> engine weather arrays. Missing values (-999) are filled from the previous day. */
export function parsePower(json) {
  const P = json.properties.parameter, keys = Object.keys(P.ALLSKY_SFC_SW_DWN).sort();
  const k0 = keys[0], t0 = Date.UTC(+k0.slice(0, 4), +k0.slice(4, 6) - 1, +k0.slice(6, 8), +k0.slice(8, 10));
  let filled = 0;
  const col = (name) => {
    const a = new Float64Array(keys.length);
    keys.forEach((k, i) => { const v = P[name][k]; if (v > -900) a[i] = v; else { a[i] = i >= 24 ? a[i - 24] : 0; filled++; } });
    return a;
  };
  return { t0, ghi: col('ALLSKY_SFC_SW_DWN'), dhi: col('ALLSKY_SFC_SW_DIFF'), temp: col('T2M'), wind: col('WS10M'), rain: col('PRECTOTCORR'), filled };
}

/** Monthly record -> annual totals, long-term monthly means and the most typical year. */
export function climatology(json) {
  const m = json.properties.parameter.ALLSKY_SFC_SW_DWN, years = {}, mon = Array.from({ length: 12 }, () => []);
  for (const [k, v] of Object.entries(m)) {
    const mm = +k.slice(4); if (mm > 12 || v < -900) continue;
    (years[k.slice(0, 4)] ??= [])[mm - 1] = v; mon[mm - 1].push(v);
  }
  const D = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const annual = Object.entries(years).filter(([, a]) => a.filter((v) => v != null).length === 12).map(([y, a]) => ({ year: +y, ghi: sum(a.map((v, i) => v * D[i])) }));
  const mean = sum(annual.map((a) => a.ghi)) / annual.length;
  const sd = Math.sqrt(sum(annual.map((a) => (a.ghi - mean) ** 2)) / (annual.length - 1));
  const typical = annual.filter((a) => a.year >= 2005).reduce((a, b) => (Math.abs(b.ghi - mean) < Math.abs(a.ghi - mean) ? b : a)).year;
  return { annual, mean, iav: sd / mean, typical, monthly: mon.map((a) => sum(a) / a.length) };
}

/** Scale the typical year so each month matches its long-term mean. */
export function scaleToClimate(wx, clim) {
  const s = new Float64Array(12), n = new Float64Array(12), mo = new Uint8Array(wx.ghi.length);
  for (let i = 0; i < wx.ghi.length; i++) { mo[i] = new Date(wx.t0 + i * 3600000).getUTCMonth(); s[mo[i]] += wx.ghi[i]; n[mo[i]]++; }
  const f = clim.monthly.map((v, m) => clamp(v / (s[m] / n[m] * 24 / 1000), 0.8, 1.25));
  const sc = (a) => a.map((v, i) => v * f[mo[i]]);
  return { ...wx, ghi: sc(wx.ghi), dhi: sc(wx.dhi) };
}
