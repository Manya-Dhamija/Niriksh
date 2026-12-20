import { $, fmt, approx, getJSON } from './ui.js';
import { YEARS, decode, yearly } from './flood-engine.js';
import * as S from './solar-engine.js';
const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };

// ---------- hero: eight real monsoons over the real river ----------
const ICON = { pause: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3 2h3.5v12H3zM9.5 2H13v12H9.500z"/></svg>', play: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 1.500 14 8 4 14.500z"/></svg>' };
async function hero() {
  // Each pixel holds eight bits, one for each monsoon. A pixel covers 35 m by 35 m.
  const img = await load('img/majuli-years.png'), cv = $('#water'), W = cv.width, H = cv.height, c = cv.getContext('2d', { willReadFrequently: true });
  c.drawImage(img, 0, 0); const px = c.getImageData(0, 0, W, H).data, bits = new Uint8Array(W * H), amt = new Float32Array(W * H), im = c.createImageData(W, H), area = new Array(8).fill(0);
  for (let i = 0; i < bits.length; i++) { bits[i] = px[i * 4]; for (let y = 0; y < 8; y++) if (bits[i] >> y & 1) area[y]++; im.data[i * 4] = 92; im.data[i * 4 + 1] = 176; im.data[i * 4 + 2] = 255; }
  let yi = 5, raf = 0, timer = 0; const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const step = () => { let busy = false; for (let i = 0; i < bits.length; i++) { const t = bits[i] >> yi & 1, d = t - amt[i]; if (d) { busy = true; amt[i] = Math.abs(d) < 0.04 ? t : amt[i] + d * (calm ? 1 : 0.16); } im.data[i * 4 + 3] = amt[i] * 205; } c.putImageData(im, 0, 0); raf = busy ? requestAnimationFrame(step) : 0; };
  $('#yrs').innerHTML = YEARS.map((y, i) => `<button type="button" data-i="${i}">${y}</button>`).join('');
  const show = (i) => { yi = i; document.querySelectorAll('#yrs button').forEach((b, k) => b.setAttribute('aria-pressed', k === i)); $('#repT').textContent = `${fmt(Math.round(area[i] * 0.001225))} km² flooded around here in ${YEARS[i]}`; if (!raf) raf = requestAnimationFrame(step); };
  const run = (on) => { clearInterval(timer); timer = on ? setInterval(() => { if (!document.hidden && scrollY < innerHeight) show((yi + 1) % 8); }, 3200) : 0; $('#play').innerHTML = on ? ICON.pause : ICON.play; $('#play').setAttribute('aria-label', on ? 'Pause the replay' : 'Play the replay'); };
  $('#play').onclick = () => run(!timer); $('#yrs').onclick = (e) => { const b = e.target.closest('button'); if (b) { run(false); show(+b.dataset.i); } };
  show(5); run(!calm);
}
hero().catch(() => { $('#repT').textContent = 'The flood replay did not load. Reload the page to try again.'; $('#play').hidden = true; });

// ---------- Assam by year ----------
async function assam() {
  const [img, { districts }] = await Promise.all([load('data/assam/overview.png'), getJSON('data/assam/districts.json')]), tot = yearly(districts), top = Math.max(...tot.map((t) => t.area));
  const off = new OffscreenCanvas(img.width, img.height), g = off.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const W = img.width, src = g.getImageData(0, 0, W, img.height).data; let x0 = W, x1 = 0, y0 = 1e4, y1 = 0;
  for (let i = 0; i < src.length; i += 4) if (src[i] !== 255) { const x = (i / 4) % W, y = (i / 4 / W) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const cv = $('#assam'), w = x1 - x0 + 1, h = y1 - y0 + 1; cv.width = w; cv.height = h; const c = cv.getContext('2d');
  $('#bars').innerHTML = tot.map((t, i) => `<button type="button" data-i="${i}" aria-label="${t.year}, ${approx(t.area / 100)} square kilometres"><i style="height:${t.area / top * 150}px"></i>${t.year}</button>`).join('');
  const draw = (yi) => {
    const im = c.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const s = ((y + y0) * W + x + x0) * 4, p = decode(src[s], src[s + 1], src[s + 2]); if (!p) continue;
      im.data.set([...(p.bits >> yi & 1 ? [124, 190, 255] : p.use === 3 ? [58, 104, 150] : [42, 51, 46]), 255], (y * w + x) * 4);
    }
    c.putImageData(im, 0, 0); const t = tot[yi]; document.querySelectorAll('#bars button').forEach((b, i) => b.setAttribute('aria-pressed', i === yi));
    $('#yrOut').textContent = `${approx(t.area / 100)} km²`; $('#yrSub').textContent = `flooded at some point in the ${t.year} monsoon. About ${approx(t.people)} people live on that land.`;
  };
  $('#floCard').textContent = `${fmt(tot[5].people / 1e5, 0)} lakh`; $('#bars').onclick = (e) => { const b = e.target.closest('button'); if (b) draw(+b.dataset.i); }; draw(5);
}
assam().catch(() => { $('#yrOut').textContent = 'Not loaded'; $('#yrSub').textContent = 'The flood record did not load. Reload the page to try again.'; $('#floCard').textContent = '–'; });

// ---------- solar: 1,000 futures ----------
async function solar() {
  const d = await getJSON('data/sample-weather.json'), p = { ...S.DEFAULTS }, sim = S.simulate(d.wx, d.lat, d.lon, p), r = S.risk(p, sim, d.clim.iav, 1000), req = [...r.req].sort((a, b) => a - b), safe = '₹' + (Math.ceil(r.bid.p90 * 100) / 100).toFixed(2);
  $('#solBid').textContent = safe; $('#miniB').textContent = safe; $('#miniO').innerHTML = Array.from({ length: 40 }, (_, i) => `<i${i < 36 ? ' class="on"' : ''}></i>`).join('');
  const lo = 2, hi = 3.5, cv = $('#dots'), c = cv.getContext('2d'); $('#axis').innerHTML = [2, 2.5, 3, 3.5].map((v) => `<span style="left:${4 + (v - lo) / (hi - lo) * 92}%">₹${v.toFixed(1)}</span>`).join('');
  const draw = () => {
    const t = +$('#bid').value, n = Math.round(req.filter((q) => q <= t).length / r.runs * 100), dpr = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; c.scale(dpr, dpr);
    const X = (v) => W * (0.04 + (v - lo) / (hi - lo) * 0.92), bins = Math.floor(W * 0.92 / (W < 500 ? 6 : 9.5)), cnt = new Array(bins).fill(0), at = req.map((q) => { const b = Math.max(0, Math.min(bins - 1, Math.floor((q - lo) / (hi - lo) * bins))); return [b, cnt[b]++, q]; }), s = Math.min(W * 0.92 / bins, (H - 34) / Math.max(...cnt)), rad = Math.min(W * 0.92 / bins, s) * 0.41;
    for (const [b, k, q] of at) { c.beginPath(); c.arc(W * 0.04 + (b + 0.5) * W * 0.92 / bins, H - 4 - (k + 0.5) * s, rad, 0, 7); c.fillStyle = q <= t ? '#0e8a6d' : '#c3cac4'; c.fill(); }
    c.fillStyle = '#121614'; c.fillRect(X(t) - 1, 26, 2, H - 26); c.font = '550 14px Geist, sans-serif'; const right = X(t) > W * 0.6; c.textAlign = right ? 'right' : 'left'; c.fillText(`Your bid ₹${t.toFixed(2)}`, X(t) + (right ? 1 : -1), 16);
    $('#bidV').textContent = '₹' + t.toFixed(2); $('#bidT').textContent = `${n >= 90 ? 'Safe. ' : n >= 60 ? 'Likely, but not safe. ' : n >= 40 ? 'A coin toss. ' : 'Avoid. '}It works in ${n} of 100 futures.`;
    $('#bidS').textContent = `To be safe in 90 of 100, bid at least ${safe} a unit. Assumes typical costs and a 10 km grid line.`;
  };
  $('#bid').oninput = draw; draw(); new ResizeObserver(draw).observe(cv.parentElement);
  // one column a day, one row an hour, local time
  const hc = $('#heat'), g = hc.getContext('2d'), im = g.createImageData(365, 24), mx = Math.max(...sim.hourly);
  for (let i = 0; i < sim.hourly.length; i++) { const l = Math.floor(i + sim.tz), day = Math.floor(l / 24), h = l % 24; if (day > 364) continue; const v = sim.hourly[i] / mx; im.data.set([28 + 227 * Math.min(1, v * 1.5), 24 + 190 * v ** 1.25, 18 + 70 * v ** 3, 255], (h * 365 + day) * 4); }
  for (let i = 3; i < im.data.length; i += 4) if (!im.data[i]) im.data.set([28, 24, 18, 255], i - 3); g.putImageData(im, 0, 0);
}
requestAnimationFrame(() => setTimeout(() => solar().catch(() => { $('#bidT').textContent = 'The example did not load. Open the solar simulator instead.'; $('#solBid').textContent = '–'; }), 50));

// ---------- published accuracy ----------
Promise.all([getJSON('data/validation-solar.json'), getJSON('data/validation-flood.json')]).then(([s, f]) => {
  const a = s.flatMap((x) => [x.fixed.diff, x.tracker.diff]), m = (k) => Math.round(f.reduce((t, v) => t + v[k], 0) / f.length * 100);
  [Math.ceil(Math.max(...a.map(Math.abs))), m('hit'), m('right')].forEach((v, i) => { document.querySelectorAll('#score dd')[i].textContent = v + '%'; });
}).catch(() => {});
