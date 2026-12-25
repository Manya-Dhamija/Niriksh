"""For the Assam validation regions: our measured flood chance (ISRO atlas model) at each sampled 90 m cell."""
import numpy as np, math, json, sys, os
from PIL import Image
T = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'data', 'assam', 'tiles'); N11 = 2 ** 11 * 256; S = 3600; DX = 3 / S
chance = lambda st: np.where(st > 0, 1 / (1 + np.exp(5.3 - 0.25 * st)), 0.0)
cache = {}
def tile(a, b):
    if (a, b) not in cache:
        f = f'{T}/{a}_{b}.png'; cache[(a, b)] = np.asarray(Image.open(f).convert('RGBA')) if os.path.exists(f) else None
    return cache[(a, b)]
for t in sys.argv[1:]:
    z = np.load(f'val/out/{t}.npz'); la0, lo0 = int(t[1:3]), int(t[4:7]); idx = z['idx']
    r, c = idx // S, idx % S; lat = la0 + 3 - (r + 0.5) * DX; lon = lo0 + (c + 0.5) * DX
    x = (lon + 180) / 360 * N11; y = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * N11
    P = np.full(len(idx), np.nan); BITS = np.zeros(len(idx), np.uint8)
    for i in range(len(idx)):
        im = tile(int(x[i]) >> 8, int(y[i]) >> 8)
        if im is None: continue
        px = im[int(y[i]) & 255, int(x[i]) & 255]
        if px[3] == 0 or px[0] == 255 or (px[1] >> 5) == 3: continue
        P[i] = chance(np.array(px[1] & 31)); BITS[i] = px[2]
    np.savez_compressed(f'val/out/{t}_assam.npz', P=P, BITS=BITS); print(t, 'cells with Assam model', int(np.isfinite(P).sum()), 'of', len(idx))
