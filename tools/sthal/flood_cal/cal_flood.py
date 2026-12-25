"""Calibrate the site check's yearly flood chance on Sentinel-1 radar flood records (2017-2024).
1. Detection: in Assam, radar's yearly flood frequency against our ISRO-calibrated model's chance at the same cells.
2. Chance by JRC river class x HAND band = radar frequency / detection, pooled over regions; spread across regions gives the range.
3. Check: leave one region out, predict each region's flooded share and ranking (AUC)."""
import numpy as np, json, sys, glob, os
from sklearn.metrics import roc_auc_score
OUT = sys.argv[1]; ASSAM = ['N24E090', 'N27E093']; NY = 8
CL = [10, 20, 50, 100, 500, 1000]; cls_of = lambda C: np.select([C <= 10, C <= 20, C <= 50, C <= 100, C <= 500], [0, 1, 2, 3, 4], 5)
HB = [1, 2, 5, 10]; hb_of = lambda H: np.digitize(np.nan_to_num(H, nan=99), HB)
# 1. detection
ys, ps = [], []
for t in ASSAM:
    z, a = np.load(f'{OUT}/{t}.npz'), np.load(f'{OUT}/{t}_assam.npz'); m = np.isfinite(a['P']); ys.append(z['Y'][m] / NY); ps.append(a['P'][m])
y, p = np.concatenate(ys), np.concatenate(ps); det = y.sum() / p.sum()
print(f'Assam cells {len(y)}: radar yearly frequency {y.mean():.4f}, model chance {p.mean():.4f} -> radar sees {det:.2f} of floods')
for lo, hi in [(0, .02), (.02, .1), (.1, .3), (.3, 1)]:
    k = (p >= lo) & (p < hi); print(f'   model {lo:.2f}-{hi:.2f}: n={k.sum():7d} model {p[k].mean():.3f} radar {y[k].mean():.4f} ratio {y[k].mean() / max(p[k].mean(), 1e-9):.2f}')
dets = [ys[i].sum() / ps[i].sum() for i in range(2)]; print('   by region', [round(d, 2) for d in dets])
# 2. tables
regs = sorted(os.path.basename(f)[:7] for f in glob.glob(f'{OUT}/N*.npz') if '_' not in os.path.basename(f) and os.path.basename(f)[:7] not in ASSAM)
R = {}
for t in regs:
    z = np.load(f'{OUT}/{t}.npz'); ok = np.isfinite(z['H']); R[t] = dict(Y=z['Y'][ok] / NY, c=cls_of(z['C'][ok]), h=hb_of(z['H'][ok]), H=z['H'][ok], C=z['C'][ok])
def table(ts):
    s = np.zeros((6, 5)); n = np.zeros((6, 5))
    for t in ts:
        r = R[t]; w = 1 / len(r['Y'])  # each region counts equally
        np.add.at(s, (r['c'], r['h']), r['Y'] * w); np.add.at(n, (r['c'], r['h']), w)
    return np.where(n > 0, s / np.maximum(n, 1e-12), np.nan), n
pool, n = table(regs)
per = np.stack([table([t])[0] for t in regs])  # region by region
counts = np.zeros((6, 5), int)
for t in regs: np.add.at(counts, (R[t]['c'], R[t]['h']), 1)
mid = np.minimum(0.95, pool / det); lo = np.minimum(0.95, np.nanpercentile(per, 20, axis=0) / det); hi = np.minimum(0.95, np.nanpercentile(per, 80, axis=0) / det)
HN = ['<1 m', '1-2 m', '2-5 m', '5-10 m', '10 m+']; CN = ['RP10', 'RP20', 'RP50', 'RP75-100', 'RP200-500', 'none']
print('\nYearly chance (mid) by JRC class (rows) and HAND (cols); cells sampled in brackets')
print('            ' + ''.join(f'{h:>16}' for h in HN))
for i in range(6): print(f'{CN[i]:>10}  ' + ''.join(f'{mid[i, j] * 100:9.2f}% ({counts[i, j]:>5})' for j in range(5)))
# 3. leave one region out
print('\nLeave one region out: predicted vs radar-seen yearly flooded share, and AUC (ever flooded)')
rows = []
for t in regs:
    tb, _ = table([x for x in regs if x != t]); r = R[t]; pr = np.nan_to_num(tb[r['c'], r['h']]); ever = r['Y'] > 0
    a = lambda s: roc_auc_score(ever, s) if 0 < ever.sum() < len(ever) else float('nan')
    rows.append((t, pr.mean(), r['Y'].mean(), a(pr), a(-r['H']), a(-r['C'].astype(float))))
    print(f'  {t}: predicted radar share {pr.mean():.4f} seen {r["Y"].mean():.4f} | AUC combined {rows[-1][3]:.3f} HAND {rows[-1][4]:.3f} JRC {rows[-1][5]:.3f}')
json.dump({'detect': det, 'detect_by_region': dets, 'classes': CN, 'hand': HN, 'lo': np.nan_to_num(lo).round(5).tolist(), 'mid': np.nan_to_num(mid).round(5).tolist(), 'hi': np.nan_to_num(hi).round(5).tolist(),
           'loro': [dict(region=r[0], pred=r[1], seen=r[2], auc=r[3], auc_hand=r[4], auc_jrc=r[5]) for r in rows]}, open(f'{OUT}/cal.json', 'w'), indent=1)

# 4. radar frequency -> true yearly chance, from Assam (radar misses more of the moderate floods than of the frequent ones)
q = np.quantile(p, np.linspace(0, 1, 13)); gx, gy = [], []
for a, b in zip(q[:-1], q[1:]):
    k = (p >= a) & (p <= b)
    if k.sum() > 500: gx.append(p[k].mean()); gy.append(y[k].mean())
gx, gy = np.array(gx), np.maximum.accumulate(np.maximum(np.array(gy), 1e-5))  # radar frequency rises with true chance
print('\nAssam curve, true chance -> radar frequency:', [(round(a, 3), round(b, 4)) for a, b in zip(gx, gy)])
def inv(r):
    r = np.asarray(r, float); out = np.interp(np.log(np.maximum(r, 1e-6)), np.log(gy), np.log(gx)); out = np.exp(out)
    out = np.where(r < gy[0], r * gx[0] / gy[0], out); out = np.where(r > gy[-1], np.minimum(0.95, gx[-1] + (r - gy[-1]) * (0.95 - gx[-1]) / max(1 - gy[-1], 1e-6)), out)
    return np.minimum(0.95, out)
P20, P50, P80 = (np.nan_to_num(np.nanpercentile(per, 20, axis=0)), np.nan_to_num(pool), np.nan_to_num(np.nanpercentile(per, 80, axis=0)))
T = {k: inv(v) for k, v in [('lo', P20), ('mid', P50), ('hi', P80)]}
T['lo'] = np.minimum(T['lo'], T['mid']); T['hi'] = np.maximum(T['hi'], T['mid'])
print('Yearly chance after the curve (mid), and range')
for i in range(6): print(f'{CN[i]:>10}  ' + ''.join(f'{T["mid"][i, j] * 100:6.2f}% [{T["lo"][i, j] * 100:5.2f}-{T["hi"][i, j] * 100:5.2f}] ' for j in range(5)))
print('\nLeave one region out with the curve: mean predicted true chance per cell, and radar seen')
for t in regs:
    tb, _ = table([x for x in regs if x != t]); r = R[t]; pr = inv(np.nan_to_num(tb[r['c'], r['h']]))
    print(f'  {t}: predicted chance {pr.mean():.4f} -> radar would see {np.interp(pr, gx, gy).mean():.4f}, radar saw {r["Y"].mean():.4f}')
json.dump({'curve': [gx.round(5).tolist(), gy.round(6).tolist()], 'cls': [10, 20, 50, 100, 500], 'hand': HB, **{k: v.round(5).tolist() for k, v in T.items()}}, open(f'{OUT}/cal_table.json', 'w'))

# 5. final: scale radar-space table by how regions held out compared (seen / predicted), then apply the curve
ratios = []
for t in regs:
    tb, _ = table([x for x in regs if x != t]); r = R[t]; ratios.append(r['Y'].mean() / np.nan_to_num(tb[r['c'], r['h']]).mean())
f20, f50, f80 = np.percentile(ratios, [20, 50, 80]); print('\nseen/predicted by region', np.round(sorted(ratios), 2), '-> p20, median, p80', round(f20, 2), round(f50, 2), round(f80, 2))
keep = np.r_[np.diff(gy) > 0, True] & (gx > 0); gx2, gy2 = gx[keep], gy[keep]
def inv2(r):
    r = np.asarray(r, float); out = np.exp(np.interp(np.log(np.maximum(r, 1e-7)), np.log(gy2), np.log(gx2)))
    out = np.where(r < gy2[0], r * gx2[0] / gy2[0], out)
    return np.minimum(0.9, np.where(r > gy2[-1], gx2[-1] + (r - gy2[-1]) * (0.9 - gx2[-1]) / (1 - gy2[-1]), out))
F = {k: inv2(P50 * m) for k, m in [('lo', f20), ('mid', f50), ('hi', f80)]}
print('Final yearly chance, mid [lo-hi]')
print('            ' + ''.join(f'{h:>22}' for h in HN))
for i in range(6): print(f'{CN[i]:>10}  ' + ''.join(f'{F["mid"][i, j] * 100:8.2f}% [{F["lo"][i, j] * 100:5.2f}-{F["hi"][i, j] * 100:5.2f}]' for j in range(5)))
json.dump({'cls': [10, 20, 50, 100, 500], 'hand': HB, **{k: v.round(5).tolist() for k, v in F.items()}, 'factors': [round(f20, 3), round(f50, 3), round(f80, 3)], 'detect': round(float(det), 3),
           'curve': [gx2.round(4).tolist(), gy2.round(5).tolist()], 'loro': [dict(region=t, ratio=round(float(x), 3)) for t, x in zip(regs, ratios)]}, open(f'{OUT}/cal_final.json', 'w'))
