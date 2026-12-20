// Bundles one site's weather so the solar tool and home page work instantly.
import * as S from '../js/solar-engine.js'; import { writeFileSync } from 'node:fs';
const lat = 27.53, lon = 71.91, B = 'https://power.larc.nasa.gov/api/temporal', q = `community=RE&longitude=${lon}&latitude=${lat}&format=JSON`;
const j = async (u) => (await fetch(u)).json();
const c = S.climatology(await j(`${B}/monthly/point?parameters=ALLSKY_SFC_SW_DWN&${q}&start=2001&end=2025`));
const w = S.scaleToClimate(S.parsePower(await j(`${B}/hourly/point?parameters=ALLSKY_SFC_SW_DWN,ALLSKY_SFC_SW_DIFF,T2M,WS10M,PRECTOTCORR&${q}&start=${c.typical}0101&end=${c.typical}1231&time-standard=UTC`)), c);
const r = (a, k) => Array.from(a, (v) => Math.round(v * k) / k);
writeFileSync(new URL('../data/sample-weather.json', import.meta.url), JSON.stringify({ name: 'Bhadla, Rajasthan', lat, lon, clim: c, wx: { t0: w.t0, ghi: r(w.ghi, 1), dhi: r(w.dhi, 1), temp: r(w.temp, 10), wind: r(w.wind, 10), rain: r(w.rain, 100) } }));
