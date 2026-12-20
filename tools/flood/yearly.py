import json,numpy as np,pandas as pd,sys
E=np.load('atlas_E.npy');nm=json.load(open('names.json'));df=pd.read_pickle('feat.pkl');keep=[i for i in range(len(nm)) if E[i].mean()>1000]
YR=np.arange(1998,2024);L=np.log(E[keep]+300).T  # year x district
SETS={'HINDCAST':{'river':['q_main','q_trib'],'river15':['q15_main','q15_trib'],'rain':['r3_near','r10_near','r30_near','rs_near'],'river+rain':['q15_main','q15_trib','q_main','r10_near','r30_near','rs_near','r10_up','rs_up'],
 'all':['q_main','q_trib','q15_main','q15_trib','r3_loc','r10_loc','r30_loc','rs_loc','r3_near','r10_near','r30_near','rs_near','r10_up','r30_up','rs_up','pre_r_near','pre_oni','pre_dmi']},
 'PRESEASON':{'ocean':['pre_oni','pre_dmi','pre_onidec'],'wet':['pre_q_main','pre_q_trib','pre_r_near','pre_r_up'],'ocean+wet':['pre_oni','pre_dmi','pre_onidec','pre_q_main','pre_q_trib','pre_r_near','pre_r_up']}}
def X(fs,yrs): return np.stack([[ [df.loc[y,(nm[i],f)] for f in fs] for i in keep] for y in yrs]).astype(float)
XA={m:{k:X(f,YR) for k,f in s.items()} for m,s in SETS.items()}
def fit_pred(x,y,xt,lam,dev=True):
    """shared weights (strength lam) + small district-specific departures (10x stronger shrinkage); lam counts in 'district-years'"""
    mu=y.mean(0);mx=x.mean((0,1));sx=x.std((0,1))+1e-9;Z=(x-mx)/sx;ZT=(xt-mx)/sx;zm=Z.mean(0);Z=Z-zm;ZT=ZT-zm;n,d,p=Z.shape;r=y-mu
    A=Z.reshape(-1,p);w=np.linalg.solve(A.T@A+lam*d*np.eye(p),A.T@r.ravel());out=mu+ZT@w
    if dev:
        res=r-Z@w
        for j in range(d): out[:,j]+=ZT[:,j]@np.linalg.solve(Z[:,j].T@Z[:,j]+10*lam*np.eye(p),Z[:,j].T@res[:,j])
    return out
def loyo(x,y,lam): 
    P=np.zeros_like(y);C=np.zeros_like(y)
    for t in range(len(y)):
        k=np.arange(len(y))!=t;P[t]=fit_pred(x[k],y[k],x[t:t+1],lam)[0];C[t]=y[k].mean(0)
    return P,C
def skill(P,C,y): return 1-((P-y)**2).sum()/((C-y)**2).sum()
if __name__=='__main__':
    dev=YR<=2018;out={}
    for m in SETS:
        best=None
        for k,x in XA[m].items():
            s=[(skill(*loyo(x[dev],L[dev],lam),L[dev]),lam) for lam in(1,3,10,30,100,300)];b=max(s);print(m,k,'dev LOYO skill by shrinkage',[round(float(v),2) for v,_ in s])
            if best is None or b[0]>best[0]: best=(*b,k)
        out[m]=dict(dev=float(best[0]),lam=best[1],set=best[2]);print('FROZEN',m,out[m])
    json.dump(out,open('frozen.json','w'))
    print('lag-1 autocorrelation of state severity, dev',np.corrcoef(L[dev].mean(1)[1:],L[dev].mean(1)[:-1])[0,1].round(2))
