"""One number (extra real-world loss) tested leave-one-plant-group-out. Age loss is the app's own: 1.5% first year, 0.5% after."""
import numpy as np,pandas as pd,json,re
m=pd.read_csv('dl/pv/2107_meter_15m_data.csv',index_col=0).iloc[:,0];print('2107 99th, 99.9th percentile reading',m.quantile([.99,.999]).round().tolist(),'for 893 kW of panels -> readings are kW, divide by 4 for kWh')
age=lambda n:1-.015-.005*(n-1)
raw={'old':{'NSM I':[-1.1],'NSM II':[2.6],'CO tracker':[6.3,6.2,3.8],'CA fixed':[(1-x)*400-100 for x in(.704,.724,.723,.723,.724)]},'perez':{'NSM I':[.3],'NSM II':[4.2],'CO tracker':[8.2,8.3,5.6],'CA fixed':[(1-x)*400-100 for x in(.70,.72,.72,.719,.721)]}}
for v,g in raw.items():
    e={k:np.mean([(1+x/100)*(1 if k[0]=='N' else age(n)) for x,n in zip(a,{'CO tracker':[3,4,5],'CA fixed':[2,3,4,5,6]}.get(k,[1]))]) for k,a in g.items()}
    print(v,'model / measured after ageing',{k:round(x,3) for k,x in e.items()})
    r=[];
    for k in e: f=np.mean([e[j] for j in e if j!=k]);r.append(e[k]/f-1);print('   left out',k.ljust(11),'extra loss from the others',round((1-1/f)*100,1),'% -> error',round(r[-1]*100,1),'%')
    F=np.mean(list(e.values()));print('   mean abs error before',round(np.mean([abs(x-1) for x in e.values()])*100,1),'% after, left-out',round(np.mean(np.abs(r))*100,1),'%  all-group factor',round((1-1/F)*100,1),'%  spread between plants',round(np.std(list(e.values()),ddof=1)*100,1),'%')
