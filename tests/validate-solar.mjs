// Compares Niriksh hourly yield with PVGIS 5.3 (EU JRC). Needs network: node tests/validate-solar.mjs
import * as S from '../js/solar-engine.js';
import { writeFileSync } from 'node:fs';
const sites = [['Bhadla, Rajasthan', 27.53, 71.91], ['Charanka, Gujarat', 23.9, 71.19], ['Pavagada, Karnataka', 14.1, 77.28], ['Rewa, Madhya Pradesh', 24.48, 81.57], ['Kamuthi, Tamil Nadu', 9.35, 78.39], ['Guwahati, Assam', 26.14, 91.74]];
const j = async (u, n = 0) => { try { const r = await fetch(u); if (!r.ok) throw new Error(r.status); return await r.json(); } catch (e) { if (n > 4) throw e; await new Promise((r) => setTimeout(r, 3000 * (n + 1))); return j(u, n + 1); } }, out = [];
for (const [name, lat, lon] of sites) {
  const B = 'https://power.larc.nasa.gov/api/temporal', q = `community=RE&longitude=${lon}&latitude=${lat}&format=JSON`;
  const clim = S.climatology(await j(`${B}/monthly/point?parameters=ALLSKY_SFC_SW_DWN&${q}&start=2001&end=2025`));
  const wx = S.scaleToClimate(S.parsePower(await j(`${B}/hourly/point?parameters=ALLSKY_SFC_SW_DWN,ALLSKY_SFC_SW_DIFF,T2M,WS10M,PRECTOTCORR&${q}&start=${clim.typical}0101&end=${clim.typical}1231&time-standard=UTC`)), clim);
  const row = { name, lat, lon, ghi: Math.round(clim.mean), iav: +(clim.iav * 100).toFixed(1), typical: clim.typical };
  for (const mount of ['fixed', 'tracker']) {
    // Match PVGIS: no soiling, curtailment, clipping, rear gain or row shading; 14% system loss in total
    const p = { ...S.DEFAULTS, mount, tilt: 20, gcr: 0.05, bifacial: false, albedo: 0.2, gamma: -0.004, otherLoss: 0.14, inverterEff: 1, acLoss: 0, dcac: 0.5, soilRate: 0, curtail: 0 };
    const mine = S.simulate(wx, lat, lon, p).specific;
    const pv = await j(`https://re.jrc.ec.europa.eu/api/v5_3/PVcalc?lat=${lat}&lon=${lon}&peakpower=1&loss=14&outputformat=json&` + (mount === 'fixed' ? 'angle=20&aspect=0' : 'fixed=0&inclined_axis=1&inclinedaxisangle=0'));
    const ref = pv.outputs.totals[mount === 'fixed' ? 'fixed' : 'inclined_axis'].E_y;
    row[mount] = { niriksh: Math.round(mine), pvgis: Math.round(ref), diff: +((mine / ref - 1) * 100).toFixed(1) };
  }
  const p = S.DEFAULTS, sim = S.simulate(wx, lat, lon, p), k = S.risk(p, sim, clim.iav, 400);
  console.log(JSON.stringify(row), 'CUF', (sim.cuf * 100).toFixed(1), 'soil', (sim.soiling * 100).toFixed(1), 'clip', (sim.clip * 100).toFixed(1), 'heat', (sim.heat * 100).toFixed(1), 'bid', k.bid.p50.toFixed(2), k.bid.p90.toFixed(2), 'irr', k.irr.p50.toFixed(3), 'capex/MW', (S.capex(p).total / 100).toFixed(2), 'acres', S.landAcres(p).toFixed(0));
  out.push(row);
}
writeFileSync(new URL('../data/validation-solar.json', import.meta.url), JSON.stringify(out, null, 1));
