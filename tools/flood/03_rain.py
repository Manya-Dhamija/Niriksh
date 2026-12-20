import os,time,urllib.request as U,concurrent.futures as cf
def g(y):
    p=f'imd/{y}.nc'
    if os.path.exists(p) and os.path.getsize(p)>2e7: return 1
    for i in range(6):
        try:
            b=U.urlopen(U.Request('https://imdpune.gov.in/cmpg/Griddata/RF25.php',data=f'RF25={y}'.encode(),headers={'User-Agent':'Mozilla/5.0'}),timeout=200).read()
            if len(b)>2e7: open(p,'wb').write(b);return 1
            e=len(b)
        except Exception as x: e=x
        time.sleep(4)
    print(y,e);return 0
with cf.ThreadPoolExecutor(4) as ex: print(sum(ex.map(g,range(1988,2027))))
