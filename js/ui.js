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
export function columns(el, { labels, series, unit = '', h = 230, label, every = 1, dec = 0 }) {
  responsive(el, (W) => {
    const L = 46, B = 26, T = 34, iw = W - L - 4, ih = h - T - B, tot = labels.map((_, i) => series.reduce((s, r) => s + r.data[i], 0));
    const tk = ticks(Math.max(...tot) * 1.02 || 1), max = Math.max(tk.at(-1), ...tot), y = (v) => T + ih * (1 - v / max), bw = iw / labels.length, w = Math.min(bw - 2, 34);
    let s = tk.map((t) => `<line x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="#e6e9e5"/><text x="${L - 7}" y="${y(t) + 4}" text-anchor="end">${fmt(t, t % 1 ? 1 : 0)}</text>`).join('');
    labels.forEach((lb, i) => { let base = 0; const x = L + bw * i + (bw - w) / 2;
      const live = series.filter((r) => r.data[i] > 0);
      live.forEach((r, k) => { const v = r.data[i], y1 = y(base + v), hh = Math.max(0, y(base) - y1 - (k ? 2 : 0)); s += `<rect x="${x}" y="${y1}" width="${w}" height="${hh}" rx="${k === live.length - 1 ? Math.min(3, hh / 2) : 0}" fill="${r.color}"/>`; base += v; });
      if (i % every === 0) s += `<text x="${x + w / 2}" y="${h - 7}" text-anchor="middle">${lb}</text>`; });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(label)}">${s}</svg>`;
    hover(el, labels.length, (i) => L + bw * (i + 0.5), (i) => `<b>${labels[i]}</b>` + series.map((r) => `<br>${r.name}: ${fmt(r.data[i], dec)} ${unit}`).join(''), T + 8);
  });
}
/** Histogram of simulated outcomes with marked values. marks: [{v,text,color}] */
export function histogram(el, { values, marks, unit, label, h = 240, dec = 2, good }) {
  responsive(el, (W) => {
    const s0 = Float64Array.from(values).sort(), lo0 = s0[Math.floor(s0.length * 0.003)], hi0 = s0[Math.floor(s0.length * 0.993)];
    const mv = marks.map((m) => m.v), pad = (hi0 - lo0) * 0.05 || 0.1, lo = Math.min(lo0, ...mv) - pad, hi = Math.max(hi0, ...mv) + pad, n = W < 500 ? 26 : 44, bins = new Array(n).fill(0);
    for (const v of values) bins[Math.max(0, Math.min(n - 1, Math.floor((v - lo) / (hi - lo) * n)))]++;
    const T = 22 + marks.length * 20, B = 28, mx = Math.max(...bins), x = (v) => 8 + (v - lo) / (hi - lo) * (W - 16), bw = (W - 16) / n;
    let s = bins.map((c, i) => { const mid = lo + (i + 0.5) / n * (hi - lo), hh = (h - T - B) * c / mx; return `<rect x="${8 + i * bw + 1}" y="${h - B - hh}" width="${bw - 2}" height="${hh}" rx="${Math.min(2, hh / 2)}" fill="${good(mid) ? '#0e8a6d' : '#d3d8d3'}"/>`; }).join('');
    const st = ticks(hi - lo, W < 500 ? 3 : 6)[1]; for (let t = Math.ceil(lo / st) * st; t < hi; t += st) s += `<text x="${x(t)}" y="${h - 8}" text-anchor="middle">${t.toFixed(dec)}</text>`;
    s += `<line x1="8" x2="${W - 8}" y1="${h - B}" y2="${h - B}" stroke="#aeb6b0"/>`;
    [...marks].sort((a, b) => b.v - a.v).forEach((m, i) => { const X = x(m.v), end = X > W * 0.6, ty = 14 + i * 20; s += `<line x1="${X}" x2="${X}" y1="${ty - 4}" y2="${h - B}" stroke="${m.color}" stroke-width="2"${m.dash ? ' stroke-dasharray="5 4"' : ''}/><text class="lab" x="${X + (end ? -7 : 7)}" y="${ty + 4}" text-anchor="${end ? 'end' : 'start'}" paint-order="stroke" stroke="#fff" stroke-width="4">${esc(m.text)}</text>`; });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(label)}">${s}</svg>`;
    hover(el, n, (i) => 8 + (i + 0.5) * bw, (i) => `${(lo + i / n * (hi - lo)).toFixed(dec)} to ${(lo + (i + 1) / n * (hi - lo)).toFixed(dec)} ${unit}<br>${(bins[i] / values.length * 100).toFixed(1)}% of runs`, T + 10);
  });
}
/** Horizontal bars as HTML, readable without hover. rows: [{name,v,text}] */
export function hbars(el, rows, color) { const m = Math.max(...rows.map((r) => r.v), 1e-9); el.innerHTML = rows.map((r) => `<div class="hb"><span>${esc(r.name)}</span><div><i style="width:${Math.max(0.5, r.v / m * 100)}%;background:${color}"></i></div><b class="num">${esc(r.text)}</b></div>`).join(''); }
/** River hydrograph: band, median, normal range and threshold lines. */
export function hydrograph(el, { days, mid, lo, hi, clim, climLabel = 'Normal for the date', lines = [], label, h = 280, today = -1, midLabel = 'Forecast' }) {
  responsive(el, (W) => {
    const L = 56, R = 8, T = 16, B = 28, all = [...mid, ...(hi || []), ...(clim || []), ...lines.map((l) => l.v)].filter((v) => v != null), tk = ticks(Math.max(...all) * 1.04), max = Math.max(tk.at(-1), Math.max(...all) * 1.04);
    const n = days.length, x = (i) => L + (W - L - R) * i / (n - 1), y = (v) => T + (h - T - B) * (1 - v / max), path = (a) => a.map((v, i) => v == null ? '' : `${i && a[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
    let s = tk.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="#e9ece8"/><text x="${L - 7}" y="${y(t) + 4}" text-anchor="end">${t >= 1000 ? fmt(t / 1000, t % 1000 ? 1 : 0) + 'k' : fmt(t)}</text>`).join('');
    if (lo && hi) { const ix = [...mid.keys()].filter((i) => lo[i] != null && hi[i] != null); if (ix.length > 1) s += `<path d="M${ix.map((i) => `${x(i)} ${y(hi[i])}`).join('L')}L${ix.reverse().map((i) => `${x(i)} ${y(lo[i])}`).join('L')}Z" fill="#1c67d8" opacity=".18"/>`; }
    if (clim) s += `<path d="${path(clim)}" fill="none" stroke="#858f89" stroke-width="2" stroke-dasharray="2 4"/>`;
    let last = -99; for (const l of [...lines].sort((a, b) => b.v - a.v)) { const Y = y(l.v); let ty = Y - 5; if (ty - last < 15) ty = last + 15; last = ty; s += `<line x1="${L}" x2="${W - R}" y1="${Y}" y2="${Y}" stroke="${l.color}" stroke-width="1.5" stroke-dasharray="6 4"/><text class="lab" x="${W - R}" y="${ty}" text-anchor="end" paint-order="stroke" stroke="#fff" stroke-width="4">${esc(l.text)}</text>`; }
    if (today >= 0) s += `<line x1="${x(today)}" x2="${x(today)}" y1="${T}" y2="${h - B}" stroke="#aeb6b0"/><text x="${x(today) + 5}" y="${h - B - 6}">Today</text>`;
    s += `<path d="${path(mid)}" fill="none" stroke="#1c67d8" stroke-width="2.5" stroke-linejoin="round"/><line class="cross" y1="${T}" y2="${h - B}" stroke="#121614" style="opacity:0"/>`;
    const step = Math.ceil(n / (W < 500 ? 4 : 8)); const df = (d) => new Date(d + 'T00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    for (let i = 0; i < n; i += step) s += `<text x="${x(i)}" y="${h - 7}" text-anchor="${i ? 'middle' : 'start'}">${df(days[i])}</text>`;
    el.innerHTML = `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(label)}">${s}</svg>`;
    hover(el, n, x, (i) => `<b>${df(days[i])}</b><br>${midLabel}: ${mid[i] == null ? 'no data' : fmt(mid[i]) + ' m³/s'}${lo?.[i] != null ? `<br>Likely range: ${fmt(lo[i])} to ${fmt(hi[i])}` : ''}${clim ? `<br>${climLabel}: ${fmt(clim[i])}` : ''}`, T + 30);
  });
}
