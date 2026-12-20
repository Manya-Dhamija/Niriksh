import pandas as pd,numpy as np,json
P='dl/pv/';d=json.load(open(P+'lock.json'))
a=pd.read_csv(P+'9068_ac_power_data.csv',parse_dates=['measured_on'],index_col=0,low_memory=False).iloc[:,12];a=pd.to_numeric(a,errors='coerce');a=a[~a.index.duplicated()]
m=pd.read_csv(P+'2107_meter_15m_data.csv',parse_dates=['measured_on'],index_col=0).iloc[:,0];m=m[~m.index.duplicated()];print('2107 meter',m.describe().round(1).to_dict())
def utc(s,z): s=s.copy();s.index=s.index.tz_localize(z,ambiguous='NaT',nonexistent='NaT');return s[s.index.notna()].tz_convert('UTC')
A={'9068':utc(a,'America/Denver').resample('h').mean(),'2107':utc(m,'America/Los_Angeles').resample('h').agg(lambda x:x.sum() if len(x)>=4 else np.nan)}
if A['2107'].max()>2000: pass
for k in('9068','2107'):
    o=A[k];print('\n',k,'measured by year MWh',(o.groupby(o.index.year).sum()/1e3).round(0).to_dict())
    for v in('old','nasa+perez','sat+perez','FROZEN blend+perez'):
        r=[]
        for q,x in d.items():
            i,y,w=q.split('|')
            if i!=k or w!=v: continue
            e=pd.Series(x,index=pd.date_range(y+'-01-01',periods=len(x),freq='h',tz='UTC'));j=pd.concat([e,o],axis=1).dropna();j.columns=['e','o'];g=j.groupby(j.index.date).sum();n=j.groupby(j.index.date).size();g=g[(n>=23)&(g.o>.15*g.e)];r.append((y,len(g),round((g.e.sum()/g.o.sum()-1)*100,1),round(g.corr().iloc[0,1],2)))
        print('  ',v.ljust(20),r)
