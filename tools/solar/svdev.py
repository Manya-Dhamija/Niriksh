import pandas as pd,numpy as np,json
P='dl/pv/';i=pd.read_csv(P+'9068_irradiance_data.csv',parse_dates=['measured_on'],index_col=0).iloc[:,[0,2]];d=json.load(open(P+'dev.json'))
i=i.where((i>-10)&(i<1500));i[(i.iloc[:,0]-i.iloc[:,1]).abs()>150]=np.nan;m=i.mean(axis=1).loc['2018':'2019'];m.index=m.index.tz_localize('America/Denver',ambiguous='NaT',nonexistent='NaT');m=m[m.index.notna()].tz_convert('UTC').resample('h').agg(['mean','count'])
for k,v in d.items():
    if not isinstance(v,list): print(k,round(v));continue
    s=pd.Series(v,index=pd.date_range(k[-4:]+'-01-01',periods=len(v),freq='h',tz='UTC'));x=pd.concat([s,m['mean'].where(m['count']>=10)],axis=1).dropna();x.columns=['e','o'];dd=x.groupby(x.index.date).sum();n=x.groupby(x.index.date).size();dd=dd[n>=22]
    clr=dd[dd.o>dd.o.rolling(30,center=True,min_periods=5).quantile(.8)]
    print(k,'days',len(dd),'sum bias %',round((dd.e.sum()/dd.o.sum()-1)*100,1),'clear days %',round((clr.e.sum()/clr.o.sum()-1)*100,1),'daily r',round(dd.corr().iloc[0,1],3),'measured kWh/m2/yr',round(dd.o.mean()*.365))
