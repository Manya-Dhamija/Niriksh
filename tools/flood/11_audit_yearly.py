"""INDEPENDENT AUDIT A. Own data assembly, own solver (sklearn Ridge on stacked rows), locked years opened here once."""
import json,numpy as np,pandas as pd
from sklearn.linear_model import Ridge
fz=json.load(open('frozen2.json'));at=json.load(open('atlas_area.json'));df=pd.read_pickle('feat2.pkl')
MM={'Bajali':'Barpeta','Tamulpur':'Baksa','Kamrup-Rural':'Kamrup','Kamrup-Metro':'Kamrup Metropolitan','Karbi Anglong':'Karbi Anglong East','West Karbi Anglong':'Karbi Anglong West','Southsalmara':'South Salmara-Mankachar'}
T=pd.DataFrame(at['districts'],index=at['years']);T.columns=[MM.get(c,c) for c in T.columns];T=T.T.groupby(level=0).sum().T;T=T.loc[:,T.mean()>1000];Y=np.log(T+300);ds=list(Y.columns);fs=fz['fs']
def run(tr,te,perm=None):
    x=np.array([[[df.loc[y,(d,f)] for f in fs] for d in ds] for y in (perm if perm is not None else tr)]);xt=np.array([[[df.loc[y,(d,f)] for f in fs] for d in ds] for y in te]);y=Y.loc[tr].values
    mu=y.mean(0);s=x.std((0,1));c=x.mean(0);A=(x-c)/s;B=(xt-c)/s;p=len(fs);lam=fz['lam']
    m=Ridge(alpha=lam*len(ds),fit_intercept=False,solver='svd').fit(A.reshape(-1,p),(y-mu).ravel());res=(y-mu)-A@m.coef_;out=mu+B@m.coef_
    for j in range(len(ds)): out[:,j]+=B[:,j]@Ridge(alpha=10*lam,fit_intercept=False,solver='svd').fit(A[:,j],res[:,j]).coef_
    return out,mu
dev=list(range(1998,2019));te=list(range(2019,2024));P,mu=run(dev,te);O=Y.loc[te].values
sse=lambda a:((a-O)**2).sum();last=Y.loc[[y-1 for y in te]].values;t=np.arange(21);tr=np.array([np.polyval(np.polyfit(t,Y.loc[dev].values[:,j],1),np.arange(21,26)) for j in range(len(ds))]).T
print('LOCKED 2019-23  skill vs average:',round(1-sse(P)/sse(np.tile(mu,(5,1))),3),'| last year:',round(1-sse(last)/sse(np.tile(mu,(5,1))),3),'| trend:',round(1-sse(tr)/sse(np.tile(mu,(5,1))),3))
ha=np.exp(P)-300;avg=np.exp(mu)-300
for i,y in enumerate(te): print(y,'ISRO',round(T.loc[y].sum()/1e5,2),'model',round(ha[i].sum()/1e5,2),'average',round(avg.sum()/1e5,2),'| district r',round(np.corrcoef(P[i]-mu,O[i]-mu)[0,1],2))
print('mean bias of log area: model',round((P-O).mean(),2),'average',round((mu-O).mean(),2))
ok=[]
for i in range(6):
    tr_=list(range(1998,2023+1));
rng=np.random.default_rng(1);nul=[]
for k in range(200):
    pp,m_=run(dev,te,perm=list(rng.permutation(dev)));nul.append(1-sse(pp)/sse(np.tile(m_,(5,1))))
print('shuffled-years null: mean',round(np.mean(nul),3),'95th pct',round(np.percentile(nul,95),3))
full=list(range(1998,2024));S=C=0
for y in full:
    k=[a for a in full if a!=y];p,m_=run(k,[y]);S+=((p[0]-Y.loc[y].values)**2).sum();C+=((m_-Y.loc[y].values)**2).sum()
print('leave-one-year-out, all 26 years:',round(1-S/C,3))
