import * as S from './solar-engine.js';
import * as C from './site-checks.js';
import * as RT from './route-engine.js';
import { $, esc, fmt, getJSON, download, csv, columns, dots, heat, hbars } from './ui.js';

// key, label, unit, min, max
const ADV = [
  ['dcac', 'DC to AC ratio', '', 0.8, 2.2], ['tilt', 'Tilt (fixed mounting)', '°', 0, 60], ['gcr', 'Ground cover ratio', '', 0.15, 0.8], ['otherLoss', 'Wiring, mismatch, downtime', '%', 0, 30],
  ['soilRate', 'Dust loss per dry day', '% a day', 0, 3], ['cleanDays', 'Clean every (0 = never)', 'days', 0, 365], ['cleanCostPerMWp', 'Cost of one cleaning', '₹/MWp', 0, 1e6],
  ['lineKm', 'Line to substation', 'km', 0, 300], ['lineCrPerKm', 'Line cost', '₹ cr/km', 0, 20],
  ['dcCrPerMWp', 'Modules and DC works', '₹ cr/MWp', 0.5, 15], ['trackerCrPerMWp', 'Extra for trackers', '₹ cr/MWp', 0, 5], ['acCrPerMW', 'Inverters and AC works', '₹ cr/MW', 0, 10], ['bessCrPerMWh', 'Battery cost', '₹ cr/MWh', 0, 10],
  ['slopePct', 'Average slope', '%', 0, 60], ['landLakhPerAcre', 'Land lease a year', '₹ lakh/acre', 0, 20], ['omLakhPerMWp', 'Operations a year', '₹ lakh/MWp', 0, 50],
  ['debt', 'Debt share', '%', 0, 90], ['rate', 'Interest rate', '%', 1, 25], ['tenor', 'Loan length', 'years', 5, 22], ['hurdle', 'Equity return you need', '%', 2, 40]];
const LIMITS = { acMW: [0.1, 3000], tariff: [0.5, 20], bessMW: [0, 3000], bessHours: [0.5, 8] };
const PCT = new Set(['otherLoss', 'debt', 'rate', 'hurdle']);
ADV.forEach(([k, , , lo, hi]) => { LIMITS[k] = PCT.has(k) ? [lo / 100, hi / 100] : [lo, hi]; });
const NUM = ['acMW', 'tariff', 'bessMW', 'bessHours', ...ADV.map((a) => a[0])];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

let p = { ...S.DEFAULTS, delayMonths: 0 }, site, wx, clim, last, checks, wxKey = '', busy = false, token = 0, lineFor = '', slopeFor = '', checkFor = '', dustFor = '', dust = null;
let route = { ...RT.ROUTE_DEFAULTS }, RD, where, rdP, dsP;
// Loaded once and kept; a failed load is retried on the next run.
const riskData = () => (rdP ??= getJSON('data/india-risk.json').catch((e) => { rdP = null; throw e; }));
const districts = () => (dsP ??= getJSON('data/india-districts.json').catch((e) => { dsP = null; throw e; }));
const ROUTE_OPTS = { buyer: ['central', 'state'], stage: Object.keys(RT.STAGES), grid: Object.keys(RT.GRIDS), target: [12, 18, 24, 36, 48] };
const at = (m) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + Math.round(m)); return d; };
const mon = (m) => at(m).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
const saved = () => { try { return JSON.parse(localStorage.getItem('niriksh.solar.sites') || '[]'); } catch { return []; } };
const keep = (v) => { try { localStorage.setItem('niriksh.solar.sites', JSON.stringify(v)); } catch { /* private mode */ } };
const status = (t, err) => { $('#status').textContent = t; $('#status').classList.toggle('err', !!err); };
const siteKey = () => `${site.lat.toFixed(5)},${site.lon.toFixed(5)}`;
const irrT = (v) => (v <= -0.5 ? 'loss' : (v * 100).toFixed(1) + '%');

// ---------- form ----------
$('#adv').innerHTML = ADV.map(([k, t, u]) => `<div class="field"><label for="${k}">${t}</label><div class="unit"><input id="${k}" type="number" step="any"><span>${u}</span></div></div>`).join('');
const shown = (k) => (PCT.has(k) ? +(p[k] * 100).toFixed(2) : p[k]);
function labels() {
  document.querySelectorAll('#mount button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === p.mount));
  document.querySelectorAll('#buyer button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === route.buyer));
  $('#buyerNote').textContent = route.buyer === 'central' ? 'SECI, NTPC, NHPC or SJVN signs with you, then sells on to states.' : 'You sign directly with this state’s distributor.';
  $('#stage').options[1].disabled = route.buyer === 'state'; if (route.buyer === 'state' && route.stage === 'loa') { route.stage = 'bid'; }
}
function fill() { for (const k of NUM) $('#' + k).value = shown(k); $('#stage').value = route.stage; $('#gridSt').value = route.grid; $('#target').value = route.target; labels(); document.dispatchEvent(new Event('niriksh:filled')); }
function collect() {
  for (const k of NUM) {
    const el = $('#' + k), v = parseFloat(el.value) / (PCT.has(k) ? 100 : 1), [lo, hi] = LIMITS[k], bad = !(v >= lo - 1e-9 && v <= hi + 1e-9);
    el.setAttribute('aria-invalid', bad);
    if (bad) {
      el.closest('details')?.setAttribute('open', ''); el.focus(); const f = PCT.has(k) ? 100 : 1;
      const e = new Error(`${el.closest('.field').querySelector('label').textContent}: enter a number from ${fmt(lo * f, lo * f % 1 ? 1 : 0)} to ${fmt(hi * f, hi * f % 1 ? 1 : 0)}.`); e.input = true; throw e;
    }
    p[k] = v;
  }
  route.stage = $('#stage').value; route.grid = $('#gridSt').value; route.target = +$('#target').value;
}

// ---------- map ----------
const map = L.map('map');
const wide = matchMedia('(min-width:1181px)');
const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' });
const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' });
const plot = L.polygon([], { color: '#f7a823', weight: 3, fillOpacity: 0.18 }), gridL = L.layerGroup();
const inIndia = (la, lo) => la > 6 && la < 37.5 && lo > 68 && lo < 97.6;
let drawing = null;
const defaultPlot = (la, lo) => C.squareAround(la, lo, S.landAcres(p) / 2.471);
function setSite(lat, lon, name, poly) {
  site = { name: name || `${lat.toFixed(3)}, ${lon.toFixed(3)}`, lat, lon, poly: poly || defaultPlot(lat, lon), drawn: !!poly };
  // Never carry one site's measured slope or line length to another.
  if (slopeFor && slopeFor !== siteKey()) { p.slopePct = S.DEFAULTS.slopePct; $('#slopePct').value = p.slopePct; }
  if (lineFor && lineFor !== siteKey()) { p.lineKm = S.DEFAULTS.lineKm; $('#lineKm').value = p.lineKm; }
  plot.setLatLngs(site.poly); gridL.clearLayers(); checks = null; $('#checks').innerHTML = ''; $('#checkNote').textContent = 'Checks run after the simulation.';
}
function drawGrid(s) {
  gridL.clearLayers(); if (!s) return;
  L.polyline([[site.lat, site.lon], [s.lat, s.lon]], { color: '#fff', weight: 2, dashArray: '6 6' }).addTo(gridL);
  L.circleMarker([s.lat, s.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#121614', fillOpacity: 1 }).bindTooltip(`${esc(s.name)}, ${s.kv} kV`).addTo(gridL);
}
map.on('click', ({ latlng: { lat, lng } }) => {
  if (drawing) { drawing.pts.push([lat, lng]); drawing.line.setLatLngs(drawing.pts); $('#draw').textContent = drawing.pts.length < 3 ? `Click corner ${drawing.pts.length + 1}` : 'Finish the plot'; return; }
  if (!inIndia(lat, lng)) return status('Pick a place in India.', true);
  setSite(lat, lng); go();
});
$('#draw').onclick = () => {
  if (!drawing) {
    drawing = { pts: [], line: L.polygon([], { color: '#f7a823', dashArray: '6 5' }).addTo(map) }; $('#draw').textContent = 'Click corner 1';
    map.getContainer().style.cursor = 'crosshair'; $('#map').scrollIntoView({ block: 'nearest' }); return status('Click each corner of the plot on the map, then press Finish the plot.');
  }
  const { pts, line } = drawing; line.remove(); drawing = null; $('#draw').textContent = 'Draw the plot boundary'; map.getContainer().style.cursor = '';
  if (pts.length < 3) return status('A plot needs at least three corners.', true);
  const [la, lo] = C.centre(pts), ha = C.polyArea(pts);
  if (!inIndia(la, lo)) return status('Pick a place in India.', true);
  if (ha > 8000 || ha < 1) return status(`That plot is ${fmt(ha, ha < 1 ? 2 : 0)} hectares. Draw one between 1 and 8,000 hectares.`, true);
  const mw = ha * 2.471 / S.landAcres({ ...p, acMW: 1 }); $('#acMW').value = mw >= 10 ? Math.round(mw) : Math.max(0.1, +mw.toFixed(1));
  setSite(la, lo, null, pts); go();
};
async function find() {
  const q = $('#q').value.trim(), m = q.match(/^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/), ul = $('#hits'); ul.hidden = true; if (!q) return;
  if (m) { const la = +m[1], lo = +m[2]; if (!inIndia(la, lo)) return status('Those coordinates are outside India. Enter latitude, then longitude.', true); setSite(la, lo); map.setView([la, lo], 13); return go(); }
  status('Searching…');
  try {
    const r = await getJSON(`https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=in&q=${encodeURIComponent(q)}`);
    if (!r.length) return status(`No place called “${q}” found. Try the district name or coordinates.`, true);
    status('Choose the right place from the list.'); ul.innerHTML = r.map((h, i) => `<li><button type="button" data-i="${i}">${esc(h.display_name)}</button></li>`).join(''); ul.hidden = false;
    ul.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; const h = r[b.dataset.i]; ul.hidden = true; setSite(+h.lat, +h.lon, h.display_name.split(',').slice(0, 2).join(',')); map.setView([h.lat, h.lon], 13); go(); };
  } catch { status('Place search is not responding. Click the map or type coordinates.', true); }
}
$('#find').onclick = find; $('#q').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } };

// ---------- run ----------
async function weather() {
  const key = `${site.lat.toFixed(2)},${site.lon.toFixed(2)}`; if (key === wxKey) return;
  if (key === '27.53,71.91') { const d = await getJSON('data/sample-weather.json'); wx = d.wx; clim = d.clim; wxKey = key; return; }
  const B = 'https://power.larc.nasa.gov/api/temporal', q = `community=RE&longitude=${site.lon.toFixed(3)}&latitude=${site.lat.toFixed(3)}&format=JSON`;
  status('Getting 25 years of sunlight records from NASA…');
  const c = S.climatology(await getJSON(`${B}/monthly/point?parameters=ALLSKY_SFC_SW_DWN&${q}&start=2001&end=2025`));
  status(`Getting hourly weather for ${c.typical}, the most typical year here…`);
  const w = S.parsePower(await getJSON(`${B}/hourly/point?parameters=ALLSKY_SFC_SW_DWN,ALLSKY_SFC_SW_DIFF,T2M,WS10M,PRECTOTCORR&${q}&start=${c.typical}0101&end=${c.typical}1231&time-standard=UTC`, { timeout: 90000 }));
  wx = S.scaleToClimate(w, c); clim = c; wxKey = key;
}
/** Dust at the site from CAMS, two recent years; null if the service does not answer. */
async function siteDust() {
  const key = siteKey(); if (dustFor === key) return dust;
  try { dust = S.dustRate(await getJSON(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${site.lat.toFixed(2)}&longitude=${site.lon.toFixed(2)}&hourly=pm10,pm2_5&start_date=2023-01-01&end_date=2024-12-31`, { timeout: 30000 })); }
  catch { dust = null; }
  dustFor = key; return dust;
}
async function go() {
  token++; if (busy) return;
  busy = true; $('#run').disabled = true; let mine;
  do {
    mine = token;
    try {
      collect(); if (!site.drawn) { site.poly = defaultPlot(site.lat, site.lon); plot.setLatLngs(site.poly); }
      const slope = checks || checkFor === polyKey() ? null : new Promise((ok) => { runChecks(ok); });
      await weather(); if (slope) { status('Measuring the slope…'); await Promise.race([slope, new Promise((r) => setTimeout(r, 6000))]); } if (mine !== token) continue;
      let note = '';
      try {
        const s = (await C.nearestSubs(site.lat, site.lon))[0]; drawGrid(s);
        if (s && lineFor !== siteKey()) { p.lineKm = +(s.d * 1.25).toFixed(1); $('#lineKm').value = p.lineKm; note = ` Line set to ${p.lineKm} km, the mapped distance to the nearest substation plus 25%.`; }
        lineFor = siteKey();
      } catch { /* keep the typed distance */ }
      if (dustFor !== siteKey()) {
        status('Reading dust records for the site…'); const d = await siteDust();
        if (d) { p.soilRate = d.rate; $('#soilRate').value = d.rate; note += ` Dust loss set to ${d.rate}% a dry day from CAMS dust records here.`; }
      }
      wx.dust = dust?.shape || null;
      status('Reading the state’s record on buyers, grid access and payment…');
      RD = await riskData(); if (where?.k !== siteKey()) { const k = siteKey(); let w = null; try { w = RT.locate(await districts(), site.lat, site.lon); } catch { /* run without a district */ } where = { k, ...(w || { state: '', district: '' }) }; }
      if (mine !== token) continue;
      status('Running 1,000 possible futures…'); await new Promise((r) => setTimeout(r, 30));
      simulate(); render(); status('Done.' + note);
    } catch (e) { console.error(e); status(e.input ? e.message : !RD && wxKey ? 'The state risk data did not load. Check your connection and press Run again.' : 'The weather data did not load. Check your connection and press Run again.', true); }
  } while (mine !== token);
  busy = false; $('#run').disabled = false;
}
function simulate() {
  const prof = RT.profile(RD, where.state); p.curtail = prof.z.curtail.median; p.delayMonths = 0;
  const cache = S.dcPerKwp(wx, site.lat, site.lon, p), sim = S.simulate(wx, site.lat, site.lon, p, cache);
  const k = S.risk(p, sim, clim.iav, 1000, { sample: RT.sampler(RD, prof, route), terms: RT.terms }), typ = RT.typical(RD, prof, route);
  last = { p: { ...p }, route: { ...route }, where: { ...where }, prof, typ, cache, site: { ...site }, sim, risk: k, tl: RT.timeline(k.futures, route.target), rc: RT.routeCosts(p, sim, typ, RD.buyer.dueDays),
    costs: S.siteCosts(wx, site.lat, site.lon, p, cache), flow: S.cashflow(p, sim, p.tariff, RT.terms(typ, sim)), capex: S.capex(p) };
}

// ---------- results ----------
function render() {
  const { sim, risk: r, costs, capex, tl } = last, gwh = (v) => fmt(v / 1000, v < 1e5 ? 1 : 0), ok = r.pHurdle, hp = +(p.hurdle * 100).toFixed(1), T = `At ₹${p.tariff.toFixed(2)}, `;
  const head = T + (ok >= 0.8 ? 'this plant very likely pays' : ok >= 0.5 ? 'this plant probably pays, with a thin margin' : ok >= 0.2 ? 'the odds are against this plant' : 'this plant does not pay');
  $('#verdict').innerHTML = `<p class="mute">${esc(site.name)}, ${fmt(p.acMW, p.acMW % 1 ? 1 : 0)} MW</p><h2>${head}</h2>
  <p class="lede" style="font-size:1rem">It earns your ${hp}% return in ${Math.round(ok * 100)} of 100 simulated futures, counting the state’s grid, curtailment and payment record. To be safe in 90 of 100, bid no lower than <b>₹${(Math.ceil(r.bid.p90 * 100) / 100).toFixed(2)}</b> a unit.</p>
  <p class="when1"><b>${Math.round(tl.pBy * 100)} in 100</b> futures sell full output within ${route.target} months.${last.route.buyer === 'central' && (route.stage === 'bid' || route.stage === 'loa') ? ` A buyer signs within a year in ${Math.round(tl.pPsa12 * 100)}.` : ''} <a href="#routeSec">Why</a></p><div class="odds" aria-hidden="true">${Array.from({ length: 50 }, (_, i) => `<i${i < Math.round(ok * 50) ? ' class="on"' : ''}></i>`).join('')}</div><p class="small mute" aria-hidden="true">Futures where your tariff is enough</p>
  <dl class="stats"><div><dt>Break-even bid</dt><dd>₹${r.bid.p50.toFixed(2)} <small>50 in 100</small></dd></div><div><dt>Safe bid</dt><dd>₹${(Math.ceil(r.bid.p90 * 100) / 100).toFixed(2)} <small>90 in 100</small></dd></div>
  <div><dt>Likely equity return</dt><dd>${irrT(r.irr.p50)} <small>${irrT(r.irr.p10)} to ${irrT(r.irr.p90)}</small></dd></div><div><dt>Project cost</dt><dd>₹${fmt(capex.total, capex.total < 100 ? 1 : 0)} cr <small>₹${(capex.total / p.acMW).toFixed(2)} cr/MW</small></dd></div>
  <div><dt>Full output from</dt><dd>${mon(tl.p50)} <small>1 in 10 later than ${mon(tl.p90)}</small></dd></div>
  <div><dt>Average loan cover (DSCR)</dt><dd>${r.dscr.p50.toFixed(2)} <small>${r.dscr.p10.toFixed(2)} in a poor case</small></dd></div></dl>
  <div class="row noprint"><button class="btn" id="save" type="button">Add to comparison</button><a class="btn alt" href="#siteChecks">See site checks</a></div>`;
  $('#save').onclick = () => {
    const v = saved().filter((x) => x.name !== site.name);
    v.push({ name: site.name, mw: p.acMW, cuf: sim.cuf, p50: r.bid.p50, p90: r.bid.p90, irr: r.irr.p50, state: where.state, onTime: tl.pBy, target: route.target, flags: checks ? C.judge(checks).filter((c) => c.level === 'bad').map((c) => c.name) : null, url: link() });
    keep(v.slice(-8)); compare(); $('#compare').scrollIntoView();
  };
  // ---- try another bid: moves over the futures already run, no new simulation
  const safe = Math.ceil(r.bid.p90 * 100) / 100, D = dots($('#dots'), $('#axis'), r.req, safe), B = $('#bid');
  $('#histNote').textContent = `Each dot is one possible 25 years here, with its own sunlight, cost overrun, wait for the grid, curtailment, payment delay and upkeep. Green dots earn ${hp}% at your bid.`;
  B.min = Math.min(D.lo, p.tariff).toFixed(2); B.max = Math.max(D.hi, p.tariff).toFixed(2); B.value = p.tariff; document.dispatchEvent(new Event('niriksh:filled'));
  const bid = () => { const v = +B.value, n = D.set(v); $('#bidV').textContent = `₹${v.toFixed(2)}`; $('#bidT').textContent = `${n >= 90 ? 'Safe. ' : n >= 60 ? 'Likely, but not safe. ' : n >= 45 ? 'A coin toss. ' : n >= 20 ? 'The odds are against you. ' : 'Avoid. '}It works in ${n} of 100 futures.`; $('#bidS').textContent = `To be safe in 90 of 100, bid at least ₹${safe.toFixed(2)} a unit.`; $('#useBid').disabled = Math.abs(v - p.tariff) < 0.005; };
  B.oninput = bid; bid(); $('#useBid').onclick = () => { $('#tariff').value = (+B.value).toFixed(2); go(); };
  heat($('#heat'), sim.hourly, sim.tz, (v) => `${fmt(v, p.acMW < 20 ? 2 : 0)} MW`); $('#mon').innerHTML = MONTHS.map((m, i) => (innerWidth < 520 && i % 2 ? '' : `<span>${m}</span>`)).join('');
  const bars = [...costs.items.filter((i) => i.name !== 'Waiting for the grid'), ...last.rc.filter((i) => i.kind !== 'curtail')].filter((i) => i.paise > 0.05).sort((a, b) => b.paise - a.paise);
  hbars($('#costs'), bars.map((i) => ({ name: i.name, v: i.paise, text: `${i.paise.toFixed(1)} paise` })), '#e07b0a');
  columns($('#monthly'), { labels: MONTHS, series: [{ name: 'Energy', color: '#f7a823', data: sim.monthly.map((v) => v / 1000) }], unit: 'GWh', dec: p.acMW < 20 ? 2 : 1, every: innerWidth < 520 ? 2 : 1, label: 'Energy by month' });
  const ser = [{ name: 'Sent to the grid', color: '#f7a823', data: sim.profile }, { name: p.bessMW ? 'Refused or stored' : 'Refused by the grid', color: '#6d7a72', data: sim.profBase.map((v, i) => Math.max(0, v - sim.profile[i])) }];
  if (p.bessMW) ser.push({ name: 'From the battery', color: '#6fb4ff', data: sim.profBess });
  columns($('#day'), { labels: sim.profile.map((_, i) => `${i}:00`), series: ser, unit: 'MW', every: 4, dec: 1, label: 'Average output by hour' });
  $('#dayL').innerHTML = ser.map((s) => `<span><i style="background:${s.color}"></i>${s.name}</span>`).join('');
  $('#energy').innerHTML = [['Likely year (P50)', gwh(r.energy.p50), 'GWh', ''], ['Poor year (P90, one year)', gwh(r.energy.p90), 'GWh', '9 in 10 futures do better in a single year'], ['Poor decade (P90, ten years)', gwh(r.energy.p90x10), 'GWh', 'Ten-year average; lenders size debt on this'], ['Capacity use (CUF)', `${(sim.cuf * 100).toFixed(1)}%`, '', 'Of AC size'], ['Sunlight', fmt(clim.mean), 'kWh/m²', `A year, ±${(clim.iav * 100).toFixed(1)}%`], ['Lost to heat', `${(sim.heat * 100).toFixed(1)}%`, '', ''], ['Lost to dust', `${(sim.soiling * 100).toFixed(1)}%`, '', ''], ['Lost to clipping', `${(sim.clip * 100).toFixed(1)}%`, '', 'Power above the inverter limit'], ['Land needed', fmt(S.landAcres(p)), 'acres', '']].map(([t, v, u, n]) => `<div><dd>${v}${u ? ` <small>${u}</small>` : ''}</dd><dt>${t}${n ? `<span class="s">${n}</span>` : ''}</dt></div>`).join('');
  $('#optOut').innerHTML = ''; compare(); renderRoute(); states(); history.replaceState(null, '', link());
}

// ---------- buyer, grid and payment ----------
const TAG = { measured: 'Measured', derived: 'Derived from reports', assumed: 'Assumed', rule: 'Rule' };
const W = { good: 'Clear', warn: 'Look closer', bad: 'Possible blocker', na: 'No data' };
const NALIYA = [23.25, 68.83]; // Kutch Bustard Sanctuary, Naliya: centre of Gujarat's priority area
function renderRoute() {
  const { prof, typ, tl, where: wh, route: rt, risk: r } = last, D = RD, z = prof.z, src = (k) => `<a href="${esc(D.sources[k].url)}" rel="noopener" target="_blank">${esc(D.sources[k].title.split(',')[0])}</a>`;
  const early = rt.stage === 'bid' || rt.stage === 'loa', central = rt.buyer === 'central', place = wh.state ? `${wh.district ? wh.district + ', ' : ''}${wh.state}` : 'This site', P = (v) => Math.round(v * 100);
  $('#routeNote').textContent = `${place}. The state’s public record on buyers, grid access, curtailment and payment, run through the same 1,000 futures. Each card says whether its numbers are measured, derived from reports or assumed.`;
  // the path to full output: typical months for each step
  const steps = [['Buyer signs', typ.psa], ['Build', rt.stage === 'built' ? 0 : (D.build.lo + D.build.hi) / 2], ['Wait for firm grid access', typ.grid]].filter((s) => s[1] > 0.05), tot = Math.max(rt.target, steps.reduce((a, s) => a + s[1], 0)) * 1.1;
  $('#when').innerHTML = `<dl class="num3"><div><dd>${P(tl.pBy)} <small>in 100</small></dd><dt>Futures selling full output within ${rt.target} months, by ${mon(rt.target)}</dt></div><div><dd>${mon(tl.p50)}</dd><dt>Most likely start of full output<span class="s">Half the futures are earlier</span></dt></div><div><dd>${tl.p90 > 120 ? 'After ' + mon(120) : mon(tl.p90)}</dd><dt>1 in 10 futures start later than this</dt></div><div><dd>${P(r.pHurdle)} <small>in 100</small></dd><dt>Futures earning your ${+(last.p.hurdle * 100).toFixed(1)}% at ₹${last.p.tariff.toFixed(2)}, with these risks</dt></div></dl>
  <figure class="path"><figcaption class="small mute">Typical path from today, in months</figcaption><div class="track">${steps.map(([n, m], i) => `<span class="ph s${i}" style="width:${m / tot * 100}%"><b>${esc(n)}</b><em>${Math.round(m)} mo</em></span>`).join('')}<i class="goal" style="left:${Math.min(100, rt.target / tot * 100)}%"><span>${rt.target} months</span></i></div></figure>`;
  const rows = [], add = (name, level, tag, finding, next, sources) => rows.push({ name, level, tag, finding, next, sources });
  // Buyer
  if (central && early) add('Buyer', tl.pPsa12 < 0.25 ? 'bad' : tl.pPsa12 < 0.6 ? 'warn' : 'good', 'derived',
    `Central agencies signed buyers for 24.9 GW of awards since April 2023, while 43.9 GW still waited in September 2025. At that pace a buyer signs within a year in ${P(tl.pPsa12)} of 100 futures. After 12 months unsigned, the award can be cancelled.`,
    'Before you bid, ask the agency which states have already agreed to buy. Agencies now say they will line up buyers before tendering, which may shorten this wait.', ['psa', 'icra2']);
  else if (central) add('Buyer', 'good', 'rule', 'Your contract is signed. The central agency pays you, backed by a payment security fund, whatever the buying state’s own record.', 'Keep the letter of credit and payment security clauses current.', ['ir14']);
  else add('Buyer', 'na', 'assumed', 'With a state tender you sign directly with the distributor, so there is no wait for a second buyer. We have no record of how long state contracts take to sign, so this is not counted.', 'Ask the state agency how long its last tender took from award to signed contract.', []);
  // Grid access
  if (rt.grid === 'ready') add('Grid access', 'good', 'rule', 'Firm access on a working line: the plant can sell from day one.', 'Confirm the line’s spare capacity in writing before you build more.', []);
  else add('Grid access', 'warn', 'derived',
    `${z.lateNote} Waiting plants sell on temporary access and lose ${P(z.tgna[0])} to ${P(z.tgna[1])}% of their output. Typical wait here: ${Math.round(typ.grid)} months.`,
    'Ask the transmission utility for the commissioning date of every line your substation needs. Missing your own milestones can cost the connection: 17 GW was revoked in 2025.', ['ember', 'icra', 'revoke']);
  // Curtailment
  const cP = (v) => (v * 100).toFixed(1) + '%', cut = r.futures.map((f) => f.curtail).sort((a, b) => a - b);
  add('Curtailment', prof.zone === 'hot' ? 'warn' : 'good', prof.zone === 'hot' ? 'derived' : 'assumed',
    `${z.curtailNote} Here: ${cP(cut[500])} in a typical year, ${cP(cut[900])} in 1 year in 10.`,
    prof.zone === 'hot' ? 'Price a battery: storing midday power avoids most curtailment.' : 'Ask the state load dispatch centre for its curtailment log near your substation.', ['jmk', 'crisil', 'ember']);
  // Payment
  const days = prof.pay[2], grades = prof.utils.map(([u, g]) => `${u} ${g}`).join(', ');
  if (!wh.state || !prof.known) add('Payment', 'na', 'assumed', `No rating for ${wh.state || 'this place'}. We use the all-India average of ${days} days to pay generators.`, 'Ask the distributor for its payment record.', ['ir14']);
  else add('Payment', central ? 'good' : days <= 60 ? 'good' : days <= 120 ? 'warn' : 'bad', 'measured',
    `${wh.state}’s distributors took ${days} days on average to pay for power in 2024-25, after ${prof.pay[1]} and ${prof.pay[0]} in the two years before. Bills are due in 45. Grades: ${grades}.${central ? ' You are paid by the central agency, so this matters only if the state stops paying the agency.' : ''}`,
    central ? 'Check which states your agency’s buyers are.' : `Each month of delay costs you interest on a month of revenue. We count ${Math.round(Math.max(0, typ.pay - 45))} days of it, and no late-payment surcharge.`, ['ir14']);
  // Great Indian Bustard
  const gib = D.gib.districts[wh.district], nearNaliya = C.km(site.lat, site.lon, ...NALIYA) < 40;
  if (gib === 'Rajasthan' || (gib === 'Gujarat' && nearNaliya)) add('Great Indian Bustard', last.p.acMW > 2 ? 'bad' : 'warn', 'rule', `${D.gib.note} This site is in ${wh.district}.`, 'Ask the state forest department, in writing, whether the plot is inside the priority area before you pay for land.', ['gib']);
  else if (wh.state === 'Rajasthan' || wh.state === 'Gujarat') add('Great Indian Bustard', 'good', 'rule', `Outside the districts that hold the bustard priority areas${gib ? ' and over 40 km from the Naliya grasslands' : ''}. New lines near those areas may still need rerouting.`, 'Check the route of the line to the substation too.', ['gib']);
  // ISTS waiver
  if (central) { const sh = RT.istsShare(D, at(tl.p50)); add('Transmission charges', sh >= 0.75 ? 'warn' : 'good', 'rule', `Plants starting after June 2025 lose part of the inter-state transmission charge waiver, and after June 2028 all of it. Starting around ${mon(tl.p50)}, your buyer pays ${P(sh)}% of those charges, which raises the delivered price states weigh before signing.`, 'Starting earlier keeps more of the waiver.', ['ists']); }
  $('#risks').innerHTML = rows.map((x) => `<li class="${x.level}"><span class="flag ${x.level}">${W[x.level]}</span><h3>${x.name}</h3><p>${esc(x.finding)}</p><p class="nx"><b>Next:</b> ${esc(x.next)}</p><p class="tag"><span>${TAG[x.tag]}</span>${x.sources.map(src).join(' · ')}</p></li>`).join('');
  $('#routeSrc').innerHTML = `Not counted yet: land acquisition time, state approvals, changes in law, and winning the bid itself. District from simplified borders${wh.near ? ', and this site sits near a border, so check it' : ''}. <a href="method.html#route">How these numbers were built and tested</a>`;
}
let stateRun = 0;
async function states() {
  const me = ++stateRun, L = last, list = [...new Set([...(L.where.state && !RD.compare.includes(L.where.state) ? [L.where.state] : []), ...RD.compare])], out = [];
  $('#stateT').innerHTML = '<p class="status">Comparing states…</p>';
  for (const st of list) {
    await new Promise((r) => setTimeout(r, 0)); if (me !== stateRun) return;
    const pr = RT.profile(RD, st), q = { ...L.p, curtail: pr.z.curtail.median }, sim = S.simulate(wx, L.site.lat, L.site.lon, q, L.cache), o = { st, cut: pr.z.curtail.median, pay: pr.pay[2], grades: pr.utils.map((u) => u[1]).join(' ') };
    for (const buyer of ['central', 'state']) {
      const rt = { ...L.route, buyer, stage: buyer === 'state' && L.route.stage === 'loa' ? 'bid' : L.route.stage }, k = S.risk(q, sim, clim.iav, 300, { sample: RT.sampler(RD, pr, rt), terms: RT.terms });
      o[buyer] = Math.ceil(k.bid.p90 * 100) / 100; if (buyer === L.route.buyer) o.on = RT.timeline(k.futures, L.route.target).pBy;
    }
    out.push(o);
  }
  const by = L.route.buyer, other = by === 'central' ? 'state' : 'central', NAME = { central: 'central tender', state: 'state distributor' };
  out.sort((a, b) => a[by] - b[by]); const lo = out[0][by], hi = out[out.length - 1][by];
  $('#stateT').innerHTML = `<div class="scroll"><table class="sttab" style="min-width:900px"><thead><tr><th>State</th><th>Safe bid, ${NAME[by]}</th><th class="r">Safe bid, ${NAME[other]}</th><th class="r">Full output within ${L.route.target} months</th><th class="r">Typical curtailment</th><th class="r">Days to pay generators</th><th>Distributor grades</th></tr></thead><tbody>${out.map((o) => `<tr${o.st === L.where.state ? ' class="me"' : ''}><td><b>${esc(o.st)}</b>${o.st === L.where.state ? ' <span class="small mute">this site</span>' : ''}</td><td><div class="sb"><i style="width:${hi > lo ? 8 + (o[by] - lo) / (hi - lo) * 92 : 50}%"></i><span>₹${o[by].toFixed(2)}</span></div></td><td class="r">₹${o[other].toFixed(2)}</td><td class="r">${Math.round(o.on * 100)} in 100</td><td class="r">${(o.cut * 100).toFixed(1)}%</td><td class="r">${o.pay}</td><td>${esc(o.grades)}</td></tr>`).join('')}</tbody></table></div>
  <p class="small mute" style="margin-top:14px">Every state runs on the same 300 futures, so the gaps come from the state’s record alone. A central agency pays you itself, so the state’s payment record changes only the state distributor column.</p>`;
}
const polyKey = () => siteKey() + JSON.stringify(site.poly);
async function runChecks(onSlope) {
  const key = polyKey(), here = siteKey(); checkFor = key; let told = false; $('#checkNote').textContent = 'Reading slope, land cover, water history and grid data for this plot…'; $('#checks').innerHTML = '';
  const W = { good: 'Clear', warn: 'Look closer', bad: 'Possible blocker', na: 'Not checked', wait: 'Checking' };
  const table = (rows) => { $('#checks').innerHTML = rows.map((r) => `<li class="${r.level}"><span class="flag ${r.level === 'wait' ? 'na' : r.level}">${W[r.level]}</span><h3>${r.name}</h3><p>${esc(r.finding)}</p>${r.next ? `<p class="nx"><b>Next:</b> ${esc(r.next)}</p>` : ''}</li>`).join(''); };
  table(C.judge({}));
  const c = await C.runChecks(site.poly, (part) => {
    if (key !== polyKey()) { onSlope?.(); return; }
    table(C.judge(part)); if (told || part.terrain === undefined) return; told = true;
    // The measured slope replaces the assumed one, once per site, before the first result when it arrives in time.
    if (part.terrain && slopeFor !== here) {
      slopeFor = here; const before = p.slopePct; p.slopePct = +part.terrain.mean.toFixed(1); $('#slopePct').value = p.slopePct;
      if (!busy && last && where?.k === here && Math.abs(Math.max(p.slopePct, 2) - Math.max(before, 2)) > 0.2) { simulate(); render(); status(`Result updated: the measured slope is ${p.slopePct}%, which adds earthwork.`); }
    }
    onSlope?.();
  }); if (key !== polyKey()) return; checks = c; checkFor = '';
  const v = saved(), mineSaved = v.find((x) => x.name === site.name && x.flags == null); if (mineSaved) { mineSaved.flags = C.judge(c).filter((r) => r.level === 'bad').map((r) => r.name); keep(v); compare(); }
  const rows = C.judge(c), bad = rows.filter((r) => r.level === 'bad'), na = rows.filter((r) => r.level === 'na').length;
  $('#checkNote').textContent = (bad.length ? `${bad.length} possible blocker${bad.length > 1 ? 's' : ''}: ${bad.map((b) => b.name.toLowerCase()).join(', ')}. A good return cannot offset a blocker.` : na ? 'No blocker in the checks that finished.' : 'No blocker found.') + (na ? ` ${na} check${na > 1 ? 's' : ''} did not complete.` : '') + (site.drawn ? '' : ' Checked on a square plot of the size this plant needs. Draw the real boundary for a better answer.');
  table(rows);
}
$('#recheck').onclick = () => runChecks();
$('#opt').onclick = async () => {
  if (!last) return; $('#opt').disabled = true; $('#optOut').innerHTML = '<p class="status">Testing designs…</p>'; await new Promise((r) => setTimeout(r, 40));
  const o = S.optimise(wx, site.lat, site.lon, p), b = o.best, save = (last.costs.ref - b.tariff) * 100; $('#opt').disabled = false;
  if (save < 0.3) { $('#optOut').innerHTML = '<p><b>Your design is already within 0.3 paise of the best one tested.</b></p>'; return; }
  const desc = `${b.mount === 'tracker' ? 'Single-axis tracker' : `Fixed tilt at ${b.tilt}°`}, DC to AC ratio ${b.dcac}, ${b.cleanDays ? `cleaning every ${b.cleanDays} days` : 'no manual cleaning'}`;
  $('#optOut').innerHTML = `<h3>${desc}</h3><p style="margin:6px 0 14px">Of ${o.rows.length} designs tested, this one needs the lowest tariff: <b>${save.toFixed(1)} paise</b> a unit less than yours, or about ₹${fmt(save / 100 * last.sim.energy / 1e4, 1)} crore a year at this output.</p><button class="btn" id="apply" type="button">Use this design</button>`;
  $('#apply').onclick = () => { Object.assign(p, { mount: b.mount, tilt: b.tilt, dcac: b.dcac, cleanDays: b.cleanDays }); fill(); go(); $('#verdict').scrollIntoView(); };
};
function compare() {
  const v = saved().sort((a, b) => a.p90 - b.p90);
  if (!v.length) { $('#cmp').innerHTML = '<div class="note row" style="justify-content:space-between;padding:24px 28px"><p>No sites saved yet.</p><button class="btn sm noprint" type="button" id="save2">Add this site</button></div>'; $('#save2').onclick = () => $('#save')?.click(); return; }
  $('#cmp').innerHTML = `<p class="mute" style="margin-bottom:8px">Cheapest safe bid first.</p><div class="scroll"><table style="min-width:860px"><thead><tr><th>Site</th><th class="r">MW</th><th class="r">CUF</th><th class="r">Break-even bid</th><th class="r">Safe bid</th><th class="r">Likely return</th><th class="r">Full output on time</th><th>Possible blockers</th><th></th></tr></thead><tbody>${v.map((s, i) => `<tr><td><a href="${esc(s.url)}"><b>${esc(s.name)}</b></a>${s.state ? `<span class="small mute" style="display:block">${esc(s.state)}</span>` : ''}</td><td class="r">${fmt(s.mw)}</td><td class="r">${(s.cuf * 100).toFixed(1)}%</td><td class="r">₹${s.p50.toFixed(2)}</td><td class="r">₹${s.p90.toFixed(2)}</td><td class="r">${irrT(s.irr)}</td><td class="r">${s.onTime == null ? '–' : `${Math.round(s.onTime * 100)} in 100 <span class="small mute">by ${s.target} mo</span>`}</td><td>${s.flags == null ? 'Not checked' : s.flags.length ? esc(s.flags.join(', ')) : 'None found'}</td><td><button class="btn alt sm noprint" data-del="${i}" type="button" aria-label="Remove ${esc(s.name)}">Remove</button></td></tr>`).join('')}</tbody></table></div>`;
  $('#cmp').onclick = (e) => { const b = e.target.closest('[data-del]'); if (b) { v.splice(+b.dataset.del, 1); keep(v); compare(); } };
}

// ---------- share, print, export ----------
function link() {
  const q = new URLSearchParams({ lat: site.lat.toFixed(5), lon: site.lon.toFixed(5), n: site.name });
  for (const k of [...NUM, 'mount']) if (p[k] !== S.DEFAULTS[k]) q.set(k, p[k]);
  for (const k of Object.keys(ROUTE_OPTS)) if (route[k] !== RT.ROUTE_DEFAULTS[k]) q.set(k, route[k]);
  if (site.drawn) q.set('plot', site.poly.map((c) => c.map((v) => v.toFixed(4)).join(',')).join(';'));
  return 'solar.html?' + q;
}
$('#share').onclick = async () => {
  const u = new URL(link(), location.href).href, b = $('#share');
  try { await navigator.clipboard.writeText(u); b.textContent = 'Link copied'; setTimeout(() => { b.textContent = 'Copy link to this case'; }, 2000); } catch { prompt('Copy this link', u); }
};
$('#print').onclick = () => print();
$('#csv').onclick = () => {
  if (!last) return; const { flow, p: q, site: s, risk: r, tl, typ, where: wh, route: rt } = last;
  download('niriksh-solar-cashflow.csv', csv([['Site', s.name], ['State', wh.state], ['District', wh.district], ['Latitude', s.lat], ['Longitude', s.lon], ['Break-even bid, Rs per unit', r.bid.p50.toFixed(3)], ['Safe bid, Rs per unit', r.bid.p90.toFixed(3)],
    [`Chance of full output within ${rt.target} months`, tl.pBy.toFixed(3)], ['Most likely start of full output, months from today', tl.p50.toFixed(1)], ['Typical wait for firm grid access, months (in cash flow)', typ.grid.toFixed(1)], ['Output lost while waiting, share', typ.loss.toFixed(2)], ['Days the buyer takes to pay (in cash flow)', typ.pay.toFixed(0)],
    ...Object.entries(rt).map(([k, v]) => ['Route: ' + k, v]), ...Object.entries(q).map(([k, v]) => ['Input: ' + k, v]), [], ['Year', 'Energy, MWh', 'Project cash flow, Rs crore', 'Equity cash flow, Rs crore'], ...flow.equity.map((e, i) => [i, i ? flow.energy[i - 1].toFixed(0) : '', flow.project[i].toFixed(2), e.toFixed(2)])]));
};
$('#form').onsubmit = (e) => { e.preventDefault(); go(); };
$('#mount').onclick = (e) => { const b = e.target.closest('button'); if (b) { p.mount = b.dataset.v; labels(); go(); } };
$('#buyer').onclick = (e) => { const b = e.target.closest('button'); if (b) { route.buyer = b.dataset.v; labels(); fill(); go(); } };
for (const id of ['stage', 'gridSt', 'target']) $('#' + id).onchange = () => go();

// ---------- start: shared link or the bundled example ----------
const Q = new URLSearchParams(location.search), la = +Q.get('lat'), lo = +Q.get('lon');
for (const k of NUM) { const v = parseFloat(Q.get(k)), [a, b] = LIMITS[k]; if (v >= a && v <= b) p[k] = v; }
for (const [k, opts] of Object.entries(ROUTE_OPTS)) { const v = Q.get(k), m = opts.find((o) => String(o) === v); if (m !== undefined) route[k] = m; }
if (['tracker', 'fixed'].includes(Q.get('mount'))) p.mount = Q.get('mount');
fill();
if (Q.has('lat') && inIndia(la, lo)) {
  const pl = Q.get('plot')?.split(';').map((c) => c.split(',').map(Number)), good = pl?.length > 2 && pl.flat().every(Number.isFinite);
  setSite(la, lo, Q.get('n'), good ? pl : null); if (Q.has('lineKm')) lineFor = siteKey(); if (Q.has('slopePct')) slopeFor = siteKey();
} else setSite(27.53, 71.91, 'Bhadla, Rajasthan');
map.setView([site.lat, site.lon], 12); if (wide.matches) map.panBy([24, 0], { animate: false }); sat.addTo(map); plot.addTo(map); gridL.addTo(map);
L.control.layers({ Satellite: sat, Map: osm }, null, { position: 'topleft' }).addTo(map); L.control.scale({ imperial: false }).addTo(map);
const hash = location.hash; go().then(() => import('./site.js').then((m) => m.holdHash(hash)));
