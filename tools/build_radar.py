"""Eight monsoons (2017-2024) of Sentinel-1 radar flood detections on the Assam grid.

Source: Microsoft AI for Good, "Mapping global floods with 10 years of satellite radar data",
Nature Communications 2025 (MIT licence), with the authors' recommended filters.
2015 and 2016 are left out: satellite passes over Assam were too few (Guwahati shows no flooding at all in 2015).

A cell (about 70 m) counts as flooded in a year only if at least 4 of its 9 sub-cells (about 23 m) were
detected between May and October. Marking a cell from one detection roughly doubles the area.
Output: CACHE/radar.npy, uint8, bit y-2017.   Usage: python build_radar.py CACHE_DIR
"""
import os, sys, math, json, subprocess
import numpy as np, pyarrow.parquet as pq
cache = sys.argv[1]; D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'assam'); g = json.load(open(D + '/grid.json'))
H, W, N = (g['y1'] - g['y0'] + 1) * 256, (g['x1'] - g['x0'] + 1) * 256, 2 ** 11 * 256
fine = np.zeros(H * W * 9, np.uint8)
for t in ('N24E087', 'N24E090', 'N24E093', 'N27E087', 'N27E090', 'N27E093'):
    p = f'{cache}/ms/{t}.parquet'; os.makedirs(cache + '/ms', exist_ok=True)
    if not os.path.exists(p):
        subprocess.run(['curl', '-sfL', '--retry', '4', '-o', p + '.part', f'https://huggingface.co/datasets/ai-for-good-lab/ai4g-flood-dataset/resolve/main/{t[:3]}/{t}/{t}-post-processing.parquet'], check=True); os.replace(p + '.part', p)
    k = 0
    for b in pq.ParquetFile(p).iter_batches(4_000_000, columns=['lat', 'lon', 'dem_metric_2', 'soil_moisture_sca', 'soil_moisture_zscore', 'soil_moisture', 'temp', 'land_cover', 'edge_false_positives', 'year', 'month']):
        d = b.to_pandas()
        d = d[(d.lon > 89.66) & (d.lat < 28) & (d.lat > 24.1) & (d.year >= 2017) & (d.year <= 2024) & (d.month >= 5) & (d.month <= 10) & (d.dem_metric_2 < 10) & (d.soil_moisture_sca > 1) & (d.soil_moisture_zscore > 1) & (d.soil_moisture > 20) & (d.temp > 0) & (d.land_cover != 60) & (d.edge_false_positives == 0)]
        if not len(d): continue
        lon, lat = d.lon.values.astype(float), d.lat.values.astype(float)
        c = ((lon + 180) / 360 * N * 3).astype(np.int64) - g['x0'] * 768; r = ((1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * N * 3).astype(np.int64) - g['y0'] * 768
        ok = (c >= 0) & (c < W * 3) & (r >= 0) & (r < H * 3); i = (r * W * 3 + c)[ok]; y = d.year.values[ok]; k += len(i)
        for v in range(2017, 2025):
            j = i[y == v]; fine[j] |= np.uint8(1 << (v - 2017))
    print(t, k, 'used', flush=True)
fine = fine.reshape(H * 3, W * 3); out = np.zeros((H, W), np.uint8)
for y in range(8):
    n = np.zeros((H, W), np.uint8)
    for a in range(3):
        for b in range(3): n += fine[a::3, b::3] >> y & 1
    out |= (n >= 4).astype(np.uint8) << y
np.save(cache + '/radar.npy', out); rgb = np.load(cache + '/rgb.npy'); land = (rgb[:, :, 0] < 255) & (rgb[:, :, 1] != 3)
for y in range(8): print(2017 + y, 'share of Assam land', round(((out >> y & 1) > 0)[land].mean() * 100, 1), '%')
