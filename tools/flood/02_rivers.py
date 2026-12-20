import json,os,time,urllib.request as U,concurrent.futures as cf
os.makedirs('drv',exist_ok=True)
def get(u,p):
    if os.path.exists(p): return open(p,encoding='utf8').read()
    for i in range(6):
        try:
            t=U.urlopen(U.Request(u,headers={'User-Agent':'Mozilla/5.0'}),timeout=150).read().decode()
            open(p,'w',encoding='utf8').write(t);return t
        except Exception as e: err=e;time.sleep(5*(i+1))
    print('FAIL',p,err);return None
st=json.load(open('../data/assam/stations.json'))
for a in range(0,16,4):
    s=st[a:a+4];get('https://flood-api.open-meteo.com/v1/flood?latitude='+','.join(str(x['qlat']) for x in s)+'&longitude='+','.join(str(x['qlon']) for x in s)+'&daily=river_discharge&start_date=1984-01-01&end_date=2026-12-10',f'drv/q{a}.json');time.sleep(20)
get('https://psl.noaa.gov/data/correlation/oni.data','drv/oni.txt')
get('https://psl.noaa.gov/gcos_wgsp/Timeseries/Data/dmi.had.long.data','drv/dmi.txt')
# rain: 0.5-1 degree lattice over Assam and everything that drains into it
pts=[(la/2,lo/2) for la in range(48,58) for lo in range(179,195)]  # 24-28.5N, 89.5-97E, every 0.5 deg
pts=[p for i,p in enumerate(pts) if (int(p[0]*2)+int(p[1]*2))%2==0]+[(29.5,91),(29.5,93),(29.5,95),(29.5,97),(28,86),(29.3,88.5),(28.2,98)]
print(len(pts))
def r(p): return bool(get(f'https://power.larc.nasa.gov/api/temporal/daily/point?parameters=PRECTOTCORR&community=RE&longitude={p[1]}&latitude={p[0]}&start=19840101&end=20261210&format=JSON',f'drv/r_{p[0]}_{p[1]}.json'))
with cf.ThreadPoolExecutor(5) as ex: print(sum(ex.map(r,pts)),'rain points')
json.dump(pts,open('drv/pts.json','w'))
