"""Build data/india-coast.json and data/india-access.json from Natural Earth (public domain).

Usage: python build_coast_access.py CACHE_DIR
Downloads ne_10m_coastline, ne_10m_roads and ne_10m_populated_places_simple GeoJSON into CACHE_DIR.
Needs shapely.
"""
import json, os, sys, urllib.request
from shapely.geometry import shape, box

cache = sys.argv[1]; os.makedirs(cache, exist_ok=True)
NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/'
def get(name):
    f = os.path.join(cache, name)
    if not os.path.exists(f): urllib.request.urlretrieve(NE + name, f)
    return json.load(open(f, encoding='utf-8'))
out = os.path.join(os.path.dirname(__file__), '..', '..', 'data')
def lines(geom, B, tol):
    s = shape(geom)
    if not s.intersects(B): return []
    s = s.intersection(B).simplify(tol)
    parts = [s] if s.geom_type == 'LineString' else list(getattr(s, 'geoms', []))
    return [[[round(x, 3), round(y, 3)] for x, y in p.coords] for p in parts if p.geom_type == 'LineString' and p.length >= 0.0]

# Coast: the Indian Ocean shore from Gujarat to the Andamans, simplified to about 1 km.
B = box(66, 5, 98, 25.5)
coast = [l for f in get('ne_10m_coastline.geojson')['features'] for l in lines(f['geometry'], B, 0.01) if len(l) > 1]
coast = [l for l in coast if sum(abs(a[0] - b[0]) + abs(a[1] - b[1]) for a, b in zip(l, l[1:])) >= 0.05]
json.dump(coast, open(os.path.join(out, 'india-coast.json'), 'w'), separators=(',', ':'))
# Fallback roads and towns, used when OpenStreetMap tiles do not load.
B = box(68, 6, 97.5, 37.5)
roads = [l for f in get('ne_10m_roads.geojson')['features'] for l in lines(f['geometry'], B, 0.01) if len(l) > 1]
towns = [[p['properties']['name'], p['properties']['pop_max'], round(p['geometry']['coordinates'][0], 3), round(p['geometry']['coordinates'][1], 3)]
         for p in get('ne_10m_populated_places_simple.geojson')['features'] if p['properties'].get('adm0_a3') == 'IND']
json.dump({'roads': roads, 'towns': towns}, open(os.path.join(out, 'india-access.json'), 'w'), separators=(',', ':'))
print(len(coast), 'coast lines,', len(roads), 'roads,', len(towns), 'towns')
