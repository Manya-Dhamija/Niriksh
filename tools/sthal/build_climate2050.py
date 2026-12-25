"""Build data/india-climate2050.json: change by 2040-2059 against 1995-2014 under SSP2-4.5, at each 0.25-degree cell of India.
Source: World Bank Climate Change Knowledge Portal, CMIP6 0.25-degree ensemble (bias-corrected, downscaled), public S3 bucket wbg-cckp.
Fields per cell: daily maximum temperature change at the 10th, 50th and 90th percentile across models (degC x10),
wettest-day change (% of the 1995-2014 value, median model), relative humidity change (points x10, median model).
Usage: python build_climate2050.py CACHE_DIR   (needs netCDF4, numpy)"""
import sys, os, json, urllib.request, numpy as np, netCDF4
C = sys.argv[1]; os.makedirs(C, exist_ok=True); B = 'https://wbg-cckp.s3.amazonaws.com/data/cmip6-x0.25/'
def get(var, prod, stat):
    n = f'{prod}-{var}-annual-mean_cmip6-x0.25_ensemble-all-ssp245_climatology_{stat}_2040-2059.nc'; p = os.path.join(C, n)
    if not os.path.exists(p): urllib.request.urlretrieve(f'{B}{var}/ensemble-all-ssp245/{n}', p)
    d = netCDF4.Dataset(p); v = d.variables[f'{prod}-{var}-annual-mean'][0]; return np.ma.filled(v.astype(float), np.nan), d.variables['lat'][:], d.variables['lon'][:]
t10, lat, lon = get('tasmax', 'anomaly', 'p10'); t50, *_ = get('tasmax', 'anomaly', 'median'); t90, *_ = get('tasmax', 'anomaly', 'p90')
ra, *_ = get('rx1day', 'anomaly', 'median'); rc, *_ = get('rx1day', 'climatology', 'median'); hu, *_ = get('hurs', 'anomaly', 'median')
S, N, W, E, step = 6.0, 37.5, 68.0, 97.5, 0.25
ii = np.where((lat >= S - 1e-6) & (lat <= N + 1e-6))[0]; jj = np.where((lon >= W - 1e-6) & (lon <= E + 1e-6))[0]
if lat[ii[0]] > lat[ii[-1]]: ii = ii[::-1]
sub = lambda a: a[np.ix_(ii, jj)]
rx = sub(ra) / np.maximum(sub(rc) - sub(ra), 1) * 100
enc = lambda a, k: [None if not np.isfinite(v) else int(round(v * k)) for v in a.ravel()]
out = {'note': 'CMIP6 ensemble (World Bank CCKP 0.25 deg), SSP2-4.5, 2040-2059 vs 1995-2014. Row 0 = southernmost latitude.',
       'lat0': float(lat[ii[0]]), 'lon0': float(lon[jj[0]]), 'step': step, 'nlat': len(ii), 'nlon': len(jj),
       't10': enc(sub(t10), 10), 't50': enc(sub(t50), 10), 't90': enc(sub(t90), 10), 'rx': enc(rx, 1), 'rh': enc(sub(hu), 10)}
p = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'data', 'india-climate2050.json')
json.dump(out, open(p, 'w'), separators=(',', ':'))
m = np.isfinite(sub(t50))
print('cells', m.sum(), 'tasmax median change: range', np.nanmin(sub(t50)).round(2), np.nanmax(sub(t50)).round(2), 'mean', np.nanmean(sub(t50)).round(2),
      '| p10', np.nanmean(sub(t10)).round(2), 'p90', np.nanmean(sub(t90)).round(2), '| wettest day', np.nanmean(rx).round(1), '% | RH', np.nanmean(sub(hu)).round(2), 'points; size', os.path.getsize(p))
