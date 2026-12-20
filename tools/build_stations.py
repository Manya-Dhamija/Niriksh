"""Return periods, climatology and past flood seasons for each Assam river station.

Discharge: GloFAS v4 reanalysis (Copernicus EMS) through the Open-Meteo flood API.
River cells were chosen by hand: the grid cell at a gauge's own coordinates often
misses the river (Guwahati returns 3 m3/s instead of about 30,000).
"""
import json, os, time, urllib.request, math
import numpy as np
from datetime import date
# id, name, district, river, town lat/lon, river-cell lat/lon
S = [
("dibrugarh","Dibrugarh","Dibrugarh","Brahmaputra",27.485,94.905,27.54,94.86),
("neamatighat","Neamatighat","Jorhat","Brahmaputra",26.860,94.250,26.91,94.25),
("tezpur","Tezpur","Sonitpur","Brahmaputra",26.615,92.795,26.61,92.84),
("guwahati","Guwahati","Kamrup Metropolitan","Brahmaputra",26.190,91.745,26.24,91.74),
("goalpara","Goalpara","Goalpara","Brahmaputra",26.195,90.620,26.19,90.57),
("dhubri","Dhubri","Dhubri","Brahmaputra",26.020,89.980,26.02,89.98),
("badatighat","Badatighat","Lakhimpur","Subansiri",27.000,94.000,27.00,94.00),
("nanglamuraghat","Nanglamuraghat","Sivasagar","Disang",27.100,94.800,27.05,94.80),
("sivasagar","Sivasagar","Sivasagar","Dikhow",26.990,94.630,26.99,94.63),
("numaligarh","Numaligarh","Golaghat","Dhansiri",26.630,93.730,26.63,93.73),
("ntroad","NT Road crossing","Sonitpur","Jia Bharali",26.800,92.880,26.80,92.83),
("kampur","Kampur","Nagaon","Kopili",26.160,92.650,26.16,92.65),
("nhcross","NH crossing","Nalbari","Puthimari",26.370,91.660,26.37,91.56),
("beki","Beki road bridge","Barpeta","Beki",26.480,90.920,26.48,90.87),
("silchar","Annapurna Ghat, Silchar","Cachar","Barak",24.830,92.790,24.83,92.79),
("karimganj","Karimganj","Karimganj","Kushiyara",24.870,92.360,24.87,92.36)]
def get(u):
    for k in range(6):
        try: return json.load(urllib.request.urlopen(u, timeout=120))
        except Exception as e: print('  retry', e, flush=True); time.sleep(30 * (k + 1))
    raise SystemExit('failed ' + u)
def lmom_gumbel(x):
    x = np.sort(x); n = len(x); b0 = x.mean(); b1 = (np.arange(n) / (n - 1) * x).mean()
    a = (2 * b1 - b0) / math.log(2); return b0 - 0.5772156649 * a, a
out = []
for id, name, dist, river, la, lo, cla, clo in S:
    d = get(f'https://flood-api.open-meteo.com/v1/flood?latitude={cla}&longitude={clo}&daily=river_discharge&start_date=1984-01-01&end_date=2026-11-30')['daily']
    days = [date.fromisoformat(t) for t in d['time']]; q = np.array([np.nan if v is None else v for v in d['river_discharge']], float)
    yr = np.array([t.year for t in days]); doy = np.array([min(365, t.timetuple().tm_yday) for t in days])
    ys = [y for y in range(1984, 2027) if np.isfinite(q[yr == y]).sum() > 300]
    am = np.array([np.nanmax(q[yr == y]) for y in ys]); u, a = lmom_gumbel(am)
    rp = {str(T): round(u - a * math.log(-math.log(1 - 1 / T))) for T in (2, 5, 10, 20, 50, 100)}
    clim = {k: [] for k in ('p10', 'p50', 'p90')}
    for k in range(1, 366, 5):
        w = np.abs((doy - k + 182) % 365 - 182) <= 7
        for p in (10, 50, 90): clim[f'p{p}'].append(round(float(np.nanpercentile(q[w], p)), 1))
    rep = {}
    for y in (2012, 2017, 2019, 2020, 2022, 2024, 2025, 2026):
        w = np.array([t.year == y and 5 <= t.month <= 10 for t in days]); rep[y] = [None if np.isnan(v) else round(float(v)) for v in q[w]]
    rank = [y for _, y in sorted(zip(-am, ys))]
    out.append(dict(id=id, name=name, district=dist, river=river, lat=la, lon=lo, qlat=cla, qlon=clo, rp=rp, dry=round(float(np.nanpercentile(q, 5)), 1), years=[ys[0], ys[-1]],
        peaks={y: round(float(v)) for y, v in zip(ys, am)}, clim=clim, seasons=rep))
    print(id, rp, 'dry', out[-1]['dry'], 'top years', rank[:6], flush=True); time.sleep(12)
p = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'assam', 'stations.json')
json.dump(out, open(p, 'w'), separators=(',', ':')); print(os.path.getsize(p))
