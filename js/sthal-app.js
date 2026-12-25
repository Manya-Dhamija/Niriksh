import * as E from './sthal-engine.js';
import * as C from './site-checks.js';
import * as LV from './sthal-live.js';
import { $, esc, fmt, download, csv, columns, hbars } from './ui.js';

// key, label, unit, min, max, which projects (w warehouse, f factory, s solar, b buying)
const ADV = [
  ['buildPerSqft', 'Building cost', '₹/sq ft', 500, 10000, 'wf'], ['coverage', 'Ground covered by buildings', '%', 10, 80, 'wf'], ['contentsCr', 'Stock and machinery inside', '₹ crore', 0, 1e5, 'wf'],
  ['dayLakh', 'Lost for each day shut', '₹ lakh', 0, 1e4, 'wf'], ['trucks', 'Trucks a day', '', 0, 2000, 'wf'], ['workers', 'Workers on site', '', 0, 1e5, 'wf'], ['wage', 'Daily wage', '₹', 100, 10000, 'wf'],
  ['mw', 'Plant size', 'MW AC', 0.1, 3000, 's'], ['crPerMW', 'Plant cost', '₹ crore/MW', 1, 15, 's'], ['tariff', 'Tariff', '₹/unit', 0.5, 20, 's'], ['cuf', 'Capacity use', '%', 5, 60, 's'],
  ['floor', 'Floor or equipment height above ground', 'm', 0, 3, 'wfs'], ['pFlood', 'Yearly flood chance, if you know it', '%', 0, 95, 'wfs'],
  ['landLakhAcre', 'Land price', '₹ lakh/acre', 0, 1e4, 'b'], ['stamp', 'Stamp duty and registration', '%', 0, 15, 'b'],
  ['years', 'Years to count', 'years', 5, 40, 'wfs'], ['rate', 'Discount rate', '%', 1, 25, 'wfs']];
const PCT = new Set(['coverage', 'cuf', 'pFlood', 'stamp', 'rate']), OPT = new Set(['pFlood']);
const ACRES = { warehouse: 15, factory: 20, solar: 500 }, LETTER = { warehouse: 'w', factory: 'f', solar: 's' };
const TAG = { measured: 'Measured', derived: 'Derived', assumed: 'Assumed', rule: 'Rule' }, W = { good: 'Clear', warn: 'Look closer', bad: 'Possible blocker', na: 'No data' };
const cr = (v) => (Math.abs(v) >= 100 ? fmt(v) : Math.abs(v) >= 10 ? fmt(v, 1) : fmt(v, 2)), P = (v) => Math.round(v * 100);
const status = (t, err) => { $('#status').textContent = t; $('#status').classList.toggle('err', !!err); };
const saved = () => { try { return JSON.parse(localStorage.getItem('niriksh.sthal.plots') || '[]'); } catch { return []; } };
const keep = (v) => { try { localStorage.setItem('niriksh.sthal.plots', JSON.stringify(v)); } catch { /* private mode */ } };

let D, x, site, s, last, F, busy = false, token = 0, nearRun = 0, factsFor = '';
const cache = new Map(); // plot key -> facts

// ---------- form ----------
const shown = (k) => (x[k] == null ? '' : PCT.has(k) ? +(x[k] * 100).toFixed(2) : x[k]);
function form() {
  const on = LETTER[x.project] + (x.intent !== 'build' ? 'b' : '');
  $('#adv').innerHTML = ADV.filter((a) => [...a[5]].some((c) => on.includes(c))).map(([k, t, u]) => `<div class="field"><label for="${k}">${t}</label><div class="unit"><input id="${k}" type="number" step="any"${OPT.has(k) ? ' placeholder="Ours"' : ''}><span>${u}</span></div></div>`).join('');
  for (const [k] of ADV) { const el = $('#' + k); if (el) el.value = shown(k); }
  document.querySelectorAll('#project button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === x.project));
  $('#intent').value = x.intent; $('#acres').value = +(x.ha * 2.471).toFixed(1);
  $('#acresF').hidden = site?.drawn; $('#acresNote').textContent = x.project === 'solar' ? `About ${fmt(D.projects.solar.acresPerMW)} acres for each MW.` : '';
  document.dispatchEvent(new Event('niriksh:filled'));
}
function collect() {
  for (const [k, , , lo, hi] of ADV) {
    const el = $('#' + k); if (!el) continue;
    if (OPT.has(k) && el.value.trim() === '') { x[k] = null; el.setAttribute('aria-invalid', false); continue; }
    const v = parseFloat(el.value), bad = !(v >= lo && v <= hi); el.setAttribute('aria-invalid', bad);
    if (bad) { el.closest('details').open = true; el.focus(); const e = new Error(`${el.closest('.field').querySelector('label').textContent}: enter a number from ${fmt(lo)} to ${fmt(hi)}.`); e.input = true; throw e; }
    x[k] = PCT.has(k) ? v / 100 : v;
  }
  x.intent = $('#intent').value;
  if (!site.drawn) { const a = parseFloat($('#acres').value); if (!(a >= 0.5 && a <= 20000)) { const e = new Error('Plot size: enter 0.5 to 20,000 acres.'); e.input = true; $('#acres').focus(); throw e; } x.ha = a / 2.471; }
}
function setProject(pr, keepSize) {
  const old = x; x = E.defaults(D, pr, keepSize && old ? old.ha : site?.drawn ? site.ha : ACRES[pr] / 2.471);
  if (old) { x.intent = old.intent; x.pFlood = old.pFlood; }
}

// ---------- map ----------
const map = L.map('map'), wide = matchMedia('(min-width:1181px)');
const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' });
const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' });
const plot = L.polygon([], { color: '#f7a823', weight: 3, fillOpacity: 0.18 }), extra = L.layerGroup(), nearL = L.layerGroup();
const inIndia = (la, lo) => la > 6 && la < 37.5 && lo > 68 && lo < 97.6;
const polyKey = (pl) => JSON.stringify(pl.map((c) => c.map((v) => v.toFixed(5))));
let drawing = null;
function setSite(lat, lon, name, poly) {
  site = { lat, lon, name: name || `${lat.toFixed(3)}, ${lon.toFixed(3)}`, poly: poly || null, drawn: !!poly, ha: poly ? C.polyArea(poly) : null };
  if (poly) x.ha = site.ha; extra.clearLayers(); nearL.clearLayers(); $('#acresF').hidden = !!poly;
}
const square = () => C.squareAround(site.lat, site.lon, x.ha);
map.on('click', ({ latlng: { lat, lng } }) => {
  if (drawing) { drawing.pts.push([lat, lng]); drawing.line.setLatLngs(drawing.pts); $('#draw').textContent = drawing.pts.length < 3 ? `Click corner ${drawing.pts.length + 1}` : 'Finish the plot'; return; }
  if (!inIndia(lat, lng)) return status('Pick a place in India.', true);
  setSite(lat, lng); go();
});
$('#draw').onclick = () => {
  if (!drawing) { drawing = { pts: [], line: L.polygon([], { color: '#f7a823', dashArray: '6 5' }).addTo(map) }; $('#draw').textContent = 'Click corner 1'; map.getContainer().style.cursor = 'crosshair'; $('#map').scrollIntoView({ block: 'nearest' }); return status('Click each corner of the plot on the map, then press Finish the plot.'); }
  const { pts, line } = drawing; line.remove(); drawing = null; $('#draw').textContent = 'Draw the plot boundary'; map.getContainer().style.cursor = '';
  if (pts.length < 3) return status('A plot needs at least three corners.', true);
  const [la, lo] = C.centre(pts), ha = C.polyArea(pts);
  if (!inIndia(la, lo)) return status('Pick a place in India.', true);
  if (ha > 8000 || ha < 0.2) return status(`That plot is ${fmt(ha, ha < 1 ? 2 : 0)} hectares. Draw one between 0.2 and 8,000 hectares.`, true);
  setSite(la, lo, null, pts); if (x.project === 'solar') x.mw = Math.max(0.1, Math.round(ha * 2.471 / D.projects.solar.acresPerMW * 10) / 10); go();
};
async function find() {
  const q = $('#q').value.trim(), m = q.match(/^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/), ul = $('#hits'); ul.hidden = true; if (!q) return;
  if (m) { const la = +m[1], lo = +m[2]; if (!inIndia(la, lo)) return status('Those coordinates are outside India. Enter latitude, then longitude.', true); setSite(la, lo); map.setView([la, lo], 14); return go(); }
  status('Searching…');
  try {
    const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=in&q=${encodeURIComponent(q)}`)).json();
    if (!r.length) return status(`No place called “${q}” found. Try the district name or coordinates.`, true);
    status('Choose the right place from the list.'); ul.innerHTML = r.map((h, i) => `<li><button type="button" data-i="${i}">${esc(h.display_name)}</button></li>`).join(''); ul.hidden = false;
    ul.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; const h = r[b.dataset.i]; ul.hidden = true; setSite(+h.lat, +h.lon, h.display_name.split(',').slice(0, 2).join(',')); map.setView([h.lat, h.lon], 14); go(); };
  } catch { status('Place search is not responding. Click the map or type coordinates.', true); }
}
$('#find').onclick = find; $('#q').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } };

// ---------- run ----------
const PARTS = { checks: 'land, slope and grid', recur: 'water history', assam: 'Assam flood map', coast: 'coast', road: 'roads', clim: '30 years of weather' };
async function go() {
  token++; if (busy) return; busy = true; $('#run').disabled = true; let mine;
  do {
    mine = token;
    try {
      collect(); const poly = site.drawn ? site.poly : square(); plot.setLatLngs(poly); const key = polyKey(poly);
      if (factsFor !== key) {
        nearRun++; $('#near').innerHTML = ''; nearL.clearLayers();
        if (cache.has(key)) s = cache.get(key);
        else {
          status('Reading the plot…');
          s = await LV.facts(poly, {}, (p) => { const done = Object.keys(PARTS).filter((k) => k in p || (k === 'checks' && 'slope' in p) || (k === 'recur' && p.flood?.recur != null) || (k === 'road' && 'hwKm' in p)); status(`Reading the plot: ${done.length ? 'have ' + done.map((k) => PARTS[k]).join(', ') : 'starting'}…`); });
          cache.set(key, s);
        }
        factsFor = key; if (/^-?\d+\.\d+, -?\d+\.\d+$/.test(site.name) && s.district) site.name = `Near ${s.district}`;
      }
      if (mine !== token) continue;
      status('Running 1,000 futures…'); await new Promise((r) => setTimeout(r, 20));
      F = E.draws(x.years); const res = E.assess(D, x, s, F), rows = E.rules(D, x, s);
      last = { x: { ...x }, s, res, rows, v: E.verdict(D, x, res, rows), opts: E.raiseOptions(D, x, s, F), site: { ...site, poly } };
      render(); status(`Done. ${missing()}`); history.replaceState(null, '', link());
      if (mine === token) near();
    } catch (e) { console.error(e); status(e.input ? e.message : 'Something did not load. Check your connection and press Check this plot again.', true); }
  } while (mine !== token);
  busy = false; $('#run').disabled = false;
}
function missing() { const m = []; if (!s.clim) m.push('weather'); if (!s.flood) m.push('water history'); if (!s.land) m.push('land cover'); if (s.hwKm == null) m.push('roads'); return m.length ? `Not loaded, so not counted: ${m.join(', ')}. Press Check this plot to try again.` : ''; }

// ---------- results ----------
const INT = { moderate: 'moderate work, such as a factory floor or loading bay', heavy: 'heavy work outdoors' };
function heatTile(clim, q) {
  if (!clim) return '<div><dt>Heat</dt><dd>Not loaded</dd></div>';
  const k = D.projects[q.project].intensity;
  if (clim.loss && k && q.workers) return `<div><dt>Work hours lost to heat</dt><dd>${(E.lossNow(clim, k) * 100).toFixed(1)}% → ${(E.loss2050(clim, k) * 100).toFixed(1)}% <small>a year now, and around 2050, without cooling</small></dd></div>`;
  return `<div><dt>Days of 40 °C or more</dt><dd>${fmt(clim.hot40)} → ${fmt(clim.y2050.hot40[1])} <small>a year now, and around 2050</small></dd></div>`;
}
const NEXT = { flood: 'Raise the floor or move the buildings to higher ground.', heat: 'Shade, ventilate or cool the work areas, and move heavy work to the morning.', truck: 'Look for a plot nearer the highway, or confirm the approach road.', earth: 'Place the buildings along the slope, not across it.', line: 'Ask for a closer connection point, or share a line.', raise: '' };
function render() {
  const { x: q, s: f, res, rows, v, opts } = last, name = D.projects[q.project].name, ac = q.ha * 2.471, yrs = q.years, stops = rows.filter((r) => r.level === 'bad').length;
  const where = [f.district, f.state].filter(Boolean).join(', '), clim = f.clim, top = [...res.items].filter((i) => i.key !== 'raise').sort((a, b) => b.mean - a.mean)[0];
  $('#verdict').innerHTML = `<p class="mute">${esc(site.name)}${where && !site.name.includes(f.district) && !site.name.includes(f.state) ? `, ${esc(where)}` : ''} · ${name}, ${fmt(ac, ac < 10 ? 1 : 0)} acres</p><h2>${esc(v.head)}</h2>
  <p class="lede" style="font-size:1rem">Over ${yrs} years this plot is likely to cost you <b>₹${cr(res.total.mean)} crore</b> more than a flat, dry plot beside a highway${q.project === 'solar' ? ' and a substation' : ''}: ${(res.pct * 100).toFixed(1)}% of a ₹${cr(res.size.valueCr)} crore project.${top && top.mean > 0.05 ? ` The biggest part is ${top.name.toLowerCase()}.` : ''}</p>
  ${v.stop.length ? `<p class="when1"><b>${v.stop.length === 1 ? 'One possible blocker' : `${v.stop.length} possible blockers`}</b> to clear before you pay for anything. <a href="#rulesSec">See why</a></p>` : ''}
  <dl class="stats"><div><dt>Extra cost, on average</dt><dd>₹${cr(res.total.mean)} cr <small>₹${cr(res.total.p10)} to ₹${cr(res.total.p90)} cr in 8 of 10 futures; ₹${cr(res.total.p99)} cr in the worst 1 in 100</small></dd></div><div><dt>Share of the project</dt><dd>${(res.pct * 100).toFixed(1)}% <small>of ₹${cr(res.size.valueCr)} crore</small></dd></div>
  <div><dt>Damaging flood within ${yrs} years</dt><dd>${res.fc ? `${P(res.pHit)} <small>in 100 futures, floor at ${q.floor} m</small>` : 'Not checked'}</dd></div>${heatTile(clim, q)}
  <div><dt>Rules to check</dt><dd>${stops ? `${stops} <small>marked possible blocker</small>` : 'None blocking'}${!stops ? ` <small>${rows.filter((r) => r.level === 'warn').length} to look at closer</small>` : ''}</dd></div><div><dt>${q.project === 'solar' ? 'Substation' : 'Highway'}</dt><dd>${q.project === 'solar' ? (f.subKm != null ? `${f.subKm.toFixed(1)} km <small>straight line</small>` : '–') : f.hwKm != null ? `${f.hwKm.toFixed(1)} km <small>straight line</small>` : '–'}</dd></div></dl>
  <div class="row noprint"><button class="btn" id="save" type="button">Add to comparison</button><a class="btn alt" href="#nearSec">Better plots nearby</a></div>`;
  $('#save').onclick = () => { const vv = saved().filter((o) => o.url !== link()); vv.push({ name: site.name, where, project: name, acres: ac, total: res.total.mean, p90: res.total.p90, pct: res.pct, stops: rows.filter((r) => r.level === 'bad').map((r) => r.name), url: link() }); keep(vv.slice(-10)); compare(); $('#compare').scrollIntoView(); };
  // rules
  const src = (k) => { const S = D.sources[k]; return S ? `<a href="${esc(S.url)}" rel="noopener" target="_blank">${esc(S.title.split(/, |: /)[0])}</a>` : ''; };
  $('#rules').innerHTML = [...rows].sort((a, b) => ({ bad: 0, warn: 1, na: 2, good: 3 })[a.level] - ({ bad: 0, warn: 1, na: 2, good: 3 })[b.level]).map((r) => `<li class="${r.level}"><span class="flag ${r.level}">${W[r.level]}</span><h3>${esc(r.name)}</h3><p>${esc(r.finding)}</p><p class="nx"><b>Next:</b> ${esc(r.next)}</p><p class="tag"><span>${TAG[r.tag]}</span>${r.src.map(src).filter(Boolean).join(' · ')}</p></li>`).join('');
  // costs
  const items = res.items.filter((i) => i.key !== 'raise' && (i.mean > 0.005 || i.key === 'flood'));
  hbars($('#costs'), items.sort((a, b) => b.mean - a.mean).map((i) => ({ name: i.name, v: i.mean, text: `₹${cr(i.mean)} cr` })), '#e07b0a');
  $('#costs').insertAdjacentHTML('beforeend', `<ul class="small mute" style="margin-top:18px;display:grid;gap:6px;padding-left:1.1em">${items.map((i) => `<li><b>${esc(i.name)}:</b> ${i.key === 'flood' ? (res.fc ? `${res.fc.src === 'assam' ? 'measured' : res.fc.src === 'yours' ? 'your' : 'estimated'} ${(res.fc.mid * 100).toFixed(1)}% yearly chance${res.fc.src === 'satellite' || res.fc.src === 'radar' ? ` (${(res.fc.lo * 100).toFixed(1)} to ${(res.fc.hi * 100).toFixed(1)}%)` : ''}. Water reaches above the floor in ${P(res.pHit)} of 100 futures${res.pHit > 0.005 ? `, and costs about ₹${cr(i.mean / res.pHit)} cr when it does` : ''}. ` : 'not checked. ') : i.p90 > i.mean * 1.05 ? `₹${cr(i.p10)} to ₹${cr(i.p90)} cr across futures. ` : ''}${NEXT[i.key]}</li>`).join('')}</ul>`);
  $('#costNote').textContent = `Rupees this plot adds over ${yrs} years, compared with a flat, dry plot beside a highway${q.project === 'solar' ? ' and a substation' : ''}. Today’s value at ${P(q.rate)}% a year, averaged over 1,000 simulated futures.`;
  // raising the floor
  const box = $('#raiseBox');
  if (!opts.length || !res.fc) { box.hidden = true; } else {
    box.hidden = false; const best = opts.reduce((a, b) => (b.total < a.total - 0.01 ? b : a));
    $('#raiseNote').textContent = best.raise ? `Raising the floor ${best.raise} m above today’s ${q.floor} m costs less than the flood damage it saves. Fill is priced at ₹450 to ₹800 a cubic metre.` : `At this flood risk, raising the floor above ${q.floor} m costs more than it saves.`;
    $('#raise').innerHTML = `<div class="scroll" tabindex="0" role="region" aria-label="Floor heights compared"><table><thead><tr><th>Raise by</th><th class="r">Fill</th><th class="r">Flood cost</th><th class="r">Total</th><th class="r">Flood in ${yrs} yrs</th></tr></thead><tbody>${opts.map((o) => `<tr${o === best ? ' class="me"' : ''}><td>${o.raise ? o.raise + ' m' : 'Not at all'}${o === best ? ' <span class="small mute">best</span>' : ''}</td><td class="r">₹${cr(o.fill)} cr</td><td class="r">₹${cr(o.flood)} cr</td><td class="r"><b>₹${cr(o.total)} cr</b></td><td class="r">${P(o.pHit)} in 100</td></tr>`).join('')}</tbody></table></div>`;
  }
  // climate
  if (clim) {
    const [lo, mid, hi] = clim.y2050.hot40;
    $('#clim').innerHTML = [[fmt(clim.hot40), 'days a year', 'Days of 40 °C or more, 1995 to 2024', ''], [`${fmt(mid)}`, 'days', 'Around 2050', `${fmt(lo)} to ${fmt(hi)} across ${clim.local ? 'climate models for this place' : 'the IPCC range'}`], [fmt(clim.hot45, 1), 'days a year', 'Days of 45 °C or more', `About ${fmt(clim.y2050.hot45, 1)} around 2050`],
      ...(clim.loss ? [[fmt(clim.wb30), 'days a year', 'Days of humid heat, WBGT 30 °C or more', `About ${fmt(clim.y2050.wb30)} around 2050. Shade or indoors, no cooling`]] : []),
      ...(clim.loss && D.projects[q.project].intensity && q.workers ? [[(E.lossNow(clim, D.projects[q.project].intensity) * 100).toFixed(1), '%', 'Work hours lost to heat', `${(E.loss2050(clim, D.projects[q.project].intensity) * 100).toFixed(1)}% around 2050, for ${INT[D.projects[q.project].intensity]}`]] : []),
      [fmt(clim.wettest), 'mm', 'Wettest day in 30 years', `About ${fmt(clim.y2050.wettest)} mm around 2050, ${clim.y2050.wetUp >= 0 ? '+' : ''}${Math.round(clim.y2050.wetUp * 100)}%`], [fmt(clim.vheavy * 10, 1), 'in 10 years', 'Days of very heavy rain', 'IMD’s 115.6 mm a day or more'], [fmt(clim.rain), 'mm', 'Rain in an average year', ''],
      ...(clim.ghi && q.project === 'solar' ? [[fmt(clim.ghi * 365), 'kWh/m²', 'Sunlight a year', 'On flat ground']] : []), ...(q.project === 'factory' && f.gw?.soe != null ? [[fmt(f.gw.soe), '%', 'Groundwater pumped of what refills', `${esc(f.district)} district, 2025`]] : q.project === 'factory' && D.groundwater[f.state] != null ? [[fmt(D.groundwater[f.state]), '%', 'Groundwater pumped of what refills', `${esc(f.state)}, 2025`]] : [])]
      .map(([v, u, t, n]) => `<div><dd>${v} <small>${u}</small></dd><dt>${t}${n ? `<span class="s">${n}</span>` : ''}</dt></div>`).join('');
    $('#hotSrc').textContent = clim.src === 'power' ? 'NASA POWER, because ERA5 did not load. Lowered 1.6 °C to match IMD station normals; it varies more than ERA5, so read this as rough.' : 'ERA5 on a grid about 25 km across, raised 1 °C to match IMD station normals.';
    const humidChart = !!clim.loss && q.project !== 'solar', cname = humidChart ? 'Days of humid heat (WBGT 30 °C or more)' : 'Days of 40 °C or more';
    $('#hotTitle').textContent = cname + ', each year';
    columns($('#hotChart'), { labels: clim.years.map((o) => String(o.y)), series: [{ name: cname, color: '#f7a823', data: clim.years.map((o) => humidChart ? o.wb30 : o.hot40) }], unit: 'days', every: innerWidth < 600 ? 6 : 3, label: cname + ' each year, 1995 to 2024' });
    $('#climNote').textContent = q.workers ? `Thirty years of daily weather here, then the same days warmed ${clim.local ? `by ${clim.dT[1].toFixed(1)} °C, the middle of the CMIP6 climate models for this place for 2040 to 2059 (${clim.dT[0].toFixed(1)} to ${clim.dT[2].toFixed(1)} °C across models)` : 'by the IPCC’s middle path for 2041 to 2060'}. ${clim.loss ? `Heat cost counts humidity as well as temperature: for ${fmt(q.workers)} workers without cooling, the ILO’s method turns each day’s heat and humidity into hours of work lost.` : `We count a quarter of a shift lost on each day of 40 °C or more for ${fmt(q.workers)} workers without cooling.`}` : `Thirty years of daily weather here, then the same days warmed ${clim.local ? `by ${clim.dT[1].toFixed(1)} °C, the middle of the CMIP6 climate models for this place for 2040 to 2059 (${clim.dT[0].toFixed(1)} to ${clim.dT[2].toFixed(1)} °C across models)` : 'by the IPCC’s middle path for 2041 to 2060'}.`;
  } else { $('#clim').innerHTML = '<div><dd>–</dd><dt>The weather record did not load. Press Check this plot to try again.</dt></div>'; $('#hotChart').innerHTML = ''; }
  buying(); compare();
  $('#solarSec').hidden = q.project !== 'solar';
  if (q.project === 'solar') { const u = new URLSearchParams({ lat: site.lat.toFixed(5), lon: site.lon.toFixed(5), n: site.name, acMW: q.mw }); if (site.drawn) u.set('plot', site.poly.map((c) => c.map((v) => v.toFixed(4)).join(',')).join(';')); $('#toSolar').href = 'solar.html?' + u; }
  // the plot's surroundings on the map
  extra.clearLayers();
  if (f.sub) L.circleMarker([f.sub.lat, f.sub.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#121614', fillOpacity: 1 }).bindTooltip(`${esc(f.subName)}`).addTo(extra);
}
function buying() {
  const { x: q, s: f, rows } = last, w = $('#buyWrap'); w.hidden = q.intent === 'build'; if (w.hidden) return;
  const has = (k, ...lv) => rows.some((r) => r.key === k && lv.includes(r.level)), list = [
    ['Title', 'Get a 30-year title search and the encumbrance certificate from the sub-registrar. Every owner in the revenue record must sign.'],
    has('protect', 'bad', 'warn') && ['Forest and wildlife', 'Ask the forest department, in writing, whether the plot is in a protected area or its eco-sensitive zone.'],
    f.gib && ['Great Indian Bustard', 'Confirm, in writing, that the plot and any line route are outside the priority area.'],
    has('land', 'bad', 'warn') && ['Land use', 'Check whether any part is recorded as forest, common land or a water body. Those parts cannot usually be bought for building.'],
    (f.land?.Cropland || 0) > 0.2 && ['Conversion', 'Farmland must be converted to non-farm use. Ask the revenue office for the time and fee in this district, and make the sale conditional on it.'],
    has('coast', 'bad', 'warn') && ['Coastal rules', 'Get the Coastal Regulation Zone map for the plot.'],
    q.project === 'factory' && ['Water', 'Find the groundwater block’s category with the Central Ground Water Authority before you sign.'],
    ['Survey', 'Walk the boundary with a licensed surveyor against the village map. Check access to a public road in writing.'],
    has('flood', 'bad', 'warn') && ['Drainage', 'Commission a drainage study and ask neighbours how high the water came in the worst year they remember.'],
  ].filter(Boolean);
  $('#buyList').innerHTML = list.map(([t, d]) => `<li><b>${t}.</b> ${d}</li>`).join('');
  const ac = q.ha * 2.471, price = ac * q.landLakhAcre / 100, duty = price * q.stamp;
  $('#buyCost').innerHTML = `<h3>What the land costs</h3><dl class="stats" style="margin-top:14px"><div><dt>Land</dt><dd>₹${cr(price)} cr <small>${fmt(ac, ac < 10 ? 1 : 0)} acres at ₹${fmt(q.landLakhAcre)} lakh</small></dd></div><div><dt>Stamp duty and registration</dt><dd>₹${cr(duty)} cr <small>${(q.stamp * 100).toFixed(1)}%, set by the state</small></dd></div></dl><p class="small mute" style="margin-top:14px">Enter your own land price under Costs and assumptions. Most states charge 5% to 8% in duty and registration; the sub-registrar has this state’s rate. Not counted in the extra cost above, because every plot you compare pays it.</p>`;
}

// ---------- better plots nearby ----------
async function near() {
  const me = ++nearRun, L0 = last, base = L0.res.total.mean, list = E.candidates(site.lat, site.lon), out = [];
  $('#nearNote').textContent = `We test ${list.length} plots of the same size, about 5 and 12 km away, on the same 1,000 futures, and list the ones that cost you less.`;
  const draw = () => {
    nearL.clearLayers(); const ok = out.filter((o) => o.res).sort((a, b) => a.score - b.score);
    const better = ok.filter((o) => !o.stop && o.res.total.mean < base - 0.01);
    better.slice(0, 5).forEach((o, i) => L.marker([o.c.lat, o.c.lon], { icon: L.divIcon({ className: '', html: `<span class="pin">${i + 1}</span>`, iconSize: [26, 26] }), keyboard: false }).bindTooltip(`₹${cr(o.res.total.mean)} cr extra`).on('click', () => pick(o)).addTo(nearL));
    const done = out.length, all = list.length;
    $('#near').innerHTML = (done < all ? `<p class="status">Tested ${done} of ${all} plots…</p>` : '') + (better.length ? `<div class="scroll"><table style="min-width:760px"><thead><tr><th>Plot</th><th class="r">Extra cost</th><th class="r">You save</th><th>Why it is better</th><th>Still to check</th><th></th></tr></thead><tbody>${better.slice(0, 5).map((o, i) => `<tr><td><b>${i + 1}. ${o.c.km} km ${o.c.dir}</b><span class="small mute" style="display:block">${esc([o.f.district, o.f.state].filter(Boolean).join(', '))}</span></td><td class="r">₹${cr(o.res.total.mean)} cr</td><td class="r">₹${cr(base - o.res.total.mean)} cr</td><td>${esc(why(L0, o))}</td><td>${esc(o.rows.filter((r) => r.level === 'warn').map((r) => r.name).join(', ') || 'Nothing flagged')}</td><td><button class="btn alt sm noprint" type="button" data-k="${out.indexOf(o)}">Check this plot</button></td></tr>`).join('')}</tbody></table></div>`
      : done === all ? `<p class="lede">None of the ${all} plots nearby costs less without a possible blocker. This plot is the best of its neighbourhood on what we can see.</p>` : '');
    $('#near').querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => pick(out[+b.dataset.k]); });
  };
  draw(); let i = 0;
  const worker = async () => {
    while (i < list.length) {
      const c = list[i++], poly = C.squareAround(c.lat, c.lon, L0.x.ha), key = polyKey(poly);
      try {
        const f = cache.get(key) || await LV.facts(poly, { clim: L0.s.clim }); cache.set(key, f); if (me !== nearRun) return;
        const res = E.assess(D, L0.x, f, F), rows = E.rules(D, L0.x, f), v = E.verdict(D, L0.x, res, rows);
        out.push({ c, f, res, rows, stop: v.stop.length, score: res.total.mean, poly });
      } catch (e) { console.warn('near', e); out.push({ c }); }
      if (me === nearRun) draw();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}
function why(L0, o) {
  const a = L0.res.items, b = o.res.items, by = (k, l) => l.find((i) => i.key === k)?.mean || 0, d = ['flood', 'truck', 'heat', 'earth', 'line'].map((k) => [k, by(k, a) - by(k, b)]).filter(([, v]) => v > 0.05).sort((x1, x2) => x2[1] - x1[1]);
  const T = { flood: 'less flood risk', truck: 'nearer the highway', heat: 'cooler', earth: 'flatter', line: 'nearer the grid' };
  return d.length ? d.slice(0, 2).map(([k, v]) => `${T[k]} (₹${cr(v)} cr)`).join(', ') : 'Small gains across risks';
}
function pick(o) { setSite(o.c.lat, o.c.lon, `${o.c.km} km ${o.c.dir} of ${last.site.name}`); map.setView([o.c.lat, o.c.lon], 14); go().then(() => $('#verdict').scrollIntoView({ block: 'nearest' })); }

// ---------- compare, share ----------
function compare() {
  const v = saved().sort((a, b) => a.pct - b.pct);
  if (!v.length) { $('#cmp').innerHTML = '<p class="mute">No plots saved yet. Press Add to comparison on a result.</p>'; return; }
  $('#cmp').innerHTML = `<div class="scroll"><table style="min-width:760px"><thead><tr><th>Plot</th><th>Project</th><th class="r">Acres</th><th class="r">Extra cost</th><th class="r">Share of project</th><th>Possible blockers</th><th></th></tr></thead><tbody>${v.map((o, i) => `<tr><td><a href="${esc(o.url)}"><b>${esc(o.name)}</b></a>${o.where ? `<span class="small mute" style="display:block">${esc(o.where)}</span>` : ''}</td><td>${esc(o.project)}</td><td class="r">${fmt(o.acres)}</td><td class="r">₹${cr(o.total)} cr <span class="small mute">to ₹${cr(o.p90)}</span></td><td class="r">${(o.pct * 100).toFixed(1)}%</td><td>${o.stops.length ? esc(o.stops.join(', ')) : 'None found'}</td><td><button class="btn alt sm noprint" data-del="${i}" type="button" aria-label="Remove ${esc(o.name)}">Remove</button></td></tr>`).join('')}</tbody></table></div>`;
  $('#cmp').querySelectorAll('[data-del]').forEach((b) => { b.onclick = () => { const w = saved().sort((a, c) => a.pct - c.pct); w.splice(+b.dataset.del, 1); keep(w); compare(); }; });
}
function link() {
  const q = new URLSearchParams({ lat: site.lat.toFixed(5), lon: site.lon.toFixed(5), n: site.name, pr: x.project, in: x.intent }), d = E.defaults(D, x.project, x.ha);
  if (!site.drawn) q.set('ac', +(x.ha * 2.471).toFixed(2)); else q.set('plot', site.poly.map((c) => c.map((v) => v.toFixed(5)).join(',')).join(';'));
  for (const [k] of ADV) if (x[k] != null && x[k] !== d[k] && k !== 'ha') q.set(k, x[k]);
  return 'sthal.html?' + q;
}
$('#share').onclick = async () => { const u = new URL(link(), location.href).href, b = $('#share'); try { await navigator.clipboard.writeText(u); b.textContent = 'Link copied'; setTimeout(() => { b.textContent = 'Copy link to this plot'; }, 2000); } catch { prompt('Copy this link', u); } };
$('#print').onclick = () => print();
$('#csv').onclick = () => {
  if (!last) return; const { x: q, s: f, res, rows } = last;
  download('niriksh-sthal-plot.csv', csv([['Plot', site.name], ['State', f.state], ['District', f.district], ['Latitude', site.lat], ['Longitude', site.lon], ['Project', D.projects[q.project].name], ['Acres', (q.ha * 2.471).toFixed(2)], ['Project value, Rs crore', res.size.valueCr.toFixed(2)],
    ['Extra cost, Rs crore, mean', res.total.mean.toFixed(2)], ['Extra cost, Rs crore, 1 in 10 futures above', res.total.p90.toFixed(2)], ['Share of project', res.pct.toFixed(4)], ['Chance of a damaging flood over the years counted', res.pHit.toFixed(3)], [],
    ['Cost item', 'Mean, Rs crore', '1 in 10 below', '1 in 10 above'], ...res.items.map((i) => [i.name, i.mean.toFixed(3), i.p10.toFixed(3), i.p90.toFixed(3)]), [], ['Check', 'Level', 'Finding', 'Next step'], ...rows.map((r) => [r.name, r.level, r.finding, r.next]), [],
    ['Fact', 'Value'], ['Slope, mean %', f.slope?.mean?.toFixed(2)], ['Yearly flood chance used', res.fc?.mid?.toFixed(4)], ['Years with water seen, plot mean', f.flood?.recur?.toFixed(4)], ['Share within 2 m of drainage', f.flood?.low?.toFixed(3)], ['Highway, km', f.hwKm?.toFixed(2)], ['Substation, km', f.subKm?.toFixed(2)], ['Coast, km', f.coastKm?.toFixed(1)],
    ['Days of 40 C or more a year, 1995-2024', f.clim?.hot40?.toFixed(1)], ['Days of 40 C or more around 2050, middle path', f.clim?.y2050.hot40[1].toFixed(1)], ['Days of WBGT 30 C or more a year (shade)', f.clim?.wb30?.toFixed(1)], ['Share of work hours lost to heat now', f.clim?.loss && D.projects[q.project].intensity ? (f.clim.loss[D.projects[q.project].intensity][0] * 100).toFixed(2) + '%' : ''], ...Object.entries(q).map(([k, v]) => ['Input: ' + k, v])]));
};
$('#form').onsubmit = (e) => { e.preventDefault(); go(); };
$('#project').onclick = (e) => { const b = e.target.closest('button'); if (!b || b.dataset.v === x.project) return; setProject(b.dataset.v); form(); go(); };
$('#intent').onchange = () => { x.intent = $('#intent').value; form(); go(); };

// ---------- start: shared link or the example ----------
(async () => {
  try { D = await LV.sthalData(); } catch { return status('The data did not load. Refresh the page.', true); }
  const Q = new URLSearchParams(location.search), la = +Q.get('lat'), lo = +Q.get('lon'), pr = E.PROJECTS.includes(Q.get('pr')) ? Q.get('pr') : 'factory';
  const pl = Q.get('plot')?.split(';').map((c) => c.split(',').map(Number)), good = pl?.length > 2 && pl.flat().every(Number.isFinite);
  if (Q.has('lat') && inIndia(la, lo)) site = { lat: la, lon: lo, name: Q.get('n') || `${la.toFixed(3)}, ${lo.toFixed(3)}`, poly: good ? pl : null, drawn: good, ha: good ? C.polyArea(pl) : null };
  else site = { lat: 22.95, lon: 72.33, name: 'Example: near Sanand, Gujarat', poly: null, drawn: false, ha: null };
  x = E.defaults(D, pr, site.drawn ? site.ha : (+Q.get('ac') > 0 ? +Q.get('ac') : ACRES[pr]) / 2.471);
  if (INTENT_OK(Q.get('in'))) x.intent = Q.get('in');
  for (const [k, , , a, b] of ADV) { const v = parseFloat(Q.get(k)), sc = PCT.has(k) ? 100 : 1; if (Q.has(k) && v * sc >= a && v * sc <= b) x[k] = v; }
  form();
  map.setView([site.lat, site.lon], 14); if (wide.matches) map.panBy([24, 0], { animate: false }); sat.addTo(map); plot.addTo(map); extra.addTo(map); nearL.addTo(map);
  L.control.layers({ Satellite: sat, Map: osm }, null, { position: 'topleft' }).addTo(map); L.control.scale({ imperial: false }).addTo(map);
  const hash = location.hash; go().then(() => import('./site.js').then((m) => m.holdHash(hash)));
})();
function INTENT_OK(v) { return Object.keys(E.INTENTS).includes(v); }
