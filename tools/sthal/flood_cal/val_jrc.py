"""Test JRC GloFAS v2.1 river flood maps, and our current rule, against Sentinel-1 radar floods 2017-2024.
Per 3-degree region: 90 m cells (JRC grid). Truth: years (of 8) in which radar flagged >= 5 of a cell's ~20 m pixels.
Usage: python val_jrc.py RADAR_DIR OUT_DIR TILE [TILE ...]"""
import sys, os, math, json, numpy as np, pyarrow.parquet as pq, rasterio
from rasterio.windows import from_bounds
from rasterio.enums import Resampling
RAD, OUT = sys.argv[1], sys.argv[2]; os.makedirs(OUT, exist_ok=True)
ID = {(40,60):177,(30,60):178,(40,70):183,(30,70):184,(20,70):185,(10,70):186,(40,80):191,(30,80):192,(20,80):193,(10,80):194,(40,90):199,(30,90):200,(20,90):201,(10,90):202,(30,100):209}
B = 'https://data.source.coop/nlebovits/jrc-glofas/'; RPS = (10, 20, 50, 75, 100, 200, 500); S = 3600; DX = 3 / S
def jrc_url(name, rp, a, o):
    n = math.floor(a / 10) * 10 + 10; e = math.floor(o / 10) * 10; i = ID[(n, e)]
    return f'/vsicurl/{B}{name}/ID{i}_N{n}_E{e}/ID{i}_N{n}_E{e}' + (f'_RP{rp}_depth.tif' if rp else '_permanent_water.tif')
from concurrent.futures import ThreadPoolExecutor
POOL = ThreadPoolExecutor(12)
def _read(url, w, s_, e, n, k, res):
    for attempt in range(3):
        try:
            with rasterio.open(url) as r:
                return r.read(1, window=from_bounds(w, s_, e, n, r.transform), out_shape=(k, k), resampling=res, boundless=True, fill_value=-9999).astype(np.float32)
        except Exception as ex:
            if 'HTTP response code: 404' in str(ex) or 'No such file' in str(ex) or 'does not exist' in str(ex): return None
            err = ex
    print('  miss', url[-60:], str(err)[:60]); return None
def submit_grid(url_of, la0, lo0, res):
    return {(a, o): POOL.submit(_read, url_of(la0 + a, lo0 + o), lo0 + o, la0 + a, lo0 + o + 1, la0 + a + 1, S // 3, res) for a in range(3) for o in range(3)}
def collect(jobs):
    out = np.full((S, S), np.nan, np.float32); k = S // 3
    for (a, o), f in jobs.items():
        v = f.result()
        if v is None: continue
        r0 = S - (a + 1) * k; out[r0:r0 + k, o * k:o * k + k] = v
    return out
def auc(score, y):
    o = np.argsort(score, kind='mergesort'); s = score[o]; yy = y[o]; ranks = np.empty(len(s)); i = 0
    while i < len(s):
        j = i
        while j + 1 < len(s) and s[j + 1] == s[i]: j += 1
        ranks[i:j + 1] = (i + j) / 2 + 1; i = j + 1
    P = yy.sum(); N = len(yy) - P
    return float((ranks[yy == 1].sum() - P * (P + 1) / 2) / (P * N)) if P and N else float('nan')
res = {}
for t in sys.argv[3:]:
    la0, lo0 = int(t[1:3]), int(t[4:7]); print(t, flush=True)
    J = {rp: submit_grid(lambda a, o, rp=rp: jrc_url(f'depth-rp{rp}', rp, a, o), la0, lo0, Resampling.nearest) for rp in RPS}
    Jp = submit_grid(lambda a, o: jrc_url('permanent-water', 0, a, o), la0, lo0, Resampling.nearest)
    Jo = submit_grid(lambda a, o: f'/vsicurl/https://storage.googleapis.com/global-surface-water/downloads2021/occurrence/occurrence_{math.floor(o/10)*10}E_{math.floor(a/10)*10+10}Nv1_4_2021.tif', la0, lo0, Resampling.nearest)
    Jh = submit_grid(lambda a, o: f'/vsicurl/https://glo-30-hand.s3.amazonaws.com/v1/2021/Copernicus_DSM_COG_10_N{a:02d}_00_E{o:03d}_00_HAND.tif', la0, lo0, Resampling.average)
    cnt = np.zeros((8, S, S), np.uint8)
    for b in pq.ParquetFile(f'{RAD}/{t}.parquet').iter_batches(4_000_000, columns=['lat', 'lon', 'dem_metric_2', 'soil_moisture_sca', 'soil_moisture_zscore', 'soil_moisture', 'temp', 'land_cover', 'edge_false_positives', 'year']):
        d = b.to_pandas(); d = d[(d.year >= 2017) & (d.year <= 2024) & (d.dem_metric_2 < 10) & (d.soil_moisture_sca > 1) & (d.soil_moisture_zscore > 1) & (d.soil_moisture > 20) & (d.temp > 0) & (d.land_cover != 60) & (d.edge_false_positives == 0)]
        c = ((d.lon.values - lo0) / DX).astype(int); r = ((la0 + 3 - d.lat.values) / DX).astype(int); ok = (c >= 0) & (c < S) & (r >= 0) & (r < S)
        np.add.at(cnt, ((d.year.values[ok] - 2017).astype(int), r[ok], c[ok]), 1)
    yrs = (np.minimum(cnt, 255) >= 5).sum(0).astype(np.uint8); del cnt; print('  radar counted', flush=True)
    dep = {rp: np.nan_to_num(collect(J[rp]), nan=0.0) for rp in RPS}; pw = np.nan_to_num(collect(Jp), nan=0.0); occ = collect(Jo); hand = collect(Jh)
    print('  read rasters', flush=True)
    cls = np.full((S, S), 1000, np.int16)
    for rp in reversed(RPS): cls[dep[rp] > 0] = rp
    land = (pw != 1) & ~(occ > 50) & np.isfinite(hand) & (hand >= 0) & ~(occ == 255)
    rng = np.random.default_rng(1); idx = np.flatnonzero(land); idx = rng.choice(idx, min(400000, len(idx)), replace=False)
    Y, C, O, H = yrs.ravel()[idx], cls.ravel()[idx], occ.ravel()[idx], hand.ravel()[idx]
    O = np.nan_to_num(O)
    tab = {int(c): {'n': int((C == c).sum()), 'freq': float(Y[C == c].mean() / 8) if (C == c).any() else None, 'ever': float((Y[C == c] > 0).mean()) if (C == c).any() else None} for c in list(RPS) + [1000]}
    rec = {'tab': tab, 'n': len(idx), 'radar_ever': float((Y > 0).mean()), 'radar_freq': float(Y.mean() / 8)}
    for name, y in (('ever', (Y >= 1).astype(int)), ('often', (Y >= 2).astype(int))):
        rec['auc_' + name] = {'jrc': auc(-C.astype(float), y), 'gsw_seen': auc((O > 0).astype(float), y), 'hand': auc(-H, y), 'jrc_depth100': auc(dep[100].ravel()[idx].astype(float), y)}
    res[t] = rec; print(json.dumps({k: v for k, v in rec.items() if k != 'tab'}), flush=True)
    for c, v in tab.items(): print(f'   RP{c:<5} n={v["n"]:<7} radar annual freq={v["freq"] if v["freq"] is None else round(v["freq"], 4)}  ever={v["ever"] if v["ever"] is None else round(v["ever"], 3)}')
    print('  done', t, flush=True); np.savez_compressed(f'{OUT}/{t}.npz', Y=Y, C=C, O=O, H=H, D100=dep[100].ravel()[idx], D10=dep[10].ravel()[idx], idx=idx)
    json.dump(res, open(f'{OUT}/res_{"_".join(sys.argv[3:])}.json', 'w'), indent=1)
