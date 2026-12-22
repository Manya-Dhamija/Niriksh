// Shared header and footer. Edit the menu here and every page updates.
const here = location.pathname.split('/').pop() || 'index.html', inSol = ['solutions.html', 'sthal.html', 'solar.html', 'flood.html'].includes(here);
const cur = (h) => (h === here ? ' aria-current="page"' : '');
export const LOGO = '<svg viewBox="0 0 100 100" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="8"><circle cx="50" cy="50" r="45"/><circle cx="50" cy="50" r="25"/><circle cx="50" cy="50" r="7" fill="currentColor"/></svg>';
document.querySelector('header.top').innerHTML = `<div class="wrap"><a class="brand" href="index.html">${LOGO}Niriksh</a>
<button class="btn sm menu" type="button" aria-expanded="false" aria-controls="nav">Menu</button>
<nav id="nav" aria-label="Main"><div class="drop"${inSol ? ' data-on' : ''}><button type="button" aria-expanded="false" aria-controls="sheet">Solutions <svg viewBox="0 0 12 8" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m1 1.5 5 5 5-5"/></svg></button>
<div class="sheet" id="sheet"><a href="sthal.html"${cur('sthal.html')}><img src="img/sthal-s.webp" alt="" loading="lazy"><b>Site check</b><span>Is this plot right for your warehouse, factory or solar plant?</span></a><a href="solar.html"${cur('solar.html')}><img src="img/bhadla-s.webp" alt="" loading="lazy"><b>Solar</b><span>Find the lowest tariff you can safely bid</span></a><a href="flood.html"${cur('flood.html')}><img src="img/majuli-s.webp" alt="" loading="lazy"><b>Flood, Assam</b><span>See what the next monsoon could reach</span></a></div></div>
<a href="solutions.html"${cur('solutions.html')}>Who it’s for</a><a href="method.html"${cur('method.html')}>Method</a><a href="about.html"${cur('about.html')}>About</a><a class="cta" href="about.html#contact">Talk to us</a></nav></div>`;
const btn = document.querySelector('.menu'), nav = document.getElementById('nav'), drop = nav.querySelector('.drop'), db = drop.querySelector('button');
const toggle = (o) => { nav.classList.toggle('open', o); btn.setAttribute('aria-expanded', o); }, sheet = (o) => { drop.classList.toggle('open', o); db.setAttribute('aria-expanded', o); };
btn.onclick = () => toggle(!nav.classList.contains('open'));
nav.onclick = (e) => { if (e.target.closest('a')) { toggle(false); sheet(false); } };
db.onclick = () => sheet(!drop.classList.contains('open'));
addEventListener('click', (e) => { if (!drop.contains(e.target)) sheet(false); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') { toggle(false); sheet(false); } });
if (document.body.classList.contains('over')) { const s = () => document.body.classList.toggle('scrolled', scrollY > 40); addEventListener('scroll', s, { passive: true }); s(); }
// Fill the track behind every slider, including when scripts set the value.
const fill = (r) => r.style.setProperty('--p', `${(r.value - r.min) / (r.max - r.min) * 100}%`);
addEventListener('input', (e) => { if (e.target.type === 'range') fill(e.target); });
const all = () => document.querySelectorAll('input[type=range]').forEach(fill); all(); setTimeout(all, 300); document.addEventListener('niriksh:filled', all);
const foot = document.querySelector('footer.foot');
if (foot) foot.innerHTML = `<div class="wrap"><div class="cols"><div><a class="brand" href="index.html">${LOGO}Niriksh</a><p class="say">Simulate the decision first. Then spend the money.</p></div>
<div><h4>Solutions</h4><a href="sthal.html">Site check</a><a href="solar.html">Solar</a><a href="flood.html">Flood, Assam</a><a href="solutions.html">Who it’s for</a></div>
<div><h4>Trust</h4><a href="method.html">Method and accuracy</a><a href="method.html#data">Data and licences</a><a href="https://github.com/Manya-Dhamija/Niriksh">Source code</a></div>
<div><h4>Company</h4><a href="about.html">About</a><a href="about.html#contact">Contact</a></div></div>
<div class="legal"><p>© 2026 Niriksh. Early release. Solar results are for screening and do not replace a bankable yield study. Flood results are not official warnings: follow ASDMA, CWC and your district administration.</p><p>Satellite photographs contain modified Copernicus Sentinel data, 2022 to 2024.</p></div></div>`;
// Section links: mark the section on screen.
const jump = document.querySelector('.jump');
if (jump) {
  const L = [...jump.querySelectorAll('a')].map((a) => [a, document.querySelector(a.hash)]).filter((x) => x[1]); let on;
  const mark = () => {
    const hit = L.filter(([, s]) => s.getClientRects().length && s.getBoundingClientRect().top < innerHeight * 0.4).pop()?.[0]; if (hit === on) return;
    on?.classList.remove('on'); on = hit; if (on) { on.classList.add('on'); on.parentNode.scrollTo({ left: on.offsetLeft - 40 }); }
  };
  addEventListener('scroll', mark, { passive: true }); mark();
}
// A link to a section of a page that is still filling in: keep the section in view while content above it loads, until the reader scrolls.
export function holdHash(h = location.hash) {
  const el = /^#[\w-]+$/.test(h) && document.querySelector(h); if (!el) return;
  const go = () => el.scrollIntoView({ behavior: 'instant' }), ro = new ResizeObserver(go), stop = () => { ro.disconnect(); ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach((e) => removeEventListener(e, stop)); };
  ro.observe(document.body); ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach((e) => addEventListener(e, stop, { passive: true })); setTimeout(stop, 6000); go();
}
if (location.pathname.endsWith('method.html')) holdHash();
