import json,math,numpy as np,pandas as pd
D='../data/assam/';Y=list(range(1998,2027))
st=json.load(open(D+'stations.json'));ds=json.load(open(D+'districts.json'))['districts'];pts=json.load(open('drv/pts.json'))
Q={}
for a in range(0,16,4):
    r=json.load(open(f'drv/q{a}.json'))
    for s,x in zip(st[a:a+4],r): Q[s['id']]=pd.Series(x['daily']['river_discharge'],index=pd.to_datetime(x['daily']['time']),dtype=float)
R={}
for p in pts:
    d=json.load(open(f'drv/r_{p[0]}_{p[1]}.json'))['properties']['parameter']['PRECTOTCORR'];s=pd.Series(d,dtype=float);s.index=pd.to_datetime(s.index);R[tuple(p)]=s.where(s>-900)
R=pd.DataFrame(R);Q=pd.DataFrame(Q);print('rain',R.index[0],R.dropna().index[-1],'q',Q.index[0],Q.dropna().index[-1],'mean annual rain mm',(R.mean()*365).describe().round(0).to_dict())
P=np.array([c for c in R.columns])
def tab(f):
    out={}
    for l in open(f):
        w=l.split()
        if len(w)==13: out[int(w[0])]=[float(v) if float(v)>-90 else np.nan for v in w[1:]]
    return out
oni,dmi=tab('drv/oni.txt'),tab('drv/dmi.txt');print('oni last',max(oni),oni[max(oni)],'dmi last',max(dmi),dmi[max(dmi)])
wm=lambda m:np.nanmean(m)
def seas(s,y,a,b): return s[f'{y}-{a}':f'{y}-{b}']
base=range(1991,2021)
def z(f):  # standardise yearly series on 1991-2020
    v={y:f(y) for y in range(1984,2027)};b=np.array([v[y] for y in base]);return {y:(v[y]-np.nanmean(b))/np.nanstd(b) for y in v}
out={}
up=lambda lat,lon,basin:[i for i,(a,o) in enumerate(P) if (a>=26.5 and o>=lon-.3 if basin=='B' else (a<=25.7 and 92<=o<=94.6))]
for i,d in enumerate(ds):
    lon,lat=(d['c'] if d['c'][0]>60 else d['c'][::-1]);barak=d['name'] in('Cachar','Karimganj','Hailakandi');dist=np.hypot((P[:,0]-lat)*111,(P[:,1]-lon)*100)
    loc=R.iloc[:,np.argsort(dist)[:4]].mean(1);upr=R.iloc[:,up(lat,lon,'K' if barak else 'B') or np.argsort(dist)[:8]].mean(1)
    hill=R.iloc[:,[j for j in np.argsort(dist)[:12]]].mean(1)
    cand=[s for s in st if ((s['id'] in('silchar','karimganj'))==barak)];big=[s for s in cand if s['river'] in('Brahmaputra','Barak','Kushiyara')];
    main=min(big,key=lambda s:math.hypot(s['lat']-lat,s['lon']-lon));oth=[s for s in cand if s not in big];trib=min(oth,key=lambda s:math.hypot(s['lat']-lat,s['lon']-lon)) if oth else main
    F={}
    for nm,s in(('main',Q[main['id']]),('trib',Q[trib['id']])):
        F['q_'+nm]=z(lambda y:np.log(seas(s,y,'05-15','10-15').max()));F['q15_'+nm]=z(lambda y:np.log(seas(s,y,'05-15','10-15').rolling(15).mean().max()));F['pre_q_'+nm]=z(lambda y:np.log(seas(s,y,'05-01','05-31').mean()))
    for nm,s in(('loc',loc),('up',upr),('near',hill)):
        for k in(3,10,30): F[f'r{k}_{nm}']=z(lambda y:seas(s,y,'05-15','10-15').rolling(k).sum().max())
        F['rs_'+nm]=z(lambda y:seas(s,y,'06-01','09-30').sum());F['pre_r_'+nm]=z(lambda y:seas(s,y,'03-01','05-31').sum())
    F['pre_oni']={y:oni[y][3] for y in range(1984,2027)};F['pre_dmi']={y:np.nanmean(dmi.get(y,[np.nan]*12)[2:5]) for y in range(1984,2027)};F['pre_onidec']={y:oni[y-1][11] for y in range(1984,2027)}
    out[d['name']]=F
df=pd.DataFrame({(n,k):v for n,F in out.items() for k,v in F.items()});df.to_pickle('feat.pkl');print(df.shape,'nan',df.loc[1998:2025].isna().sum().sum(),df.loc[2026].isna().sum())
