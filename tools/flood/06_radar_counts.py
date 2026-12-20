import sys,math,json,numpy as np,pyarrow.parquet as pq
D='../data/assam/';g=json.load(open(D+'grid.json'));N=2**11*256;W=(g['x1']-g['x0']+1)*256;H=(g['y1']-g['y0']+1)*256
idx=np.load('idx.npy');cnt=np.zeros((10,len(idx)),np.uint8);mon=np.zeros((10,len(idx)),np.uint8)
for t in ('N24E087','N24E090','N24E093','N27E087','N27E090','N27E093'):
    keep=[]
    for b in pq.ParquetFile(f'cache/ms/{t}.parquet').iter_batches(1_000_000,columns=['lat','lon','dem_metric_2','soil_moisture_sca','soil_moisture_zscore','soil_moisture','temp','land_cover','edge_false_positives','year','month']):
        d=b.to_pandas();d=d[(d.lon>89.66)&(d.lat<28)&(d.lat>24.1)&(d.year>=2015)&(d.year<=2024)&(d.month>=5)&(d.month<=10)&(d.dem_metric_2<10)&(d.soil_moisture_sca>1)&(d.soil_moisture_zscore>1)&(d.soil_moisture>20)&(d.temp>0)&(d.land_cover!=60)&(d.edge_false_positives==0)]
        if not len(d): continue
        lo,la=d.lon.values.astype(float),d.lat.values.astype(float);c=((lo+180)/360*N*3).astype(np.int64)-g['x0']*768;r=((1-np.arcsinh(np.tan(np.radians(la)))/math.pi)/2*N*3).astype(np.int64)-g['y0']*768
        ok=(c>=0)&(c<W*3)&(r>=0)&(r<H*3);c,r=c[ok],r[ok];full=(r//3)*W+c//3;k=np.searchsorted(idx,full);k[k==len(idx)]=0;ok2=idx[k]==full
        keep.append(np.unique((((d.year.values[ok]-2015).astype(np.int64)*len(idx)+k)*9+(r%3)*3+c%3)[ok2]))
    u=np.unique(np.concatenate(keep))//9;np.add.at(cnt.reshape(-1),u,1);print(t,len(u),flush=True);del u,keep
np.save('c_radar.npy',cnt)
