import * as S from './solar-engine.js';
import * as C from './site-checks.js';
import { $, esc, fmt, getJSON, download, csv, columns, dots, heat, hbars } from './ui.js';

// key, label, unit, min, max
const ADV = [
  ['dcac', 'DC to AC ratio', '', 0.8, 2.2], ['tilt', 'Tilt (fixed mounting)', '°', 0, 60], ['gcr', 'Ground cover ratio', '', 0.15, 0.8], ['otherLoss', 'Wiring, mismatch, downtime', '%', 0, 30],
  ['soilRate', 'Dust loss per dry day', '% a day', 0, 3], ['cleanDays', 'Clean every (0 = never)', 'days', 0, 365], ['cleanCostPerMWp', 'Cost of one cleaning', '₹/MWp', 0, 1e6],
  ['lineKm', 'Line to substation', 'km', 0, 300], ['lineCrPerKm', 'Line cost', '₹ cr/km', 0, 20],
  ['dcCrPerMWp', 'Modules and DC works', '₹ cr/MWp', 0.5, 15], ['trackerCrPerMWp', 'Extra for trackers', '₹ cr/MWp', 0, 5], ['acCrPerMW', 'Inverters and AC works', '₹ cr/MW', 0, 10], ['bessCrPerMWh', 'Battery cost', '₹ cr/MWh', 0, 10],
  ['slopePct', 'Average slope', '%', 0, 60], ['landLakhPerAcre', 'Land lease a year', '₹ lakh/acre', 0, 20], ['omLakhPerMWp', 'Operations a year', '₹ lakh/MWp', 0, 50],
  ['debt', 'Debt share', '%', 0, 90], ['rate', 'Interest rate', '%', 1, 25], ['tenor', 'Loan length', 'years', 5, 22], ['hurdle', 'Equity return you need', '%', 2, 40]];
const LIMITS = { acMW: [0.1, 3000], tariff: [0.5, 20], bessMW: [0, 3000], bessHours: [0.5, 8], curtail: [0, 0.4], delayMonths: [0, 24] };
const PCT = new Set(['otherLoss', 'debt', 'rate', 'hurdle']);
ADV.forEach(([k, , , lo, hi]) => { LIMITS[k] = PCT.has(k) ? [lo / 100, hi / 100] : [lo, hi]; });
const NUM = ['acMW', 'tariff', 'bessMW', 'bessHours', ...ADV.map((a) => a[0])];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

let p = { ...S.DEFAULTS }, site, wx, clim, last, checks, wxKey = '', busy = false, token = 0, lineFor = '', slopeFor = '', checkFor = '';
const saved = () => { try { return JSON.parse(localStorage.getItem('niriksh.solar.sites') || '[]'); } catch { return []; } };
const keep = (v) => { try { localStorage.setItem('niriksh.solar.sites', JSON.stringify(v)); } catch { /* private mode */ } };
const status = (t, err) => { $('#status').textContent = t; $('#status').classList.toggle('err', !!err); };
const siteKey = () => `${site.lat.toFixed(5)},${site.lon.toFixed(5)}`;
const irrT = (v) => (v <= -0.5 ? 'loss' : (v * 100).toFixed(1) + '%');

// ---------- form ----------
$('#adv').innerHTML = ADV.map(([k, t, u]) => `<div class="field"><label for="${k}">${t}</label><div class="unit"><input id="${k}" type="number" step="any"><span>${u}</span></div></div>`).join('');
const shown = (k) => (PCT.has(k) ? +(p[k] * 100).toFixed(2) : p[k]);
function labels() {
  $('#curtailO').textContent = $('#curtail').value + '%'; $('#delayO').textContent = $('#delayMonths').value + ' months';
  document.querySelectorAll('#mount button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === p.mount));
}
function fill() { for (const k of NUM) $('#' + k).value = shown(k); $('#curtail').value = p.curtail * 100; $('#delayMonths').value = p.delayMonths; labels(); document.dispatchEvent(new Event('niriksh:filled')); }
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
  p.curtail = $('#curtail').value / 100; p.delayMonths = +$('#delayMonths').value;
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
      status('Running 1,000 possible futures…'); await new Promise((r) => setTimeout(r, 30));
      simulate(); render(); status('Done.' + note);
    } catch (e) { console.error(e); status(e.input ? e.message : 'The weather data did not load. Check your connection and press Run again.', true); }
  } while (mine !== token);
  busy = false; $('#run').disabled = false;
}
function simulate() {
  const cache = S.dcPerKwp(wx, site.lat, site.lon, p), sim = S.simulate(wx, site.lat, site.lon, p, cache);
  last = { p: { ...p }, site: { ...site }, sim, risk: S.risk(p, sim, clim.iav, 1000), costs: S.siteCosts(wx, site.lat, site.lon, p, cache), flow: S.cashflow(p, sim, p.tariff), capex: S.capex(p) };
}

// ---------- results ----------
function render() {
  const { sim, risk: r, costs, capex } = last, gwh = (v) => fmt(v / 1000, v < 1e5 ? 1 : 0), ok = r.pHurdle, hp = +(p.hurdle * 100).toFixed(1), T = `At ₹${p.tariff.toFixed(2)}, `;
  const head = T + (ok >= 0.8 ? 'this plant very likely pays' : ok >= 0.5 ? 'this plant probably pays, with a thin margin' : ok >= 0.2 ? 'the odds are against this plant' : 'this plant does not pay');
  $('#verdict').innerHTML = `<p class="mute">${esc(site.name)}, ${fmt(p.acMW, p.acMW % 1 ? 1 : 0)} MW</p><h2>${head}</h2>
  <p class="lede" style="font-size:1rem">It earns your ${hp}% return in ${Math.round(ok * 100)} of 100 simulated futures. To be safe in 90 of 100, bid no lower than <b>₹${(Math.ceil(r.bid.p90 * 100) / 100).toFixed(2)}</b> a unit.</p><div class="odds" aria-hidden="true">${Array.from({ length: 50 }, (_, i) => `<i${i < Math.round(ok * 50) ? ' class="on"' : ''}></i>`).join('')}</div><p class="small mute" aria-hidden="true">Futures where your tariff is enough</p>
  <dl class="stats"><div><dt>Break-even bid</dt><dd>₹${r.bid.p50.toFixed(2)} <small>50 in 100</small></dd></div><div><dt>Safe bid</dt><dd>₹${(Math.ceil(r.bid.p90 * 100) / 100).toFixed(2)} <small>90 in 100</small></dd></div>
  <div><dt>Likely equity return</dt><dd>${irrT(r.irr.p50)} <small>${irrT(r.irr.p10)} to ${irrT(r.irr.p90)}</small></dd></div><div><dt>Project cost</dt><dd>₹${fmt(capex.total, capex.total < 100 ? 1 : 0)} cr <small>₹${(capex.total / p.acMW).toFixed(2)} cr/MW</small></dd></div>
  <div><dt>Average loan cover (DSCR)</dt><dd>${r.dscr.p50.toFixed(2)} <small>${r.dscr.p10.toFixed(2)} in a poor case</small></dd></div></dl>
  <div class="row noprint"><button class="btn" id="save" type="button">Add to comparison</button><a class="btn alt" href="#siteChecks">See site checks</a></div>`;
  $('#save').onclick = () => {
    const v = saved().filter((x) => x.name !== site.name);
    v.push({ name: site.name, mw: p.acMW, cuf: sim.cuf, p50: r.bid.p50, p90: r.bid.p90, irr: r.irr.p50, flags: checks ? C.judge(checks).filter((c) => c.level === 'bad').map((c) => c.name) : null, url: link() });
    keep(v.slice(-8)); compare(); $('#compare').scrollIntoView();
  };
  // ---- try another bid: moves over the futures already run, no new simulation
  const safe = Math.ceil(r.bid.p90 * 100) / 100, D = dots($('#dots'), $('#axis'), r.req, safe), B = $('#bid');
  $('#histNote').textContent = `Each dot is one possible 25 years here, with its own sunlight, cost overrun, grid delay, curtailment and upkeep. Green dots earn ${hp}% at your bid.`;
  B.min = Math.min(D.lo, p.tariff).toFixed(2); B.max = Math.max(D.hi, p.tariff).toFixed(2); B.value = p.tariff; document.dispatchEvent(new Event('niriksh:filled'));
  const bid = () => { const v = +B.value, n = D.set(v); $('#bidV').textContent = `₹${v.toFixed(2)}`; $('#bidT').textContent = `${n >= 90 ? 'Safe. ' : n >= 60 ? 'Likely, but not safe. ' : n >= 45 ? 'A coin toss. ' : n >= 20 ? 'The odds are against you. ' : 'Avoid. '}It works in ${n} of 100 futures.`; $('#bidS').textContent = `To be safe in 90 of 100, bid at least ₹${safe.toFixed(2)} a unit.`; $('#useBid').disabled = Math.abs(v - p.tariff) < 0.005; };
  B.oninput = bid; bid(); $('#useBid').onclick = () => { $('#tariff').value = (+B.value).toFixed(2); go(); };
  heat($('#heat'), sim.hourly, sim.tz, (v) => `${fmt(v, p.acMW < 20 ? 2 : 0)} MW`); $('#mon').innerHTML = MONTHS.map((m, i) => (innerWidth < 520 && i % 2 ? '' : `<span>${m}</span>`)).join('');
  hbars($('#costs'), costs.items.filter((i) => i.paise > 0.05).map((i) => ({ name: i.name, v: i.paise, text: `${i.paise.toFixed(1)} paise` })), '#e07b0a');
  columns($('#monthly'), { labels: MONTHS, series: [{ name: 'Energy', color: '#f7a823', data: sim.monthly.map((v) => v / 1000) }], unit: 'GWh', dec: p.acMW < 20 ? 2 : 1, every: innerWidth < 520 ? 2 : 1, label: 'Energy by month' });
  const ser = [{ name: 'Sent to the grid', color: '#f7a823', data: sim.profile }, { name: p.bessMW ? 'Refused or stored' : 'Refused by the grid', color: '#6d7a72', data: sim.profBase.map((v, i) => Math.max(0, v - sim.profile[i])) }];
  if (p.bessMW) ser.push({ name: 'From the battery', color: '#6fb4ff', data: sim.profBess });
  columns($('#day'), { labels: sim.profile.map((_, i) => `${i}:00`), series: ser, unit: 'MW', every: 4, dec: 1, label: 'Average output by hour' });
  $('#dayL').innerHTML = ser.map((s) => `<span><i style="background:${s.color}"></i>${s.name}</span>`).join('');
  $('#energy').innerHTML = [['Likely year (P50)', gwh(r.energy.p50), 'GWh', ''], ['Poor year (P90)', gwh(r.energy.p90), 'GWh', 'Nine years in ten do better'], ['Capacity use (CUF)', `${(sim.cuf * 100).toFixed(1)}%`, '', 'Of AC size'], ['Sunlight', fmt(clim.mean), 'kWh/m²', `A year, ±${(clim.iav * 100).toFixed(1)}%`], ['Lost to heat', `${(sim.heat * 100).toFixed(1)}%`, '', ''], ['Lost to dust', `${(sim.soiling * 100).toFixed(1)}%`, '', ''], ['Lost to clipping', `${(sim.clip * 100).toFixed(1)}%`, '', 'Power above the inverter limit'], ['Land needed', fmt(S.landAcres(p)), 'acres', '']].map(([t, v, u, n]) => `<div><dd>${v}${u ? ` <small>${u}</small>` : ''}</dd><dt>${t}${n ? `<span class="s">${n}</span>` : ''}</dt></div>`).join('');
  $('#optOut').innerHTML = ''; compare(); history.replaceState(null, '', link());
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
      if (!busy && Math.abs(Math.max(p.slopePct, 2) - Math.max(before, 2)) > 0.2) { simulate(); render(); status(`Result updated: the measured slope is ${p.slopePct}%, which adds earthwork.`); }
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
  $('#cmp').innerHTML = `<p class="mute" style="margin-bottom:8px">Cheapest safe bid first.</p><div class="scroll"><table style="min-width:720px"><thead><tr><th>Site</th><th class="r">MW</th><th class="r">CUF</th><th class="r">Break-even bid</th><th class="r">Safe bid</th><th class="r">Likely return</th><th>Possible blockers</th><th></th></tr></thead><tbody>${v.map((s, i) => `<tr><td><a href="${esc(s.url)}"><b>${esc(s.name)}</b></a></td><td class="r">${fmt(s.mw)}</td><td class="r">${(s.cuf * 100).toFixed(1)}%</td><td class="r">₹${s.p50.toFixed(2)}</td><td class="r">₹${s.p90.toFixed(2)}</td><td class="r">${irrT(s.irr)}</td><td>${s.flags == null ? 'Not checked' : s.flags.length ? esc(s.flags.join(', ')) : 'None found'}</td><td><button class="btn alt sm noprint" data-del="${i}" type="button" aria-label="Remove ${esc(s.name)}">Remove</button></td></tr>`).join('')}</tbody></table></div>`;
  $('#cmp').onclick = (e) => { const b = e.target.closest('[data-del]'); if (b) { v.splice(+b.dataset.del, 1); keep(v); compare(); } };
}

// ---------- share, print, export ----------
function link() {
  const q = new URLSearchParams({ lat: site.lat.toFixed(5), lon: site.lon.toFixed(5), n: site.name });
  for (const k of [...NUM, 'curtail', 'delayMonths', 'mount']) if (p[k] !== S.DEFAULTS[k]) q.set(k, p[k]);
  if (site.drawn) q.set('plot', site.poly.map((c) => c.map((v) => v.toFixed(4)).join(',')).join(';'));
  return 'solar.html?' + q;
}
$('#share').onclick = async () => {
  const u = new URL(link(), location.href).href, b = $('#share');
  try { await navigator.clipboard.writeText(u); b.textContent = 'Link copied'; setTimeout(() => { b.textContent = 'Copy link to this case'; }, 2000); } catch { prompt('Copy this link', u); }
};
$('#print').onclick = () => print();
$('#csv').onclick = () => {
  if (!last) return; const { flow, p: q, site: s, risk: r } = last;
  download('niriksh-solar-cashflow.csv', csv([['Site', s.name], ['Latitude', s.lat], ['Longitude', s.lon], ['Break-even bid, Rs per unit', r.bid.p50.toFixed(3)], ['Safe bid, Rs per unit', r.bid.p90.toFixed(3)], ...Object.entries(q).map(([k, v]) => ['Input: ' + k, v]), [], ['Year', 'Energy, MWh', 'Project cash flow, Rs crore', 'Equity cash flow, Rs crore'], ...flow.equity.map((e, i) => [i, i ? flow.energy[i - 1].toFixed(0) : '', flow.project[i].toFixed(2), e.toFixed(2)])]));
};
$('#form').onsubmit = (e) => { e.preventDefault(); go(); };
$('#mount').onclick = (e) => { const b = e.target.closest('button'); if (b) { p.mount = b.dataset.v; labels(); go(); } };
for (const id of ['curtail', 'delayMonths']) { $('#' + id).oninput = labels; $('#' + id).onchange = () => go(); }

// ---------- start: shared link or the bundled example ----------
const Q = new URLSearchParams(location.search), la = +Q.get('lat'), lo = +Q.get('lon');
for (const k of [...NUM, 'curtail', 'delayMonths']) { const v = parseFloat(Q.get(k)), [a, b] = LIMITS[k]; if (v >= a && v <= b) p[k] = v; }
if (['tracker', 'fixed'].includes(Q.get('mount'))) p.mount = Q.get('mount');
fill();
if (Q.has('lat') && inIndia(la, lo)) {
  const pl = Q.get('plot')?.split(';').map((c) => c.split(',').map(Number)), good = pl?.length > 2 && pl.flat().every(Number.isFinite);
  setSite(la, lo, Q.get('n'), good ? pl : null); if (Q.has('lineKm')) lineFor = siteKey(); if (Q.has('slopePct')) slopeFor = siteKey();
} else setSite(27.53, 71.91, 'Bhadla, Rajasthan');
map.setView([site.lat, site.lon], 12); if (wide.matches) map.panBy([24, 0], { animate: false }); sat.addTo(map); plot.addTo(map); gridL.addTo(map);
L.control.layers({ Satellite: sat, Map: osm }, null, { position: 'topleft' }).addTo(map); L.control.scale({ imperial: false }).addTo(map);
const hash = location.hash; go().then(() => import('./site.js').then((m) => m.holdHash(hash)));
