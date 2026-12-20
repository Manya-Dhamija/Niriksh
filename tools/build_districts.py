"""Flood-frequency classes, district exposure, facility risk and the accuracy test.

Class of a cell = how often radar saw it flood in the eight monsoons 2017-2024:
  1  4 or more years      floods in an ordinary year
  2  2 or 3 years         floods in about 1 year in 4
  3  1 year               floods in about 1 year in 8
  4  never in eight years, but satellites saw water there in 1984-2021, or it touches
     flooded land and sits within 1 m of the drainage level: extreme floods only
  0  no evidence of river flooding

Usage: python build_districts.py CACHE_DIR
"""
import sys, os, json, math, shutil
import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, maximum_filter
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import transform_geom
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
cache = sys.argv[1]; D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'assam')
g = json.load(open(D + '/grid.json')); rgb = np.load(cache + '/rgb.npy'); radar = np.load(cache + '/radar.npy'); st = json.load(open(D + '/stations.json'))
H, W = radar.shape; N = 2 ** 11 * 256; R0 = 20037508.342789244; res = 2 * R0 / N; T = from_origin(-R0 + g['x0'] * 256 * res, R0 - g['y0'] * 256 * res, res, res)
inside = rgb[:, :, 0] < 255; cls = rgb[:, :, 1]; water = cls == 3; land = inside & ~water; hand = rgb[:, :, 0] / 10.0; jrc = rgb[:, :, 2] >= 1
radar[~inside] = 0
k = np.zeros((H, W), np.uint8)
for y in range(8): k += (radar >> y & 1).astype(np.uint8)
seen = k > 0
near = binary_dilation(seen | water, iterations=4)
ext = land & ~seen & (jrc | (near & (hand <= 1.0)))
C = np.where(k >= 4, 1, np.where(k >= 2, 2, np.where(k == 1, 3, np.where(ext, 4, 0)))).astype(np.uint8); C[water] = 0
lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (g['y0'] * 256 + np.arange(H) + .5) / N)))); ha = (40075016 / N * np.cos(np.radians(lat))) ** 2 / 1e4
col = lambda lo: int((lo + 180) / 360 * N) - g['x0'] * 256
row = lambda la: int((1 - math.asinh(math.tan(math.radians(la))) / math.pi) / 2 * N) - g['y0'] * 256

# ---------- accuracy: predict each monsoon from the other seven ----------
def return_period(s, q):
    q2, q100 = s['rp']['2'], s['rp']['100']; a = (q100 - q2) / (4.600149 - 0.366513); u = q2 - 0.366513 * a
    return 1 / (1 - math.exp(-math.exp(-(q - u) / a)))
import calibrate
acc = []
for s in st:
    px, py = col(s['lon']), row(s['lat']); m = 40075016 * math.cos(math.radians(s['lat'])) / N; r = int(25000 / m)
    sl = np.s_[max(0, py - r):py + r, max(0, px - r):px + r]; yy, xx = np.mgrid[sl]; zone = (np.hypot(yy - py, xx - px) < r) & land[sl]
    bits = radar[sl]; kk = k[sl]; a = np.dstack([rgb[sl][:, :, 0], rgb[sl][:, :, 1]]); dkm = np.hypot(yy - py, xx - px) * m / 1000
    hf = [calibrate.flood(a, dkm, L) & zone for L in (0.5, 1, 1.5, 2, 3)]
    tot = dict(h=0, f=0, m=0, p=0, o=0); hh = [[0, 0] for _ in hf]; per = []
    for y in range(8):
        obs = (bits >> y & 1).astype(bool) & zone; kx = kk - (bits >> y & 1); ty = return_period(s, s['peaks'][str(2017 + y)])
        pred = zone & (kx >= max(1, min(4, 7 / ty)))
        h = int((pred & obs).sum()); u = int((pred | obs).sum()); tot['h'] += h; tot['p'] += int(pred.sum()); tot['o'] += int(obs.sum()); per.append([2017 + y, round(ty, 1), round(float(obs.sum() / zone.sum() * 100), 1), round(float(pred.sum() / zone.sum() * 100), 1)])
        for i, f in enumerate(hf): hh[i][0] += int((f & obs).sum()); hh[i][1] += int((f | obs).sum())
    csi = tot['h'] / max(1, tot['p'] + tot['o'] - tot['h']); hb = max(a / max(1, b) for a, b in hh)
    acc.append(dict(id=s['id'], name=s['name'], csi=round(csi, 2), hit=round(tot['h'] / max(1, tot['o']), 2), right=round(tot['h'] / max(1, tot['p']), 2), terrain=round(hb, 2), years=per))
    print(f"{s['id']:15s} CSI {csi:.2f} hit {acc[-1]['hit']} precision {acc[-1]['right']} | terrain-only {hb:.2f}", flush=True)
json.dump(acc, open(D + '/../validation-flood.json', 'w'), indent=1)

# ---------- tiles: R height, G class + land use, B radar years ----------
G = C | (np.where(inside, np.minimum(cls, 5), 0) << 3).astype(np.uint8)          # bits 0-2 flood class, 3-5 land use
B = radar                                                                          # bit y-2017
out = np.dstack([rgb[:, :, 0], G, B]); shutil.rmtree(D + '/tiles'); os.makedirs(D + '/tiles'); size = 0
for t in g['tiles']:
    x, y = map(int, t.split('_')); i, j = (x - g['x0']) * 256, (y - g['y0']) * 256; p = f'{D}/tiles/{t}.png'
    Image.fromarray(out[j:j + 256, i:i + 256]).save(p, optimize=True); size += os.path.getsize(p)
print('tiles MB', round(size / 1e6, 1))
# statewide overview at 1/8 scale: centre sample keeps the true share of flooded land
oh, ow = H // 8, W // 8; Image.fromarray(out[4::8, 4::8][:oh, :ow]).save(D + '/overview.png', optimize=True); print('overview KB', os.path.getsize(D + '/overview.png') // 1024)

# ---------- districts ----------
adm = json.load(open(cache + '/adm2.geojson', encoding='utf8'))['features']; a1 = json.load(open(cache + '/adm1.geojson', encoding='utf8'))['features']
assam = [f for f in a1 if 'assam' in f['properties']['shapeName'].lower().replace('\u0101', 'a')][0]
pi = np.asarray(Image.open(D + '/pop.png')).astype(np.uint32); pop = (pi[:, :, 0] * 256 + pi[:, :, 1]) / 10.0
blk = lambda a: a.reshape(H // 8, 8, W // 8, 8)
landN = blk(land).sum((1, 3)); pp = np.where(landN > 0, pop / np.maximum(landN, 1), 0)          # people per land cell in each block
ppx = np.repeat(np.repeat(pp, 8, 0), 8, 1) * land
hax = np.repeat(ha[:, None], W, 1)
def thin(ring, tol):
    """Douglas-Peucker in degrees."""
    p = np.array(ring); keep = np.zeros(len(p), bool); keep[[0, -1]] = True; stack = [(0, len(p) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2: continue
        d = p[b] - p[a]; q = p[a + 1:b] - p[a]; L = np.hypot(*d)
        e = np.hypot(q[:, 0], q[:, 1]) if L < 1e-9 else np.abs(d[0] * q[:, 1] - d[1] * q[:, 0]) / L
        i = int(e.argmax())
        if e[i] > tol: keep[a + 1 + i] = True; stack += [(a, a + 1 + i), (a + 1 + i, b)]
    return [[round(float(x), 4), round(float(y), 4)] for x, y in p[keep]]
ds = []; idx = np.full((H, W), 255, np.uint8)
for f in adm:
    gm = f['geometry']; ps = gm['coordinates'] if gm['type'] == 'MultiPolygon' else [gm['coordinates']]; o = np.array(max((p[0] for p in ps), key=len)); cx, cy = o.mean(0)
    if not (89.5 < cx < 96.2 and 24 < cy < 28.2): continue
    m = rasterize([(transform_geom('EPSG:4326', 'EPSG:3857', gm), 1)], (H, W), transform=T).astype(bool)
    if m.sum() == 0 or (m & inside).sum() / m.sum() < 0.6: continue
    n = len(ds); idx[m & inside] = n; w = m & land; c = C[w]
    per = lambda v: [round(float(x), 1) for x in np.bincount(c, weights=v[w], minlength=5)[:5]]
    crop = hax * (cls == 1); built = hax * (cls == 2)
    yrs = [[round(float((ppx[w] * (radar[w] >> y & 1)).sum())), round(float((crop[w] * (radar[w] >> y & 1)).sum())), round(float((hax[w] * (radar[w] >> y & 1)).sum()))] for y in range(8)]
    near_st = sorted(st, key=lambda s: math.hypot((s['lon'] - cx) * .89, s['lat'] - cy)); own = [s['id'] for s in st if 0 <= row(s['lat']) < H and m[row(s['lat']), col(s['lon'])]]
    ds.append(dict(name=f['properties']['shapeName'], c=[round(float(cx), 3), round(float(cy), 3)], people=per(ppx), crop=per(crop), built=per(built), area=per(hax), years=yrs,
        stations=own or [near_st[0]['id']], own=bool(own), ring=[thin(p[0], 0.004) for p in ps if len(p[0]) > 20]))
print(len(ds), 'districts', sum(sum(d['people']) for d in ds))
# facilities and roads: worst class within about 150 m
W2 = np.where(C == 0, 9, C); worst = -maximum_filter(-W2.astype(np.int16), size=5)
def at(lo, la):
    r, c = row(la), col(lo)
    if not (0 <= r < H and 0 <= c < W) or idx[r, c] == 255: return None
    v = int(worst[r, c]); return int(idx[r, c]), (0 if v == 9 else v)
fac = []
for t, name, lo, la in json.load(open(D + '/facilities.json', encoding='utf8'))[:]:
    q = at(lo, la)
    if q: fac.append([t, name, lo, la, *q])
json.dump(fac, open(D + '/facilities-risk.json', 'w', encoding='utf8'), separators=(',', ':'), ensure_ascii=False)
rk = np.zeros((len(ds), 5)); rds = {}
for h, ref, v in json.load(open(D + '/roads.json', encoding='utf8')):
    for i in range(0, len(v) - 2, 2):
        lo, la, lo2, la2 = v[i:i + 4]; L = math.hypot((lo2 - lo) * 111.32 * math.cos(math.radians(la)), (la2 - la) * 111.2); q = at((lo + lo2) / 2, (la + la2) / 2)
        if not q: continue
        rk[q[0], q[1]] += L
        if q[1] and ref: e = rds.setdefault((q[0], ref), [0] * 5); e[q[1]] += L
for i, d in enumerate(ds):
    d['roads'] = [round(float(x), 1) for x in rk[i]]
    d['roadNames'] = [[r, *[round(x, 1) for x in e[1:]]] for (n, r), e in sorted(rds.items(), key=lambda z: -sum(z[1])) if n == i and sum(e) > 0.5][:25]
json.dump(dict(districts=ds, updated='2026-12'), open(D + '/districts.json', 'w', encoding='utf8'), separators=(',', ':'), ensure_ascii=False)
tot = np.array([d['people'] for d in ds]).sum(0); ar = np.array([d['area'] for d in ds]).sum(0)
print('per year lakh people, kha crop', [[round(sum(d['years'][y][0] for d in ds) / 1e5, 1), round(sum(d['years'][y][1] for d in ds) / 1e3)] for y in range(8)]); print('people by class', tot.round(), 'area share by class', (ar / ar.sum()).round(3)); print('facilities', len(fac), 'by class', np.bincount([f[5] for f in fac], minlength=5))
for d in sorted(ds, key=lambda d: -sum(d['people'][1:4]))[:12]: print(d['name'], [round(x) for x in d['people']], d['stations'])
for p in ('districts.json', 'facilities-risk.json'): print(p, os.path.getsize(D + '/' + p) // 1024, 'KB')
