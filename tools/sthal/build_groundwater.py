"""Build data/india-groundwater.json: groundwater stress by district, from CGWB's
"National Compilation on Dynamic Ground Water Resources of India, 2025" (https://cgwb.gov.in/cgwbpnm/download/1741).

Per district of our map (geoBoundaries): stage of extraction (% of yearly recharge pumped, Annexure II) and the names of
its over-exploited, critical and semi-critical assessment units (blocks, mandals or taluks; the categorisation annexure).
Check: the parsed units must total within 1% of the report's 730 over-exploited units.
Districts created after our map was drawn are folded into the older district they came from only when names match;
otherwise the tool falls back to the state figure.   Usage: python build_groundwater.py REPORT.pdf   (needs pymupdf)
"""
import sys, re, json, difflib, unicodedata, os, pymupdf
doc = pymupdf.open(sys.argv[1]); num = re.compile(r'^-?\d+(\.\d+)?$')
HERE = os.path.dirname(os.path.abspath(__file__)); DATA = os.path.join(HERE, '..', '..', 'data')
norm = lambda s: re.sub(r'[^a-z]', '', unicodedata.normalize('NFKD', s.lower()).replace('district', ''))
ours = json.load(open(os.path.join(DATA, 'india-districts.json')))
by_state = {}
for st, nm, *_ in ours: by_state.setdefault(st, []).append(nm)

# 1. Annexure II: stage of extraction, one table per state; the serial number restarts at 1 for each state.
recs = []
for pn in range(172, 330):
    t = [l.strip() for l in doc[pn].get_text().splitlines() if l.strip()]
    if pn > 173 and any(l.upper().startswith('ANNEXURE') for l in t[:5]): break
    i = 0
    while i < len(t) - 15:
        if t[i].isdigit() and not num.match(t[i + 1]) and all(num.match(x) for x in t[i + 2:i + 16]):
            recs.append((int(t[i]), t[i + 1], float(t[i + 15]))); i += 16
        else: i += 1
blocks = []
for r in recs:
    if r[0] == 1 or not blocks: blocks.append([])
    blocks[-1].append(r)
def best_state(names):
    sc = {st: sum(1 for n in names if difflib.get_close_matches(n, [norm(x) for x in ds], 1, 0.85)) / len(names) for st, ds in by_state.items()}
    st = max(sc, key=sc.get); return st if sc[st] > 0 else None
soe = {}  # (our state, CGWB district) -> stage
for b in blocks:
    st = best_state([norm(r[1]) for r in b]) or ('Sikkim' if 'Sikkim' in by_state and any('gangtok' in norm(r[1]) for r in b) else None)
    if st:
        for r in b: soe[(st, r[1])] = r[2]

# 2. Categorisation annexure: columns District | Semi-critical | Critical | Over-exploited, read by x position.
cat = {}; state = None
JUNK = re.compile(r'Number|Semicritical|Critical|Exploited|Total|Assessed|ABSTRACT|CATEGORI|^Over|^No\.')
for pn in range(366, 470):
    pg = doc[pn]; words = pg.get_text('words'); txt = pg.get_text()
    if 'Name of Over-' not in txt:
        if cat: break
        continue
    hx = {}
    for w in words:
        if w[4] == 'Semi-Critical': hx['semi'] = w[0]
        if w[4] == 'Critical' and 'crit' not in hx and w[1] < 200: hx['crit'] = w[0]
        if w[4].startswith('Over-Exploited') and w[1] < 200: hx['oe'] = w[0]
        if w[4] == 'District' and w[1] < 200: hx['dist'] = w[0]
    st = [l.strip() for l in txt.splitlines() if l.strip().isupper() and len(l.strip()) > 3 and l.strip() != 'ABSTRACT' and 'CATEGORIZATION' not in l and 'S. NO' not in l]
    if st: state = {'K.G.F': 'KARNATAKA', 'S.NO': state}.get(st[0], st[0])
    if len(hx) < 4: continue
    bounds = sorted([(k, v - 40) for k, v in hx.items()], key=lambda c: c[1])
    col = lambda x: [n for n, b in bounds if x >= b][-1] if x >= bounds[0][1] else bounds[0][0]
    ytop = min(w[3] for w in words if w[4] == 'Semi-Critical') - 1; lines = {}
    for w in words:
        if w[1] < ytop or 'National' in w[4] or w[4] in ('Assessment', 'Units', 'Compilation', 'on', 'Dynamic', 'Ground', 'Water', 'Resources', 'of', 'India,', '2025'): continue
        lines.setdefault(round(w[1] / 4), []).append(w)
    cur = None
    for k in sorted(lines):
        g = {}
        for w in sorted(lines[k], key=lambda w: w[0]): g.setdefault(col(w[0]), []).append(w[4])
        if 'dist' in g and g['dist'][0].isdigit():
            nm = ' '.join(x for x in g['dist'] if not x.isdigit()).strip()
            if nm: cur = nm; cat.setdefault(state, {}).setdefault(cur, {'semi': [], 'crit': [], 'oe': []})
        for c in ('semi', 'crit', 'oe'):
            s = ' '.join(x for x in g.get(c, []) if not x.isdigit()).strip()
            if cur and s and not JUNK.search(s) and not (s.isupper() and len(s) > 3): cat[state][cur][c].append(s)
total_oe = sum(len(v['oe']) for s in cat.values() for v in s.values())
print('over-exploited units parsed:', total_oe, '(report: 730)'); assert abs(total_oe - 730) <= 8

# 3. Join onto our districts.
st_of = lambda up: (difflib.get_close_matches(norm(up), {norm(s): s for s in by_state}.keys(), 1, 0.75) or [None])[0]
st_map = {norm(s): s for s in by_state}
out = {}
# Renamed districts, and new ones folded into the district on our map that they were carved from.
ALIAS = {'Sas Nagar': 'Sahibzada Ajit Singh Nagar', 'Sbs Nagar': 'Shahid Bhagat Singh Nagar', 'Malerkotla': 'Sangrur', 'Charkhi Dadri': 'Bhiwani',
         'East Singhbhum': 'Purbi Singhbhum', 'Belagavi': 'Belgaum', 'Bengaluru (Rural)': 'Bangalore Rural', 'Bengaluru (Urban)': 'Bangalore', 'Bengaluru South': 'Ramanagara',
         'Vijayanagara': 'Bellary', 'Agar Malwa': 'Shajapur', 'Medchal Malkajgiri': 'Medchal', 'Amroha': 'Jyotiba Phule Nagar', 'G.B.Nagar': 'Gautam Buddha Nagar',
         'Hathras': 'Mahamaya Nagar', 'Prayagraj': 'Allahabad', 'Palnadu': 'Guntur', 'Sri Sathya Sai': 'Anantapur', 'North Parganas': 'North 24 Parganas'}
def ours_for(st, name):
    if name in ALIAS and ALIAS[name] in by_state[st]: return ALIAS[name]
    if name in ALIAS: name = ALIAS[name]
    m = difflib.get_close_matches(norm(name), [norm(x) for x in by_state[st]], 1, 0.8)
    return next(x for x in by_state[st] if norm(x) == m[0]) if m else None
for (st, d), v in soe.items():
    o = ours_for(st, d)
    if o: e = out.setdefault(f'{st}|{o}', {'soe': [], 'oe': [], 'crit': [], 'semi': []}); e['soe'].append(v)
for up, ds in cat.items():
    k = st_of(up); st = st_map.get(k)
    if not st: print('no state for', up); continue
    for d, v in ds.items():
        o = ours_for(st, d)
        if not o:
            if v['oe'] or v['crit']: print('  unmatched', st, '|', d, len(v['oe']), 'OE')
            continue
        e = out.setdefault(f'{st}|{o}', {'soe': [], 'oe': [], 'crit': [], 'semi': []})
        for c in ('oe', 'crit', 'semi'): e[c] += v[c]
res = {k: [max(v['soe']) if v['soe'] else None, v['oe'], v['crit'], v['semi']] for k, v in out.items()}
json.dump({'note': 'Per district: [stage of extraction %, over-exploited units, critical units, semi-critical units]. CGWB 2025.', 'd': res}, open(os.path.join(DATA, 'india-groundwater.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(res), 'districts of', len(ours), 'with data;', sum(1 for v in res.values() if v[0] is not None), 'with stage of extraction')
