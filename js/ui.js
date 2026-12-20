// Small helpers shared by the tools: formatting, fetch with retry, SVG charts.
export const $ = (s, r = document) => r.querySelector(s);
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (v, d = 0) => Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
/** Round people and areas so estimates do not look more exact than they are. */
export const approx = (v) => { if (v < 10) return fmt(v); const p = Math.pow(10, Math.max(0, Math.floor(Math.log10(v)) - 1)); return fmt(Math.round(v / p) * p); };
export async function getJSON(url, { tries = 3, timeout = 45000, ...opt } = {}) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(timeout) });
      if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
      return await r.json();
    } catch (e) { if (i >= tries - 1 || e.status === 400) throw e; await new Promise((r) => setTimeout(r, 1500 * (i + 1))); }
  }
}
export function download(name, text, type = 'text/csv') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: type + ';charset=utf-8' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
export const csv = (rows) => rows.map((r) => r.map((c) => { let s = String(c ?? ''); if (/^[=+@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n');

function ticks(max, n = 4) { const raw = max / n, p = Math.pow(10, Math.floor(Math.log10(raw))); const s = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw); const t = []; for (let v = 0; v <= max + 1e-9; v += s) t.push(v); return t; }
/** Draw now and again whenever the container changes width. */
export function responsive(el, draw) { if (el._ro) el._ro.disconnect(); let w = 0; el._ro = new ResizeObserver(() => { const n = el.clientWidth; if (n && n !== w) { w = n; draw(n); } }); el._ro.observe(el); if (el.clientWidth) { w = el.clientWidth; draw(w); } }
function hover(el, n, xOf, html, y = 10) {
  const tip = document.createElement('div'); tip.className = 'tip'; el.append(tip); const svg = el.querySelector('svg');
  const line = svg.querySelector('.cross');
  svg.onpointermove = (e) => {
    const r = svg.getBoundingClientRect(), x = e.clientX - r.left; let b = 0, d = 1e9;
    for (let i = 0; i < n; i++) { const k = Math.abs(xOf(i) - x); if (k < d) { d = k; b = i; } }
    tip.innerHTML = html(b); tip.style.opacity = 1; const half = tip.offsetWidth / 2;
    tip.style.left = Math.max(half, Math.min(r.width - half, xOf(b))) + 'px'; tip.style.top = y + 'px';
    if (line) { line.setAttribute('x1', xOf(b)); line.setAttribute('x2', xOf(b)); line.style.opacity = 1; }
  };
  svg.onpointerleave = () => { tip.style.opacity = 0; if (line) line.style.opacity = 0; };
}
/** Stacked columns. series: [{name,color,data}] */
export function columns(el, { labels, series, unit = '', h = 230, label, every = 1, dec = 0, tip }) {
  responsive(el, (W) => {
    const L = 46, B = 26, T = 34, iw = W - L - 4, ih = h - T - B, tot = labels.map((_, i) => series.reduce((s, r) => s + r.data[i], 0));
    const tk = ticks(Math.max(...tot) * 1.02 || 1), max = Math.max(tk.at(-1), ...tot), y = (v) => T + ih * (1 - v / max), bw = iw / labels.length, w = Math.min(bw - 2, 34);
    let s = tk.map((t) => `<line x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="var(--grid,#e6e9e5)"/><text x="${L - 7}" y="${y(t) + 4}" text-anchor="end">${fmt(t, t % 1 ? 1 : 0)}</text>`).join('');
    labels.forEach((lb, i) => { let base = 0; const x = L + bw * i + (bw - w) / 2;
      const live = series.filter((r) => r.data[i] > 0);
      live.forEach((r, k) => { const v = r.data[i], y1 = y(base + v), hh = Math.max(0, y(base) - y1 - (k ? 2 : 0)); s += `<rect x="${x}" y="${y1}" width="${w}" height="${hh}" rx="${k === live.length - 1 ? Math.min(3, hh / 2) : 0}" fill="${r.color}"/>`; base += v; });
      if (i % every === 0) s += `<text x="${x + w / 2}" y="${h - 7}" text-anchor="middle">${lb}</text>`; });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(label)}">${s}</svg>`;
    hover(el, labels.length, (i) => L + bw * (i + 0.5), (i) => tip ? tip(i) : `<b>${labels[i]}</b>` + series.map((r) => `<br>${r.name}: ${fmt(r.data[i], dec)} ${unit}`).join(''), T + 8);
  });
}
/** One dot for each simulated future, placed by the tariff it needs. Returns a function that redraws at a new bid. */
export function dots(el, axis, values, safe) {
  const req = [...values].sort((a, b) => a - b), q = (f) => req[Math.floor(req.length * f)], lo = Math.floor(q(0.002) * 20 - 1) / 20, hi = Math.ceil(q(0.99) * 20 + 2) / 20; let bid = lo;
  const pos = (v) => 0.04 + (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * 0.92, st = ticks(hi - lo, 6)[1], tk = []; for (let t = Math.ceil(lo / st) * st; t <= hi; t += st) tk.push(t);
  axis.innerHTML = tk.map((v) => `<span style="left:${pos(v) * 100}%">₹${v.toFixed(st < 0.1 ? 2 : st % 0.1 > 0.01 && st % 0.1 < 0.09 ? 2 : 1)}</span>`).join('');
  const draw = () => {
    const c = el.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1), W = el.clientWidth, H = el.clientHeight; if (!W) return; el.width = W * dpr; el.height = H * dpr; c.scale(dpr, dpr);
    const bins = Math.floor(W * 0.92 / (W < 500 ? 6 : 9.5)), cnt = new Array(bins).fill(0), at = req.map((v) => { const b = Math.max(0, Math.min(bins - 1, Math.floor((v - lo) / (hi - lo) * bins))); return [b, cnt[b]++, v]; }), w = W * 0.92 / bins, s = Math.min(w, (H - 56) / Math.max(...cnt)), rad = Math.min(w, s) * 0.41;
    for (const [b, k, v] of at) { c.beginPath(); c.arc(W * 0.04 + (b + 0.5) * w, H - 4 - (k + 0.5) * s, rad, 0, 7); c.fillStyle = v <= bid ? '#0e8a6d' : '#c3cac4'; c.fill(); }
    const mark = (v, text, color, top) => { const x = W * pos(v), r = x > W * 0.6; c.fillStyle = color; c.fillRect(x - 1, top + 10, 2, H - top - 10); c.font = '550 14px Geist, sans-serif'; c.textAlign = r ? 'right' : 'left'; c.fillText(text, x + (r ? 1 : -1), top); };
    mark(safe, `Safe bid ₹${safe.toFixed(2)}`, '#a85a00', 36); mark(bid, `Your bid ₹${bid.toFixed(2)}`, '#121614', 14);
  };
  el._ro?.disconnect(); el._ro = new ResizeObserver(draw); el._ro.observe(el.parentElement);
  return { lo, hi, set: (v) => { bid = v; draw(); return Math.round(req.filter((x) => x <= v).length / req.length * 100); } };
}
/** Every hour of a year: one column a day, one row an hour, local time. */
export function heat(el, hourly, tz, text) {
  const g = el.getContext('2d'), im = g.createImageData(365, 24), mx = Math.max(...hourly), at = new Float32Array(365 * 24); el.width = 365; el.height = 24;
  for (let i = 0; i < hourly.length; i++) { const l = ((Math.floor(i + tz) % 8760) + 8760) % 8760; at[l] = hourly[i]; }
  for (let d = 0; d < 365; d++) for (let h = 0; h < 24; h++) { const v = at[d * 24 + h] / mx; im.data.set([28 + 227 * Math.min(1, v * 1.5), 24 + 190 * v ** 1.25, 18 + 70 * v ** 3, 255], (h * 365 + d) * 4); }
  g.putImageData(im, 0, 0);
  const box = el.parentElement; box.querySelector('.tip')?.remove(); const tip = document.createElement('div'); tip.className = 'tip'; box.append(tip);
  el.onpointermove = (e) => { const r = el.getBoundingClientRect(), d = Math.max(0, Math.min(364, Math.floor((e.clientX - r.left) / r.width * 365))), h = Math.max(0, Math.min(23, Math.floor((e.clientY - r.top) / r.height * 24))); tip.textContent = `${new Date(Date.UTC(2025, 0, 1 + d)).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' })}, ${h}:00: ${text(at[d * 24 + h])}`; tip.style.opacity = 1; const half = tip.offsetWidth / 2; tip.style.left = Math.max(half, Math.min(r.width - half, e.clientX - r.left)) + 'px'; tip.style.top = e.clientY - r.top - 8 + 'px'; };
  el.onpointerleave = () => { tip.style.opacity = 0; };
}
/** Horizontal bars as HTML, readable without hover. rows: [{name,v,text}] */
export function hbars(el, rows, color) { const m = Math.max(...rows.map((r) => r.v), 1e-9); el.innerHTML = rows.map((r) => `<div class="hb"><span>${esc(r.name)}</span><div><i style="width:${Math.max(0.5, r.v / m * 100)}%;background:${color}"></i></div><b class="num">${esc(r.text)}</b></div>`).join(''); }
/** River hydrograph: band, median, normal range and threshold lines. */
export function hydrograph(el, { days, mid, lo, hi, clim, climLabel = 'Normal for the date', lines = [], label, h = 280, today = -1, midLabel = 'Forecast' }) {
  responsive(el, (W) => {
    const L = 56, R = 8, T = 16, B = 28, all = [...mid, ...(hi || []), ...(clim || []), ...lines.map((l) => l.v)].filter((v) => v != null), tk = ticks(Math.max(...all) * 1.04), max = Math.max(tk.at(-1), Math.max(...all) * 1.04);
    const n = days.length, x = (i) => L + (W - L - R) * i / (n - 1), y = (v) => T + (h - T - B) * (1 - v / max), path = (a) => a.map((v, i) => v == null ? '' : `${i && a[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
    let s = tk.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--grid,#e6e9e5)"/><text x="${L - 7}" y="${y(t) + 4}" text-anchor="end">${t >= 1000 ? fmt(t / 1000, t % 1000 ? 1 : 0) + 'k' : fmt(t)}</text>`).join('');
    if (lo && hi) { const ix = [...mid.keys()].filter((i) => lo[i] != null && hi[i] != null); if (ix.length > 1) s += `<path d="M${ix.map((i) => `${x(i)} ${y(hi[i])}`).join('L')}L${ix.reverse().map((i) => `${x(i)} ${y(lo[i])}`).join('L')}Z" fill="#1c67d8" opacity=".18"/>`; }
    if (clim) s += `<path d="${path(clim)}" fill="none" stroke="#858f89" stroke-width="2" stroke-dasharray="2 4"/>`;
    let last = -99; for (const l of [...lines].sort((a, b) => b.v - a.v)) { const Y = y(l.v); let ty = Y - 5; if (ty - last < 15) ty = last + 15; last = ty; s += `<line x1="${L}" x2="${W - R}" y1="${Y}" y2="${Y}" stroke="${l.color}" stroke-width="1.5" stroke-dasharray="6 4"/><text class="lab" x="${W - R}" y="${ty}" text-anchor="end" paint-order="stroke" stroke="var(--halo,#fff)" stroke-width="4">${esc(l.text)}</text>`; }
    if (today >= 0) s += `<line x1="${x(today)}" x2="${x(today)}" y1="${T}" y2="${h - B}" stroke="#aeb6b0"/><text x="${x(today) + 5}" y="${T + 12}">Today</text>`;
    s += `<path d="${path(mid)}" fill="none" stroke="#1c67d8" stroke-width="2.5" stroke-linejoin="round"/><line class="cross" y1="${T}" y2="${h - B}" stroke="#121614" style="opacity:0"/>`;
    const step = Math.ceil(n / (W < 500 ? 4 : 8)); const df = (d) => new Date(d + 'T00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    for (let i = 0; i < n; i += step) s += `<text x="${x(i)}" y="${h - 7}" text-anchor="${i ? 'middle' : 'start'}">${df(days[i])}</text>`;
    el.innerHTML = `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(label)}">${s}</svg>`;
    hover(el, n, x, (i) => `<b>${df(days[i])}</b><br>${midLabel}: ${mid[i] == null ? 'no data' : fmt(mid[i]) + ' m³/s'}${lo?.[i] != null ? `<br>Likely range: ${fmt(lo[i])} to ${fmt(hi[i])}` : ''}${clim ? `<br>${climLabel}: ${fmt(clim[i])}` : ''}`, T + 30);
  });
}
