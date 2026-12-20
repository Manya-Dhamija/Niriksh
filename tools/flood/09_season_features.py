import re,json,math,os,numpy as np,pandas as pd,netCDF4 as nc
D='../data/assam/';st=json.load(open(D+'stations.json'));ds=json.load(open(D+'districts.json'))['districts']
t=open('dl/atlas/atlas.txt',encoding='utf8',errors='ignore').read();t=t[t.index('Table – 4.2:'):]
rows=re.findall(r'\n(\d{1,3}) \n(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}) \n([^\n]+)',t);im={}
for n,d,m,y,s in rows:
    if 1998<=int(y)<=2023 and 1<=int(m)<=12: im.setdefault(int(y),set()).add(pd.Timestamp(int(y),int(m),int(d)))
print('images parsed',len(rows),'dates per year',{y:len(v) for y,v in sorted(im.items())});json.dump({y:sorted(str(a.date()) for a in v) for y,v in im.items()},open('imgdates.json','w'))
Q={}
for a in range(0,16,4):
    r=json.load(open(f'drv/q{a}.json'))
    for s,x in zip(st[a:a+4],r): Q[s['id']]=pd.Series(x['daily']['river_discharge'],index=pd.to_datetime(x['daily']['time']),dtype=float)
yrs=sorted(int(f[:4]) for f in os.listdir('imd') if f[:4].isdigit() and os.path.getsize('imd/'+f)>2e7);R=[]
for y in yrs:
    f=nc.Dataset(f'imd/{y}.nc');v=f.variables;la,lo=v['LATITUDE'][:],v['LONGITUDE'][:];i=(la>=23.9)&(la<=28.6);j=(lo>=89.5)&(lo<=97.5);r=np.ma.filled(v['RAINFALL'][:,i,j].astype(float),np.nan);r[r<0]=np.nan
    R.append(pd.DataFrame(r.reshape(len(r),-1),index=pd.date_range(f'{y}-01-01',periods=len(r))))
la,lo=np.array(la[i]),np.array(lo[j]);gy,gx=[a.ravel() for a in np.meshgrid(la,lo,indexing='ij')];R=pd.concat(R);ok=R.notna().mean()>.98;R=R.loc[:,ok];print("days with gaps",int(R.isna().all(axis=1).sum()),R.index[R.isna().all(axis=1)][:5]);R=R.interpolate(limit=5);gy,gx=gy[ok.values],gx[ok.values];print('IMD years',yrs[0],yrs[-1],len(yrs),'cells',len(gx),'JJAS state mean',R[R.index.month.isin([6,7,8,9])].mean(1).groupby(lambda d:d.year).sum().round(0).astype(int).to_dict())
YY=[y for y in yrs if y<=2025];base=[y for y in YY if 1991<=y<=2020];out={}
def near(s,days,k): return s.rolling(k).max().shift(-(k//2))
for i,d in enumerate(ds):
    lon,lat=(d['c'] if d['c'][0]>60 else d['c'][::-1]);barak=d['name'] in('Cachar','Karimganj','Hailakandi');dist=np.hypot((gy-lat)*111,(gx-lon)*100)
    sub={'loc':dist<45,'near':dist<130,'up':((gx>lon)&(gy>26.3)) if not barak else (dist<200)&(gx>lon-.2)};sub={k:(v if v.sum()>2 else dist<130) for k,v in sub.items()}
    cand=[s for s in st if ((s['id'] in('silchar','karimganj'))==barak)];big=[s for s in cand if s['river'] in('Brahmaputra','Barak','Kushiyara')];main=min(big,key=lambda s:math.hypot(s['lat']-lat,s['lon']-lon));oth=[s for s in cand if s not in big];trib=min(oth,key=lambda s:math.hypot(s['lat']-lat,s['lon']-lon)) if oth else main
    S={'q_main':np.log(Q[main['id']].clip(lower=1)),'q_trib':np.log(Q[trib['id']].clip(lower=1))}
    for k,m in sub.items():
        r=R.loc[:,m].mean(1)
        for w in(3,10,30): S[f'r{w}_{k}']=np.sqrt(r.rolling(w).sum())
    for k,s in S.items():
        s3=s.rolling(5,center=True).max() if k[0]=='q' else s   # GloFAS timing error of a couple of days
        sm={y:s[f'{y}-05-15':f'{y}-10-15'].max() for y in YY};mu=np.nanmean([sm[y] for y in base]);sd=np.nanstd([sm[y] for y in base])
        out[(d['name'],'S_'+k)]={y:(sm[y]-mu)/sd for y in YY}
        out[(d['name'],'I_'+k)]={y:(np.nanmax([s3.get(a,np.nan) for a in im[y]])-mu)/sd if y in im else np.nan for y in YY}
    out[(d['name'],'I_n')]={y:np.log(len(im[y])) if y in im else np.nan for y in YY}
df=pd.DataFrame(out);df.to_pickle('feat2.pkl');print(df.shape,'nan 98-23',df.loc[1998:2023].isna().sum().sum())
import yearly; from yearly import YR,L,nm,keep
o=df.loc[1998:2018];s=L[YR<=2018].mean(1)
for f in sorted({c[1] for c in df.columns}): print(f,round(np.corrcoef(np.mean([o[(nm[i],f)].values for i in keep],0),s)[0,1],2),end=' | ')
