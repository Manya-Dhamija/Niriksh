"""Build the Assam raster tiles used by flood.html.

Sources (all open):
  HAND        ASF GLO-30 HAND (Copernicus DEM derived, 30 m)
  Land cover  ESA WorldCover 2021 v200 (10 m)
  Water seen  JRC Global Surface Water occurrence 1984-2021 (30 m)
  People      WorldPop 2020, 1 km aggregated

Output: data/assam/tiles/{x}_{y}.png  (web-mercator z11, 256 px)
  R = height above nearest drainage, 0.1 m steps, capped at 25 m; 255 = outside Assam
  G = class: 0 other 1 cropland 2 built 3 permanent water 4 tree/shrub/grass 5 wetland
  B = JRC water occurrence, 0-100 %
        data/assam/pop.png: people per 8x8 px block (R*256+G)/10

Usage: python build_assam_rasters.py CACHE_DIR
"""
import sys, json, os, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np, rasterio, rasterio.warp
from rasterio.vrt import WarpedVRT
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.merge import merge
from rasterio.warp import reproject, transform_geom
from rasterio.features import rasterize
from PIL import Image

op = urllib.request.build_opener(); op.addheaders = [('User-Agent', 'Mozilla/5.0 niriksh-data-build')]; urllib.request.install_opener(op)
cache = sys.argv[1]; os.makedirs(cache, exist_ok=True)
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'assam')
os.makedirs(out + '/tiles', exist_ok=True)
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_MAX_RETRY='5', GDAL_HTTP_RETRY_DELAY='3')

def get(url, name):
    p = os.path.join(cache, name)
    if not os.path.exists(p):
        print('get', name, flush=True)
        urllib.request.urlretrieve(url, p + '.part'); os.replace(p + '.part', p)
    return p

meta = json.load(urllib.request.urlopen('https://www.geoboundaries.org/api/current/gbOpen/IND/ADM2/'))
adm = json.load(open(get(meta['gjDownloadURL'], 'adm2.geojson'), encoding='utf8'))
st = json.load(urllib.request.urlopen('https://www.geoboundaries.org/api/current/gbOpen/IND/ADM1/'))
adm1 = json.load(open(get(st['gjDownloadURL'], 'adm1.geojson'), encoding='utf8'))
assam = [f for f in adm1['features'] if 'assam' in f['properties']['shapeName'].lower().replace('ā', 'a')][0]

Z = 11; R0 = 20037508.342789244; res = 2 * R0 / (256 * 2 ** Z)
def tx(lon): return int((lon + 180) / 360 * 2 ** Z)
def ty(lat): return int((1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * 2 ** Z)
x0, x1, y0, y1 = tx(89.65), tx(96.05), ty(28.0), ty(24.1)
W, H = (x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256
T = from_origin(-R0 + x0 * 256 * res, R0 - y0 * 256 * res, res, res)
print('grid', W, H, 'tiles', x0, x1, y0, y1)

def mosaic(urls, resampling, fill, dtype):
    a = np.full((H, W), fill, dtype)
    def one(u):
        try: src = rasterio.open('/vsicurl/' + u)
        except rasterio.errors.RasterioIOError as e: print('skip', u.split('/')[-1]); return
        with src:
            b = rasterio.warp.transform_bounds(src.crs, 'EPSG:3857', *src.bounds)
            c0 = max(0, int((b[0] - T.c) / res)); c1 = min(W, int((b[2] - T.c) / res) + 1)
            r0 = max(0, int((T.f - b[3]) / res)); r1 = min(H, int((T.f - b[1]) / res) + 1)
            if c1 <= c0 or r1 <= r0: return
            t = T * rasterio.Affine.translation(c0, r0)
            with WarpedVRT(src, crs='EPSG:3857', transform=t, width=c1 - c0, height=r1 - r0, resampling=resampling, nodata=src.nodata) as v:
                d = v.read(1, masked=True)
            s = a[r0:r1, c0:c1]; ok = ~np.ma.getmaskarray(d) & (d.data != (src.nodata if src.nodata is not None else -9999))
            if dtype == np.uint8: ok &= d.data != 255
            s[ok] = d.data[ok]; print('ok', u.split('/')[-1], flush=True)
    with ThreadPoolExecutor(10) as ex: list(ex.map(one, urls))
    return a

def cached(name, fn):
    p = os.path.join(cache, name + '.npy')
    if os.path.exists(p): return np.load(p)
    a = fn(); np.save(p, a); return a

hand = cached('hand', lambda: mosaic([f'https://glo-30-hand.s3.amazonaws.com/v1/2021/Copernicus_DSM_COG_10_N{a}_00_E{o:03d}_00_HAND.tif' for a in range(24, 28) for o in range(89, 97)], Resampling.average, np.nan, np.float32))
wc = cached('wc', lambda: mosaic([f'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N{a}E{o:03d}_Map.tif' for a in (24, 27) for o in (87, 90, 93, 96)], Resampling.nearest, 0, np.uint8))
occ = cached('occ', lambda: mosaic([f'https://storage.googleapis.com/global-surface-water/downloads2021/occurrence/occurrence_{o}E_30Nv1_4_2021.tif' for o in (80, 90)], Resampling.nearest, 0, np.uint8))

geom = transform_geom('EPSG:4326', 'EPSG:3857', assam['geometry'])
inside = rasterize([(geom, 1)], (H, W), transform=T).astype(bool)
cls = np.zeros((H, W), np.uint8)
for k, v in {40: 1, 50: 2, 80: 3, 10: 4, 20: 4, 30: 4, 90: 5, 95: 5}.items(): cls[wc == k] = v
cls[occ >= 75] = 3
r = np.where(np.isnan(hand), 255, np.clip(np.round(hand * 10), 0, 250)); r[~inside] = 255
rgb = np.dstack([r, np.where(inside, cls, 0), np.where(inside, np.minimum(occ, 100), 0)]).astype(np.uint8)
np.save(os.path.join(cache, 'rgb.npy'), rgb)
n = 0; have = []
for j in range(y1 - y0 + 1):
    for i in range(x1 - x0 + 1):
        t = rgb[j * 256:j * 256 + 256, i * 256:i * 256 + 256]
        if (t[:, :, 0] == 255).all(): continue
        p = f'{out}/tiles/{x0 + i}_{y0 + j}.png'; Image.fromarray(t).save(p, optimize=True); n += os.path.getsize(p); have.append(f'{x0+i}_{y0+j}')
print(len(have), 'tiles', round(n / 1e6, 1), 'MB')

# population: reproject density, then rescale so the Assam total is conserved
pf = get('https://data.worldpop.org/GIS/Population/Global_2000_2020_1km/2020/IND/ind_ppp_2020_1km_Aggregated.tif', 'pop.tif')
with rasterio.open(pf) as s:
    P = s.read(1, masked=True).filled(0).astype(np.float64); P[P < 0] = 0
    tot = float((P * rasterize([(assam['geometry'], 1)], P.shape, transform=s.transform)).sum())
    d = np.zeros((H // 8, W // 8)); reproject(P, d, src_transform=s.transform, src_crs=s.crs, dst_transform=T * rasterio.Affine.scale(8), dst_crs='EPSG:3857', resampling=Resampling.bilinear)
lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y0 * 256 + np.arange(H // 8) * 8 + 4) / (256 * 2 ** Z)))))
frac = inside.reshape(H // 8, 8, W // 8, 8).mean((1, 3))
d *= (np.cos(np.radians(lat)) ** 2)[:, None] * frac; d *= tot / d.sum()
v = np.clip(np.round(d * 10), 0, 65535).astype(np.uint32)
Image.fromarray(np.dstack([v >> 8, v & 255, v * 0]).astype(np.uint8)).save(out + '/pop.png', optimize=True)
print('Assam population', round(tot), 'max block', d.max())
json.dump({'z': Z, 'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1, 'tiles': have, 'population': round(tot)}, open(out + '/grid.json', 'w'))
