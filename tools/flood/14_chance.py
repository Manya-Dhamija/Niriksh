# expected yearly flood chance per cell, cross-fitted: every district is predicted by a model that never saw it
import json,numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor as HR
hz=np.load('c_hz.npy');di=np.load('c_dist.npy');cls=np.load('c_cls.npy')
MID=np.array([0,1.9,5,8.4,12.4,18.])/26
N=['c_hand','c_wc','c_occ','f_rad1','f_rad5','f_rad15','f_rad45','f_hand5','f_hand15','f_hand45','f_occ5','f_occ15','f_occ45','f_dist','f_dbig','f_strict','f_tot']
F=[np.load(n+'.npy',mmap_mode='r') for n in N]
def X(s):
    x=np.stack([np.nan_to_num(np.asarray(f[s]).astype(np.float32),nan=30,posinf=60) for f in F],1);x[:,0]=np.clip(x[:,0],0,60);x[:,2]=np.where(x[:,2]>100,0,x[:,2]);return x
fo=np.random.default_rng(5).permutation(34)%5
ok=np.flatnonzero((cls!=3)&(hz<6)&(di>0));s=np.sort(np.random.default_rng(0).choice(ok,900000,replace=False));x=X(s);y=MID[hz[s]];f=fo[di[s]];M=[]
for k in range(5): M.append(HR(loss='poisson',max_iter=220,learning_rate=.08,max_leaf_nodes=15,min_samples_leaf=400,l2_regularization=5).fit(x[f!=k],y[f!=k]))
out=np.zeros(len(hz),np.float32);fd=fo[di]
for a in range(0,len(hz),1_000_000):
    sl=np.arange(a,min(len(hz),a+1_000_000));xx=X(sl);ff=fd[sl]
    for k in range(5):
        j=ff==k
        if j.any(): out[sl[j]]=M[k].predict(xx[j])
out[cls==3]=0;np.save('p_year2.npy',np.clip(out,0,.97));print('done',out.mean())
