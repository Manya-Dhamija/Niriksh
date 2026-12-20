"""OpenStreetMap extracts: Assam facilities, roads and embankments; India substations."""
import json, os, sys, time, urllib.request, urllib.parse
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
M = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter']
def q(s):
    for k in range(9):
        try:
            r = urllib.request.Request(M[k % 3], urllib.parse.urlencode({'data': '[out:json][timeout:170];' + s}).encode(), {'User-Agent': 'niriksh-data-build/1.0', 'Accept': '*/*'})
            d = json.load(urllib.request.urlopen(r, timeout=200))
            if d.get('remark'): raise RuntimeError(d['remark'][:80])
            return d['elements']
        except Exception as e: print('  retry', M[k % 3][8:30], str(e)[:80], flush=True); time.sleep(10)
    return None
def pt(e): c = e.get('center', e); return round(c['lon'], 4), round(c['lat'], 4)
def save(n, d):
    p = os.path.join(OUT, n); json.dump(d, open(p, 'w', encoding='utf8'), separators=(',', ':'), ensure_ascii=False); print(n, len(d), os.path.getsize(p) // 1024, 'KB', flush=True)
A = 'area["ISO3166-2"="IN-AS"]->.a;'
want = sys.argv[1:] or ['fac', 'road', 'dyke', 'sub', 'park']
if 'fac' in want:
    f = []
    for k, t in (('h', 'nwr[amenity~"^(hospital|clinic)$"](area.a);nwr[healthcare~"^(hospital|centre|clinic)$"](area.a);'), ('s', 'nwr[amenity~"^(school|college)$"](area.a);')):
        seen = set()
        for e in q(A + f'({t});out tags center;') or []:
            if (e['type'], e['id']) in seen or ('lat' not in e and 'center' not in e): continue
            seen.add((e['type'], e['id'])); f.append([k, e['tags'].get('name:en') or e['tags'].get('name', ''), *pt(e)])
    save('assam/facilities.json', f)
def lines(s, n, step):
    o = []
    for e in q(A + s) or []:
        g = e['geometry']; g = g[::step] + ([g[-1]] if (len(g) - 1) % step else [])
        o.append([e['tags'].get('highway', e['tags'].get('man_made', ''))[:2], e['tags'].get('ref') or e['tags'].get('name', ''), [v for p in g for v in (round(p['lon'], 4), round(p['lat'], 4))]])
    save(n, o)
if 'road' in want: lines('way[highway~"^(motorway|trunk|primary|secondary)$"](area.a);out tags geom;', 'assam/roads.json', 3)
if 'dyke' in want: lines('(way[man_made~"^(dyke|embankment)$"](area.a);way[embankment=yes][!highway][!railway](area.a););out tags geom;', 'assam/embankments.json', 2)
if 'sub' in want:
    o = []
    for la in range(6, 37, 8):
        for lo in (68, 76, 84, 91):
            for e in q(f'nwr[power=substation][voltage]({la},{lo},{la+8},{ {68:76,76:84,84:91,91:98}[lo] });out tags center;') or []:
                t = e['tags']
                try: v = max(int(float(x)) for x in t['voltage'].replace(',', ';').split(';') if x.strip())
                except ValueError: continue
                if v >= 66000 and t.get('substation') not in ('traction', 'minor_distribution'): o.append([*pt(e), v // 1000, t.get('name:en') or t.get('name') or t.get('operator', '')])
            print(la, lo, len(o), flush=True)
    save('india-substations.json', o)
if 'park' in want:
    o = []
    # Query by box, then keep names once: the country-area query silently misses sites.
    seen = set(); els = []
    for la in range(6, 37, 5):
        for lo in range(68, 98, 6):
            els += q(f'(wr[boundary~"^(protected_area|national_park)$"][name]({la},{lo},{la+5},{lo+6});wr[leisure=nature_reserve][name]({la},{lo},{la+5},{lo+6}););out tags bb;') or []
            print(la, lo, len(els), flush=True)
    for e in els:
        if (e['type'], e['id']) in seen: continue
        seen.add((e['type'], e['id']))
        b = e.get('bounds'); t = e['tags']
        if b: o.append([round((b['minlon']+b['maxlon'])/2,4), round((b['minlat']+b['maxlat'])/2,4), t.get('name:en') or t['name'], *[round(b[k], 3) for k in ('minlon', 'minlat', 'maxlon', 'maxlat')]])
    save('india-protected.json', o)
