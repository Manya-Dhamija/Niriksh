import numpy as np,pandas as pd,json,os,netCDF4 as nc
from yearly import YR,L,nm,keep,loyo,skill
old=pd.read_pickle('feat.pkl');yrs=range(1988,2024);v={}
for y in yrs:
    f=nc.Dataset(f'imd/{y}.nc').variables;i=(f['LATITUDE'][:]>=24)&(f['LATITUDE'][:]<=28.5);j=(f['LONGITUDE'][:]>=89.5)&(f['LONGITUDE'][:]<=97.5)
    r=np.ma.filled(f['RAINFALL'][:,i,j].astype(float),np.nan);r[r<0]=np.nan;m=np.nanmean(r,(1,2));v[y]=(m[59:151].sum(),m[151:273].sum())
v=pd.DataFrame(v,index=['mam','jjas']).T;z=(v-v.mean())/v.std();d=YR<=2018
col={'rain Mar-May':z.mam.loc[1998:2023].values,'last monsoon rain':z.jjas.loc[1997:2022].values,'El Nino (Mar-May)':np.array([old.loc[y,(nm[0],'pre_oni')] for y in YR]),'El Nino (prev winter)':np.array([old.loc[y,(nm[0],'pre_onidec')] for y in YR]),'Indian Ocean':np.array([old.loc[y,(nm[0],'pre_dmi')] for y in YR]),
 'river in May':np.array([np.mean([old.loc[y,(nm[i],'pre_q_main')] for i in keep]) for y in YR])}
for k,c in list(col.items())+[('all six',None)]:
    x=np.stack(list(col.values()),-1) if c is None else c[:,None];x=np.repeat(x[:,None,:],len(keep),1)
    print(f'{k:24s}',[round(float(skill(*loyo(x[d],L[d],l),L[d])),3) for l in(1,10,100)])
