"""Check HAND flood extents against 38 years of satellite water (JRC) around each station.

For each station: fill outward from the river through cells lower than the water level,
then compare with cells where satellites saw water at least once in 1984-2021.
CSI = hits / (hits + misses + false alarms). Permanent water is excluded, so a score is earned only on land.
Usage: python calibrate.py CACHE_DIR
"""
import json, sys, os, math, numpy as np
from scipy.ndimage import label, binary_dilation
rgb = np.load(os.path.join(sys.argv[1], 'rgb.npy')); D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'assam')
g = json.load(open(D + '/grid.json')); st = json.load(open(D + '/stations.json')); N = 2 ** 11 * 256; R = 25
def depth(s, q): return 0.27 * s['rp']['2'] ** 0.30 * (q / s['rp']['2']) ** 0.6
def window(s):
    px = (s['lon'] + 180) / 360 * N - g['x0'] * 256; py = (1 - math.asinh(math.tan(math.radians(s['lat']))) / math.pi) / 2 * N - g['y0'] * 256
    m = 40075016 * math.cos(math.radians(s['lat'])) / N; r = int(R * 1000 / m)
    y0, x0 = max(0, int(py) - r), max(0, int(px) - r); a = rgb[y0:int(py) + r, x0:int(px) + r]
    yy, xx = np.mgrid[0:a.shape[0], 0:a.shape[1]]; d = np.hypot(yy - (py - y0), xx - (px - x0)) * m / 1000
    return a, d
def flood(a, d, L):
    h = a[:, :, 0] / 10.0; ok = (h <= L) & (a[:, :, 0] < 255) & (d <= R)
    ok |= (a[:, :, 1] == 3) & (d <= R) & (a[:, :, 0] < 255)
    lab, n = label(ok, np.ones((3, 3))); seeds = np.unique(lab[(a[:, :, 1] == 3) & (d < 5)]); return np.isin(lab, seeds[seeds > 0])
if __name__ == '__main__':
    for s in st:
        a, d = window(s); land = (d <= R) & (a[:, :, 0] < 255) & (a[:, :, 1] != 3); best = []
        row = []
        for mn in (1, 5):
            obs = land & (a[:, :, 2] >= mn); o = []
            for L in np.arange(0.5, 10.1, 0.5):
                f = flood(a, d, L) & land; h = (f & obs).sum(); o.append((h / max(1, (f | obs).sum()), L, h / max(1, obs.sum()), f.sum() / land.sum()))
            b = max(o); row.append(f'occ>={mn}: obs {obs.sum()/land.sum():.2f} CSI {b[0]:.2f} at {b[1]} m hit {b[2]:.2f} area {b[3]:.2f}')
        print(f"{s['id']:15s} model dry->2yr {depth(s, s['rp']['2'])-depth(s, s['dry']):.1f} 20yr {depth(s, s['rp']['20'])-depth(s, s['dry']):.1f} 100yr {depth(s, s['rp']['100'])-depth(s, s['dry']):.1f} |", ' | '.join(row), flush=True)
