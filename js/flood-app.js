import * as F from './flood-engine.js';
import { km } from './site-checks.js';
import { CARE } from './flood-text.js';
import { $, esc, fmt, approx, getJSON, download, csv, columns, hydrograph } from './ui.js';

const COL = ['', '#d8ecff', '#6fb4ff', '#2f7bdb', '#1f4a85'], ROLES = [['district', 'Run a district'], ['home', 'Protect my home'], ['farm', 'Protect my crop'], ['relief', 'Plan relief'], ['plan', 'Insure or build']];
const LEVEL = ['Below flood level', 'Small chance of flooding', 'Flooding possible', 'Flooding more likely than not', 'Flooding likely'], LC = ['good', 'warn', 'warn', 'bad', 'bad'];
const day = (iso, o = { day: 'numeric', month: 'long' }) => new Date(iso + 'T00:00Z').toLocaleDateString('en-IN', { ...o, timeZone: 'UTC' });
const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const status = (t, e) => { $('#status').textContent = t; $('#status').classList.toggle('err', !!e); };
const Q = new URLSearchParams(location.search), hash = location.hash;
let sel = { scenario: 2, year: null }, di = -1, role = 'district', lang = 'en', riv = 'guwahati', season = 'now', ds, st, fac, val, grid, fc = null, place = null, next, calc = { share: 0.03, days: 3, evac: 0.005, seats: 8, trips: 10, cropValue: 45000, cropLoss: 0.6 };

try {
  [{ districts: ds, next }, st, fac, val, grid] = await Promise.all(['data/assam/districts.json', 'data/assam/stations.json', 'data/assam/facilities-risk.json', 'data/validation-flood.json', 'data/assam/grid.json'].map((u) => getJSON(u)));
} catch (e) { $('#live').textContent = 'The map data did not load. Check your connection and reload the page.'; throw e; }
const scope = () => (di < 0 ? ds : [ds[di]]), scopeName = () => (di < 0 ? 'Assam' : ds[di].name);

const hitFac = () => fac.filter((f) => (di < 0 || f[4] === di) && f[5] && f[5] <= (sel.year ? 3 : sel.scenario));

// ---------- map ----------
const map = L.map('map', { minZoom: 6, maxZoom: 16, preferCanvas: true, zoomSnap: 0.25 });
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_';
L.tileLayer(ESRI + 'Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 11, className: 'dk', attribution: 'Base map © Esri and partners' }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { minZoom: 12, maxZoom: 19, className: 'street', attribution: '© OpenStreetMap contributors' }).addTo(map);
map.createPane('names').style.cssText = 'z-index:450;pointer-events:none';
L.tileLayer(ESRI + 'Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 11, pane: 'names' }).addTo(map);
// Keep the area clear of the panels that float over the map on wide screens.
const STATE = [[24.1, 89.7], [28, 96]], fit = (b) => map.fitBounds(b, matchMedia('(min-width:1181px)').matches ? { paddingTopLeft: [366, 20], paddingBottomRight: [414, 20] } : {}), go = (la, lo, z) => { map.setView([la, lo], z, { animate: false }); if (matchMedia('(min-width:1181px)').matches) map.panBy([24, 0], { animate: false }); };
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), PAL = COL.map((c) => (c ? rgb(c) : null));
function paint(img, cv) {
  cv.width = img.width; cv.height = img.height; const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0);
  const im = c.getImageData(0, 0, cv.width, cv.height), d = im.data, yi = sel.year ? F.YEARS.indexOf(sel.year) : -1;
  for (let i = 0; i < d.length; i += 4) {
    const out = d[i] === 255, b = d[i + 2], k = F.LEVEL_OF[d[i + 1] & 31]; let p = null;
    if (!out) { if (yi >= 0) { if (b >> yi & 1) p = PAL[2]; } else if (k && k <= sel.scenario) p = PAL[k]; }
    if (p) { d[i] = p[0]; d[i + 1] = p[1]; d[i + 2] = p[2]; d[i + 3] = 235; } else d[i + 3] = 0;
  }
  c.putImageData(im, 0, 0);
}
const cache = new Map(), have = new Set(grid.tiles);
const image = (src) => { if (!cache.has(src)) cache.set(src, new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => { cache.delete(src); no(new Error('tile')); }; i.src = src; })); return cache.get(src); };
const Flood = L.GridLayer.extend({ createTile(c, done) { const cv = document.createElement('canvas'), k = `${c.x}_${c.y}`; if (!have.has(k)) { setTimeout(done, 0, null, cv); return cv; } image(`data/assam/tiles/${k}.png`).then((i) => { paint(i, cv); done(null, cv); }, (e) => done(e, cv)); return cv; } });
const tiles = new Flood({ minZoom: 10, minNativeZoom: 11, maxNativeZoom: 11, maxZoom: 16, opacity: 1, className: 'px' });
const ll = (px, py) => { const n = 2 ** 11; return [Math.atan(Math.sinh(Math.PI * (1 - 2 * py / n))) * 180 / Math.PI, px / n * 360 - 180]; };
const ov = document.createElement('canvas'), over = L.imageOverlay('', [ll(grid.x0, grid.y1 + 1), ll(grid.x1 + 1, grid.y0)], { opacity: 1 });
async function drawOverview() { const im = await image('data/assam/overview.png'); paint(im, ov); over.setUrl(ov.toDataURL()); }
const zoomLayers = () => { const near = map.getZoom() >= 10; if (near) { over.remove(); tiles.addTo(map); } else { tiles.remove(); over.addTo(map); } };
map.on('zoomend', zoomLayers);
const borders = L.layerGroup().addTo(map), marks = L.layerGroup().addTo(map), facL = L.layerGroup().addTo(map), pin = L.layerGroup().addTo(map);
const polys = ds.map((d, i) => L.polygon(d.ring.map((r) => r.map(([x, y]) => [y, x])), { interactive: false }).addTo(borders));
function drawBorders() { polys.forEach((p, i) => p.setStyle({ color: i === di ? '#fff' : '#a9b3ac', weight: i === di ? 2.5 : 0.8, opacity: i === di ? 1 : 0.45, fill: di >= 0 && i !== di, fillColor: '#101512', fillOpacity: 0.55 })); }
function drawFac() {
  facL.clearLayers(); if (di < 0) return;
  for (const f of hitFac()) L.circleMarker([f[3], f[2]], { radius: f[0] === 'h' ? 6 : 4, color: '#fff', weight: 1.5, fillColor: f[0] === 'h' ? '#b3261e' : '#8a4b00', fillOpacity: 1, bubblingMouseEvents: true }).bindTooltip(`${f[0] === 'h' ? 'Health facility' : 'School'}: ${esc(f[1] || 'no name mapped')}`).addTo(facL);
}
function drawStations() {
  marks.clearLayers();
  for (const s of st) { const o = fc?.[s.id]?.o, c = !o ? '#858f89' : ['#0b7a4b', '#d18a00', '#d18a00', '#b3261e', '#b3261e'][o.level]; L.marker([s.lat, s.lon], { icon: L.divIcon({ className: '', html: `<span class="st" style="background:${c}"></span>`, iconSize: [16, 16] }), title: `${s.name}, ${s.river}`, keyboard: false }).bindTooltip(`${esc(s.name)}, ${esc(s.river)}: ${o ? LEVEL[o.level] : 'no forecast'}`).on('click', () => { riv = s.id; season = 'now'; rivers(); $('#rivSec').scrollIntoView(); }).addTo(marks); }
}
const legend = L.control({ position: 'bottomleft' }); legend.onAdd = () => { const e = L.DomUtil.create('div', 'lgd'); e.id = 'lg'; return e; }; legend.addTo(map);
function drawLegend() { const sw = (c, t) => `<div><i style="background:${c}"></i>${t}</div>`; $('#lg').innerHTML = (sel.year ? sw(COL[2], `Radar saw water, ${sel.year}`) : ['', 'Over 50% next monsoon', '25 to 50%', '10 to 25%', '2 to 10%'].map((t, i) => (i && i <= sel.scenario ? sw(COL[i], t) : '')).join('')) + (di >= 0 ? sw('#b3261e', 'Health facility at risk') + sw('#8a4b00', 'School at risk') : ''); }

// ---------- live forecast ----------
async function forecast() {
  const u = `https://flood-api.open-meteo.com/v1/flood?latitude=${st.map((s) => s.qlat)}&longitude=${st.map((s) => s.qlon)}&daily=river_discharge,river_discharge_median,river_discharge_p25,river_discharge_p75,river_discharge_max&past_days=14&forecast_days=16`;
  const r = await getJSON(u), today = todayIST(); fc = {};
  st.forEach((s, i) => { const d = r[i].daily, mid = d.river_discharge.map((v, k) => d.river_discharge_median?.[k] ?? v); const f = { time: d.time, mid, lo: d.river_discharge_p25, hi: d.river_discharge_p75, max: d.river_discharge_max }; fc[s.id] = { f, o: F.outlook(s, f, today) }; });
}
function liveText() {
  if (!fc) return; const a = st.map((s) => ({ s, o: fc[s.id].o })).filter((x) => x.o), hot = a.filter((x) => x.o.level >= 2).sort((x, y) => y.o.level - x.o.level || y.o.T - x.o.T);
  if (!a.length) { $('#live').innerHTML = '<span class="flag na">Outlook not available</span>'; return; }
  $('#live').innerHTML = hot.length ? `<span class="flag ${LC[hot[0].o.level]}">${hot.length} of ${a.length} river points could flood by ${day(a[0].o.end)}</span>` : `<span class="flag good">No river flooding expected before ${day(a[0].o.end)}</span>`;
}

// ---------- rivers ----------
function rivers() {
  const list = di < 0 ? st : st.filter((s) => ds[di].stations.includes(s.id)); if (!list.some((s) => s.id === riv)) riv = list[0].id;
  $('#rivNote').textContent = di >= 0 && !ds[di].own ? `No river point lies inside ${ds[di].name}. The nearest one is shown; small local rivers can flood without it.` : 'Flood level here means the flow this river reaches in about one year in two.';
  $('#riv').innerHTML = list.map((s) => { const o = fc?.[s.id]?.o; return `<button type="button" data-id="${s.id}" aria-pressed="${s.id === riv}"><b>${esc(s.name)}</b>${esc(s.river)}${o ? `<span class="m" aria-hidden="true"><i style="width:${Math.min(100, Math.max(2, o.pctOfFlood * 100))}%${o.level >= 2 ? ';background:var(--bad)' : ''}"></i></span><span class="flag ${LC[o.level]}">${LEVEL[o.level]}</span><br><span class="mute">Peak ${Math.round(o.pctOfFlood * 100)}% of flood level</span>` : '<br><span class="flag na">Forecast not loaded</span>'}</button>`; }).join('');
  const s = st.find((x) => x.id === riv), x = fc?.[riv]; $('#season').innerHTML = `<option value="now">Next 15 days</option>` + Object.keys(s.seasons).reverse().map((y) => `<option value="${y}">Monsoon ${y}</option>`).join(''); $('#season').value = season;
  const lines = [['2', 'Flood level', '#a85a00'], ['10', '1-in-10 year flow', '#b3261e']].map(([k, t, color]) => ({ v: s.rp[k], text: t, color }));
  if (season === 'now') {
    if (!x) { $('#hydT').textContent = `${s.river} at ${s.name}`; $('#hyd').innerHTML = '<p class="mute">The live forecast did not load. Past seasons are still available in the menu.</p>'; $('#hydL').innerHTML = ''; return; }
    const o = x.o, i0 = x.f.time.indexOf(todayIST());
    $('#hydT').textContent = !o ? `${s.river} at ${s.name}` : o.level >= 2 ? `${s.river} at ${s.name} ${o.level >= 3 ? 'is expected to' : 'could'} reach flood level around ${day(o.crossDay)}` : `${s.river} at ${s.name} peaks at ${Math.round(o.pctOfFlood * 100)}% of flood level`;
    hydrograph($('#hyd'), { days: x.f.time, mid: x.f.mid, lo: x.f.lo, hi: x.f.hi, clim: x.f.time.map((t) => F.normalFlow(s, t)), lines, today: i0, label: `River flow forecast for ${s.name}` });
    $('#hydL').innerHTML = '<span><i style="background:#1c67d8"></i>River flow</span><span><i style="background:#cfe0f5"></i>Middle half of forecasts</span><span><i style="background:repeating-linear-gradient(90deg,#858f89 0 3px,#fff 3px 6px)"></i>Normal for the date</span>';
  } else {
    const a = s.seasons[season], t0 = Date.UTC(+season, 4, 1), days = a.map((_, i) => new Date(t0 + i * 864e5).toISOString().slice(0, 10)), pk = Math.max(...a.filter((v) => v != null)), over2 = a.filter((v) => v >= s.rp[2]).length, T = F.returnPeriod(s, pk);
    $('#hydT').textContent = over2 ? `In ${season}, ${s.river} at ${s.name} stayed above flood level for ${over2} day${over2 > 1 ? 's' : ''}` : `In ${season}, ${s.river} at ${s.name} stayed below flood level in this model`;
    hydrograph($('#hyd'), { days, mid: a, clim: days.map((d) => F.normalFlow(s, d)), lines, label: `River flow in ${season}`, midLabel: 'Flow' });
    $('#hydL').innerHTML = `<span><i style="background:#1c67d8"></i>Modelled flow, May to October</span><span><i style="background:repeating-linear-gradient(90deg,#858f89 0 3px,#fff 3px 6px)"></i>Normal for the date</span><span>Peak: ${fmt(pk)} m³/s, about a 1-in-${T < 1.05 ? 1 : fmt(T, T < 10 ? 1 : 0)} year flow</span>`;
  }
}
$('#riv').onclick = (e) => { const b = e.target.closest('button'); if (b) { riv = b.dataset.id; rivers(); $(`#riv [data-id="${riv}"]`).focus({ preventScroll: true }); if ($('#hydT').getBoundingClientRect().top < 110) $('#rivSec').scrollIntoView(); } };
$('#season').onchange = (e) => { season = e.target.value; rivers(); };

// ---------- headline ----------
function head() {
  const x = F.exposure(scope(), sel), wy = F.worstYear(scope()), hf = hitFac(), h = hf.filter((f) => f[0] === 'h').length, s = hf.length - h, n = scopeName();
  const lead = sel.year ? `In ${sel.year}, floodwater reached land where about ${approx(x.people)} people live` : `About ${approx(x.people)} people live on land ${F.SCENARIOS[sel.scenario - 1].land}`;
  const cells = [[sel.year ? 'Cropland under water' : 'Cropland at risk', `${approx(x.crop)} <small>ha</small>`], [sel.year ? 'All land under water' : 'All land at risk', `${approx(x.area / 100)} <small>km²</small>`]];
  if (!sel.year) cells.push(['Health facilities at risk', `${fmt(h)} <small>of ${fmt(fac.filter((f) => f[0] === 'h' && (di < 0 || f[4] === di)).length)} mapped</small>`], ...((k) => (k ? [['Schools at risk', `${fmt(s)} <small>of only ${fmt(k)} mapped</small>`]] : [['Schools at risk', 'Unknown <small>none are on the map here</small>']]))(fac.filter((f) => f[0] === 's' && (di < 0 || f[4] === di)).length), ['Main roads at risk', `${approx(x.roads)} <small>km</small>`]);
  $('#head').innerHTML = `<p class="mute">${esc(n)}, ${sel.year ? 'monsoon' : 'chance for the next monsoon'}</p><h2>${lead}</h2><dl class="stats">${cells.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>
  <p class="small mute" style="margin-top:14px">${sel.year ? `Counts cover all land flooded at any time in the season, not one day, ${sel.year > F.MEASURED ? 'and are our estimate' : 'and match the area ISRO measured'}. The map shows only what one radar saw, about half of it.` : `These places do not all flood at once. The widest monsoon here since 1998, ${wy.year}, reached land where about ${approx(wy.people)} people live.`} Many homes stand on raised ground, so fewer homes flood than people counted here. <a href="#trustSec">How uncertain is this?</a></p>
  <div class="row noprint"><button class="btn" id="print" type="button">Print this briefing</button><button class="btn alt" id="csvF" type="button">Download places at risk</button><button class="btn alt" id="share" type="button">Copy link</button></div>`;
  $('#print').onclick = () => print();
  $('#csvF').onclick = () => download(`niriksh-flood-${n.toLowerCase().replace(/\W+/g, '-')}.csv`, csv([['Type', 'Name', 'District', 'Latitude', 'Longitude', 'Chance of flooding next monsoon, %'], ...hitFac().map((f) => [f[0] === 'h' ? 'Health facility' : 'School', f[1] || 'No name mapped', ds[f[4]].name, f[3], f[2], f[6]])]));
  $('#share').onclick = async () => { const b = $('#share'); try { await navigator.clipboard.writeText(location.href); b.textContent = 'Link copied'; } catch { prompt('Copy this link', location.href); } };
}

// ---------- next monsoon ----------
const WHY = '<b>These are odds, not a forecast of one season.</b> We tested El Niño, the Indian Ocean, spring rain and May river flow on 21 years of floods. None of them predicted the size of the coming monsoon flood better than past records do. Ranges are set so that about 8 monsoons in 10 should fall inside them; in our test about 3 in 4 did.';
function nextSeason() {
  const n = di < 0 ? next : ds[di].next, yr = F.yearly(scope()), sv = F.severe(scope(), next.w), r = (a) => `${approx(a[1])} to ${approx(a[3])}`, odds = Math.round(sv.p * 20) * 5;
  const rank = ds.map((d, i) => ({ d, i })).sort((a, b) => b.d.next.people[2] - a.d.next.people[2]).slice(0, 12), top = Math.max(...rank.map((x) => x.d.next.people[3])), pc = (v) => `${(v / top * 100).toFixed(1)}%`;
  $('#nextB').innerHTML = `<p class="say2">Floodwater is likely to reach land where between <b>${approx(n.people[1])} and ${approx(n.people[3])}</b> people live in ${esc(scopeName())}. The middle estimate is ${approx(n.people[2])}.</p>
  <dl class="num3" style="margin-top:clamp(36px,5vw,72px)">${[['Chance of a severe year', `${odds}%`, `Like ${sv.years.slice(-3).join(', ')}`], ['At least one severe year in five', `${Math.round(F.within(sv.p, 5) * 20) * 5}%`, ''], ['All land under water, km²', `${approx(n.area[2] / 100)}`, `Likely ${approx(n.area[1] / 100)} to ${approx(n.area[3] / 100)}`], ['Cropland under water, hectares', approx(n.crop[2]), `Likely ${r(n.crop)}`]].map(([t, v, u]) => `<div><dd>${v}</dd><dt>${t}${u ? `<span class="s">${u}</span>` : ''}</dt></div>`).join('')}</dl>
  ${di < 0 ? `<div style="margin-top:clamp(56px,7vw,104px)"><div class="top2" style="margin-bottom:20px"><div><h3 style="font-size:1.9rem;letter-spacing:-.04em;max-width:20ch;line-height:1.15">Districts with the most people likely to be reached</h3><p class="mute" style="margin-top:10px">The dot is the middle estimate. The bar is the likely range.</p></div><p class="mute small" style="font-size:.95rem">${WHY}</p></div><div class="rng">${rank.map(({ d, i }) => `<a href="#" data-n="${i}"><b>${esc(d.name)}</b><i style="--a:${pc(d.next.people[1])};--b:${pc(d.next.people[3])};--m:${pc(d.next.people[2])}"></i><span>${approx(d.next.people[2])}<small>${approx(d.next.people[1])} to ${approx(d.next.people[3])}</small></span></a>`).join('')}</div></div>` : `<p class="note" style="margin-top:40px;max-width:80ch">${WHY}</p>`}`;
  const sev = yr.map((y) => sv.years.includes(y.year)), km2 = yr.map((y) => y.area / 100);
  $('#histT').textContent = `${sv.years.length} of ${F.HIST.length} monsoons were severe in ${scopeName()}. Point at a year to see the land and the people it reached.`;
  columns($('#nextC'), { labels: F.HIST, series: [{ name: 'Severe', color: '#8cc4ff', data: km2.map((v, i) => (sev[i] ? v : 0)) }, { name: 'Other', color: '#3a5f8c', data: km2.map((v, i) => (sev[i] ? 0 : v)) }], h: innerWidth < 700 ? 260 : 380, tip: (i) => `<b>${F.HIST[i]}</b>${sev[i] ? ', severe' : ''}<br>${approx(km2[i])} km² flooded<br>${approx(yr[i].people)} people on that land`, label: 'Land flooded each year', every: innerWidth < 700 ? 9 : 3 });
  $('#nextB').querySelectorAll('[data-n]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); setArea(+a.dataset.n); }; });
}

// ---------- roles ----------
$('#tabs').innerHTML = ROLES.map(([k, t]) => `<button type="button" role="tab" data-r="${k}">${t}</button>`).join('');
$('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) { role = b.dataset.r; roles(); url(); } };
$('#tabs').onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; role = ROLES[(ROLES.findIndex((r) => r[0] === role) + d + ROLES.length) % ROLES.length][0]; roles(); url(); $('#tabs [aria-selected=true]').focus(); };
const input = (k, t, u, f = 1) => `<div class="field"><label for="c-${k}">${t}</label><div class="unit"><input id="c-${k}" data-k="${k}" data-f="${f}" type="number" min="0" step="any" value="${+(calc[k] * f).toFixed(3)}"><span>${u}</span></div></div>`;
const table = (h, rows, min = 520) => `<div class="scroll"><table style="min-width:${min}px"><thead><tr>${h.map((t, i) => `<th${i && t[1] ? ' class="r"' : ''}>${t[0]}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${h[i][1] ? ' class="r"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
function roles() {
  document.querySelectorAll('#tabs button').forEach((b) => { const on = b.dataset.r === role; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; if (on) b.parentNode.scrollLeft = Math.max(0, b.offsetLeft - b.parentNode.offsetLeft - 40); });
  const x = F.exposure(scope(), sel), yr = F.yearly(scope()), el = $('#role'), n = esc(scopeName());
  if (role === 'district') {
    const hf = hitFac(), list = [...hf].sort((a, b) => b[6] - a[6] || (a[0] < b[0] ? -1 : 1) || (b[1] ? 1 : 0) - (a[1] ? 1 : 0));
    const roads = scope().flatMap((d) => d.roadNames.map((r) => ({ name: r[0], d: d.name, km: r.slice(1, 1 + (sel.year ? 3 : sel.scenario)).reduce((a, b) => a + b, 0) }))).filter((r) => r.km > 0.5).sort((a, b) => b.km - a.km).slice(0, 8);
    el.innerHTML = (di < 0 ? '<p class="note" style="margin-bottom:20px">Choose a district on the map panel to get its own list. Statewide results are shown now.</p>' : '') + `<div class="two"><div><h3>Places to check first</h3><p class="mute small" style="margin:4px 0 8px">${fmt(hf.length)} mapped schools and health facilities in or beside this land, with the chance that the ground there floods next monsoon. Many real ones are not on the map.</p>${hf.length ? table([['Place'], ['Type'], ['Chance', 1]], list.slice(0, 10).map((f) => [esc(f[1] || 'No name mapped'), f[0] === 'h' ? 'Health' : 'School', f[6] + '%']), 300) : '<p>None mapped at risk here.</p>'}</div>
    <div><h3>Main roads likely to be cut</h3><p class="mute small" style="margin:4px 0 8px">Length in or beside flooded land. Raised embankments may stay dry.</p>${roads.length ? table([['Road'], ['District'], ['Length', 1]], roads.map((r) => [esc(r.name), esc(r.d), r.km.toFixed(1) + ' km']), 300) : '<p>None mapped at risk here.</p>'}</div></div>
    <h3 style="margin:28px 0 8px">Draft alert for your review</h3><textarea id="msg" rows="6" aria-label="Draft alert"></textarea><button type="button" class="btn alt sm" id="copyMsg" style="margin-top:10px">Copy draft</button>`;
    $('#msg').value = draft(x, hf); $('#copyMsg').onclick = async () => { try { await navigator.clipboard.writeText($('#msg').value); $('#copyMsg').textContent = 'Copied'; } catch { $('#msg').select(); } };
  } else if (role === 'home') {
    const c = CARE[lang];
    el.innerHTML = `<div class="seg noprint" style="max-width:340px;margin-bottom:18px">${Object.entries(CARE).map(([k, v]) => `<button type="button" data-l="${k}" aria-pressed="${k === lang}" lang="${k}">${v.name}</button>`).join('')}</div><div lang="${lang}"><p class="note" style="margin-bottom:18px">${c.check}</p><div class="two">${c.parts.map(([h, l]) => `<div><h3 style="margin-bottom:8px">${h}</h3><ul class="todo">${l.map((t) => `<li>${t}</li>`).join('')}</ul></div>`).join('')}</div></div>`;
    el.querySelector('.seg').onclick = (e) => { const b = e.target.closest('button'); if (b) { lang = b.dataset.l; roles(); } };
  } else if (role === 'farm') {
    const s = st.find((q) => q.id === (di < 0 ? 'guwahati' : ds[di].stations[0])), bad = yr.reduce((a, b) => (b.crop > a.crop ? b : a)), risky = Object.entries(s.seasons).map(([y, a]) => [y, a.findIndex((v) => v >= s.rp[2]), a.findLastIndex((v) => v >= s.rp[2])]).filter((r) => r[1] >= 0), d = (i) => day(new Date(Date.UTC(2025, 4, 1 + i)).toISOString().slice(0, 10));
    el.innerHTML = `<h3>Cropland under water in ${n}, each monsoon</h3><p class="mute small">Hectares, matched to the flooded area ISRO measured to 2023. Later years are our estimate. Worst year: ${bad.year}, about ${approx(bad.crop)} ha.</p><div class="chart" id="cropC" style="margin:10px 0 24px"></div><div class="two"><div><h3 style="margin-bottom:8px">When the river is dangerous</h3><p>${risky.length ? `In the ${Object.keys(s.seasons).length} seasons we hold, ${esc(s.river)} at ${esc(s.name)} crossed flood level in ${risky.length}. The earliest crossing was ${d(Math.min(...risky.map((r) => r[1])))} and the latest was ${d(Math.max(...risky.map((r) => r[2])))}.` : `${esc(s.river)} at ${esc(s.name)} did not cross flood level in the seasons we hold.`}</p><p style="margin-top:10px">Check your own field: click it on the map to see which years it flooded.</p></div>
    <div><h3 style="margin-bottom:8px">What to do</h3><ul class="todo"><li>On land with a chance above 50%, plan for a crop before or after the flood season.</li><li>On land with a 1 in 4 chance, ask your Krishi Vigyan Kendra about Ranjit Sub-1, Bahadur Sub-1 or Swarna Sub-1 rice. Assam Agricultural University reports Ranjit and Bahadur Sub-1 survive up to about 12 days under water.</li><li>After water drains, ask your KVK about the extra nitrogen and potassium dose AAU advises 5 to 7 days later.</li><li>Photograph damage with the date and report it to the circle office. State relief applies when crop loss is 33% or more; ask for the current rate.</li></ul></div></div>`;
    columns($('#cropC'), { labels: F.HIST, series: [{ name: 'Cropland flooded', color: '#1c67d8', data: yr.map((y) => y.crop) }], unit: 'ha', label: 'Cropland flooded each year', every: innerWidth < 520 ? 9 : 3 });
  } else if (role === 'relief') {
    const ev = sel.year || F.worstYear(scope()).year, e0 = F.exposure(scope(), { year: ev }), r = F.relief(e0.people, calc), rank = ds.map((d) => ({ d, x: F.exposure([d], { year: ev }) })).sort((a, b) => b.x.people - a.x.people).slice(0, di < 0 ? 12 : 6);
    el.innerHTML = `<h3>What ${n} would need if ${ev} happened again</h3><p class="mute">${sel.year ? '' : `${ev} reached the most people here since 1998. Replay another year to change it. `}About ${approx(e0.people)} people lived on the flooded land. Change the planning figures to match your experience.</p><div class="calc">${input('share', 'Need shelter', '% of people', 100)}${input('days', 'Days to cover', 'days')}${input('evac', 'Need boats', '% of people', 100)}${input('seats', 'Seats per boat', 'people')}${input('trips', 'Trips per boat', 'in total')}</div><dl class="stats">${[['People in shelters', approx(r.shelter)], ['Safe water', `${approx(r.water)} <small>litres, at 15 a person a day</small>`], ['Meals', `${approx(r.meals)} <small>at 3 a person a day</small>`], ['Shelter floor', `${approx(r.space)} <small>m², at 3.5 a person</small>`], ['Boats', approx(r.boats)]].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl><p class="small mute" style="margin-top:8px">Water and floor space follow Sphere minimums.</p>
    <h3 style="margin:28px 0 8px">Districts by people on flooded land, ${ev}</h3>${table([['District'], ['People', 1], ['Cropland, ha', 1], ['Share of all people', 1]], rank.map(({ d, x: e }) => [`<a href="#" data-d="${ds.indexOf(d)}">${esc(d.name)}</a>`, approx(e.people), approx(e.crop), Math.round(e.people / Math.max(1, d.people.reduce((a, b) => a + b, 0)) * 100) + '%']), 420)}`;
    el.querySelectorAll('[data-d]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); setArea(+a.dataset.d); }; });
  } else {
    const avg = yr.reduce((a, b) => a + b.crop, 0) / yr.length, loss = (h) => h * calc.cropValue * calc.cropLoss / 1e7, worst = [...yr].sort((a, b) => b.crop - a.crop);
    el.innerHTML = `<h3>Crop loss in ${n} averages about ₹${approx(loss(avg))} crore a year</h3><p class="mute">Every monsoon from 1998 to 2025, using your crop value and damage rate. This is an exposure estimate for screening, not a premium.</p><div class="calc">${input('cropValue', 'Crop value', '₹/ha')}${input('cropLoss', 'Lost when flooded', '%', 100)}</div>${table([['Monsoon'], ['Cropland flooded, ha', 1], ['Estimated loss, ₹ crore', 1], ['People on flooded land', 1]], worst.slice(0, 10).map((y) => [y.year, approx(y.crop), approx(loss(y.crop)), approx(y.people)]), 480)}
    <button type="button" class="btn alt sm" id="csvY" style="margin:14px 0 26px">Download all districts and years</button><h3 style="margin-bottom:8px">Before you build or insure a site</h3><ul class="todo"><li>Search or click the site on the map. You get its chance of flooding, the years radar saw water and its height above the nearest drainage.</li><li>Treat land with a 1 in 10 chance or more as unsuitable for substations, warehouses and hospitals unless raised.</li><li>For a final design, commission a hydraulic study with surveyed river sections.</li></ul>`;
    $('#csvY').onclick = () => download('niriksh-flood-districts-1998-2025.csv', csv([['District', 'Year', 'People on flooded land', 'Cropland flooded ha', 'Land flooded ha', 'Basis'], ...ds.flatMap((d) => d.hist.map((y, i) => [d.name, F.HIST[i], ...y, F.HIST[i] > F.MEASURED ? 'Niriksh estimate' : 'ISRO measured area']))]));
  }
  el.querySelectorAll('[data-k]').forEach((i) => { i.onchange = () => { const v = parseFloat(i.value); if (v >= 0 && (v > 0 || !['seats', 'trips'].includes(i.dataset.k))) calc[i.dataset.k] = v / i.dataset.f; roles(); }; });
}
function draft(x, hf) {
  const ids = di < 0 ? st.map((s) => s.id) : ds[di].stations, o = fc ? ids.map((i) => ({ s: st.find((s) => s.id === i), o: fc[i].o })).filter((v) => v.o).sort((a, b) => b.o.level - a.o.level)[0] : null;
  const river = !o ? 'The live river forecast is not available.' : o.o.level >= 2 ? `${o.s.river} at ${o.s.name}: ${LEVEL[o.o.level].toLowerCase()}, around ${day(o.o.crossDay)}.` : `${o.s.river} at ${o.s.name}: no flooding expected before ${day(o.o.end)}.`;
  return `DRAFT, NOT OFFICIAL. Check with CWC and ASDMA before sending.\n${scopeName()}, ${day(todayIST(), { day: 'numeric', month: 'long', year: 'numeric' })}\nRiver outlook: ${river}\n${sel.year ? `In ${sel.year}, floodwater reached land where about ${approx(x.people)} people live.` : `About ${approx(x.people)} people live on land ${F.SCENARIOS[sel.scenario - 1].land}.`} ${fmt(hf.length)} mapped schools and health facilities are in or beside it.\nAction: check shelters, boats, drinking water and medicines. Move patients, elderly people and livestock from low land first.\nHelp: 112, district 1077, state 1070.`;
}

// ---------- one place ----------
async function checkPlace(lat, lon, name) {
  const i = F.districtAt(ds, lat, lon); if (i < 0) return status('That place is outside Assam.', true); status('');
  const [px, py] = F.toPx(lat, lon), X = Math.floor(px), Y = Math.floor(py), cv = document.createElement('canvas'); cv.width = cv.height = 5; const g = cv.getContext('2d', { willReadFrequently: true });
  try { for (let a = (X - 2) >> 8; a <= (X + 2) >> 8; a++) for (let b = (Y - 2) >> 8; b <= (Y + 2) >> 8; b++) if (have.has(`${a}_${b}`)) g.drawImage(await image(`data/assam/tiles/${a}_${b}.png`), a * 256 - X + 2, b * 256 - Y + 2); } catch { return status('The map tile for that place did not load. Try again.', true); }
  const d = g.getImageData(0, 0, 5, 5).data, near = []; for (let k = 0; k < 25; k++) near.push(d[k * 4 + 3] ? F.decode(d[k * 4], d[k * 4 + 1], d[k * 4 + 2]) : null);
  const v = F.placeVerdict(near[12], near), dry = fac.filter((f) => !f[5]).map((f) => ({ f, d: km(lat, lon, f[3], f[2]) })).sort((a, b) => a.d - b.d).slice(0, 3);
  const low = v.cls === 0 && v.height != null && v.height <= 1.5, pc = (p) => (p > 0.95 ? 'more than 95' : p >= 0.1 ? Math.round(p * 20) * 5 : Math.max(1, Math.round(p * 100)));
  const odd = (p) => (p > 0.95 ? '' : 'about ') + pc(p) + '%';
  const T = v.water ? 'This spot is in a river or permanent water' : v.cls ? `${v.p > 0.95 ? 'A' : 'About a'} ${pc(v.p)}% chance of flooding here next monsoon` : low ? 'Flooding is unlikely here, but the ground is low' : 'River flooding is unlikely here: under 2% next monsoon';
  pin.clearLayers(); L.marker([lat, lon], { icon: L.divIcon({ className: '', html: '<span class="st" style="background:#f7a823;width:22px;height:22px"></span>', iconSize: [22, 22] }), keyboard: false }).addTo(pin);
  place = { lat, lon, name }; const sec = $('#placeSec'); sec.hidden = false;
  sec.innerHTML = `<div><button type="button" class="x noprint" id="shut" aria-label="Close this place">×</button><p class="mute">${esc(name || `${lat.toFixed(4)}, ${lon.toFixed(4)}`)}, ${esc(ds[i].name)}</p><h2>${T}</h2><p>${v.cls && !v.water ? `Over five monsoons the chance of at least one flood is <b>${odd(F.within(v.p, 5))}</b>, and over ten it is <b>${odd(F.within(v.p, 10))}</b>. ` : ''}${v.years.length ? `Radar saw floodwater within about 150 m in <b>${v.years.join(', ')}</b>.` : 'Radar saw no floodwater within about 150 m in the monsoons of 2017 to 2024.'}${v.height != null && !v.water ? ` The ground is <b>${v.height >= 25 ? 'more than 25' : v.height < 1 ? 'less than 1' : 'about ' + v.height.toFixed(0)} m</b> above the nearest drainage level.` : ''}${low ? ' Treat it as at risk in an extreme year.' : ''} ${v.cls === 0 ? 'Heavy rain can still flood streets and low yards, and a broken embankment can flood new land.' : ''}</p>${dry.length ? `<p style="margin-top:10px">Nearest mapped places outside flood-prone land: ${dry.map(({ f, d: k }) => `${esc(f[1] || (f[0] === 'h' ? 'health facility' : 'school'))} (${k.toFixed(1)} km)`).join('; ')}. Ask your gaon burha or circle office which shelter is official.</p>` : ''}<div class="row noprint" style="margin-top:14px"><button type="button" class="btn alt sm" id="toHome">What to do at home</button><button type="button" class="btn alt sm" id="toDist">See ${esc(ds[i].name)}</button></div></div>`;
  $('#rail').scrollTop = 0; $('#shut').onclick = () => { sec.hidden = true; place = null; pin.clearLayers(); url(); };
  $('#toHome').onclick = () => { role = 'home'; roles(); $('#roleSec').scrollIntoView(); }; $('#toDist').onclick = () => setArea(i); url();
}
map.on('click', (e) => checkPlace(e.latlng.lat, e.latlng.lng));
async function find() {
  const q = $('#q').value.trim(), ul = $('#hits'); ul.hidden = true; if (!q) return; status('Searching…');
  try {
    const r = (await getJSON(`https://nominatim.openstreetmap.org/search?format=json&limit=8&countrycodes=in&viewbox=89.6,28.1,96.1,24&bounded=1&q=${encodeURIComponent(q)}`)).filter((h) => F.districtAt(ds, +h.lat, +h.lon) >= 0);
    if (!r.length) return status(`No place called “${q}” found in Assam. Try the nearest town, or click the map.`, true);
    status('Choose the right place from the list.'); ul.innerHTML = r.map((h, i) => `<li><button type="button" data-i="${i}">${esc(h.display_name)}</button></li>`).join(''); ul.hidden = false;
    ul.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; const h = r[b.dataset.i]; ul.hidden = true; go(+h.lat, +h.lon, 13); checkPlace(+h.lat, +h.lon, h.display_name.split(',')[0]).then(() => $('#placeSec').scrollIntoView({ block: 'nearest' })); };
  } catch { status('Place search is not responding. Click the map instead.', true); }
}
$('#find').onclick = find; $('#q').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } }; $('#form').onsubmit = (e) => e.preventDefault();
$('#gps').onclick = () => { if (!navigator.geolocation) return status('This browser cannot share your location. Click the map instead.', true); status('Finding you…'); navigator.geolocation.getCurrentPosition(({ coords: c }) => { go(c.latitude, c.longitude, 14); checkPlace(c.latitude, c.longitude, 'Your location'); }, () => status('Your location is blocked or not available. Click the map instead.', true), { timeout: 15000 }); };

// ---------- state ----------
function url() { const q = new URLSearchParams(); if (di >= 0) q.set('d', ds[di].name); sel.year ? q.set('year', sel.year) : q.set('s', sel.scenario); q.set('role', role); if (place) q.set('at', `${place.lat.toFixed(5)},${place.lon.toFixed(5)}`); history.replaceState(null, '', '?' + q); }
function setArea(i) { di = i; $('#district').value = i; fit(i >= 0 ? polys[i].getBounds() : STATE); if (i >= 0) riv = ds[i].stations[0]; update(); rivers(); $('#head').scrollIntoView({ block: 'nearest' }); }
function update() { drawBorders(); nextSeason(); drawLegend(); drawFac(); drawOverview(); tiles.redraw(); head(); roles(); url(); document.querySelectorAll('#scen input').forEach((r) => { r.checked = !sel.year && +r.value === sel.scenario; }); $('#replay').value = sel.year || ''; }
$('#scen').insertAdjacentHTML('beforeend', F.SCENARIOS.map((s) => `<label><input type="radio" name="sc" value="${s.id}"><span><b>${s.name}</b><small>${s.freq}</small></span><i style="background:${COL[s.id]}"></i></label>`).join(''));
$('#scen').onchange = (e) => { sel = { scenario: +e.target.value, year: null }; update(); };
$('#replay').insertAdjacentHTML('beforeend', [...F.YEARS].reverse().map((y) => `<option>${y}</option>`).join(''));
$('#replay').onchange = (e) => { const y = +e.target.value; sel = y ? { scenario: 2, year: y } : { scenario: 2, year: null }; if (y && st[0].seasons[y]) season = String(y); update(); rivers(); };
const order = ds.map((d, i) => i).sort((a, b) => ds[a].name.localeCompare(ds[b].name)); $('#district').insertAdjacentHTML('beforeend', order.map((i) => `<option value="${i}">${esc(ds[i].name)}</option>`).join(''));
$('#district').onchange = (e) => setArea(+e.target.value);
$('#trust').innerHTML = `<dl class="num3">${val.summary.map((v) => `<div><dd>${esc(v.ours)}</dd><dt>${esc(v.what)}${v.base.length > 1 && v.base !== '0%' ? `<span class="s">Simple rule: ${esc(v.base)}</span>` : ''}</dt></div>`).join('')}</dl>
<div class="split" style="margin-top:clamp(40px,5vw,72px)"><ul class="todo"><li><b>Nobody can name next year’s flood yet.</b> The odds come from 28 past monsoons, with recent years counted more.</li><li><b>It cannot see embankment breaches.</b> In June 2022 Silchar flooded badly after a dyke was cut. Such floods appear in the odds, but the map cannot say which bank will fail.</li><li><b>It misses rain flooding in towns,</b> including most flooding in Guwahati city.</li><li><b>People are counted by the land they live on.</b> The state’s daily bulletins count people affected on one day, so they are usually lower.</li><li><b>River levels are modelled, not gauged.</b> CWC gauges always take priority.</li></ul><div><a class="btn alt" href="method.html#flood">See every test result</a></div></div>`;

if (Q.has('d')) di = ds.findIndex((d) => d.name === Q.get('d')); if (+Q.get('s') >= 1 && +Q.get('s') <= 4) sel.scenario = +Q.get('s'); if (F.YEARS.includes(+Q.get('year'))) { sel.year = +Q.get('year'); if (st[0].seasons[sel.year]) season = String(sel.year); } if (ROLES.some((r) => r[0] === Q.get('role'))) role = Q.get('role');
if (di >= 0) { fit(polys[di].getBounds()); $('#district').value = di; riv = ds[di].stations[0]; } else fit(STATE);
zoomLayers(); const at = Q.get('at')?.split(',').map(Number); update(); drawStations(); rivers(); if (at?.length === 2 && at.every(Number.isFinite)) { go(...at, 13); checkPlace(...at); }
forecast().then(() => { liveText(); drawStations(); rivers(); if (role === 'district') roles(); }, (e) => { console.warn(e); $('#live').innerHTML = '<span class="flag na">Live river outlook did not load.</span> <button type="button" class="btn alt sm" onclick="location.reload()">Try again</button>'; });
// A link to one section: go there once the results above it have their height.
import('./site.js').then((m) => m.holdHash(hash));
