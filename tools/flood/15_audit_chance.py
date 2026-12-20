"""INDEPENDENT AUDIT C. Is the yearly chance calibrated, and does it find floods in years it never saw (radar 2023, 2024)?"""
import json,numpy as np
from sklearn.metrics import roc_auc_score
hz=np.load('c_hz.npy');di=np.load('c_dist.npy');cls=np.load('c_cls.npy');ha=np.load('ha.npy');p=np.load('p_year.npy');R=np.load('c_radar.npy',mmap_mode='r');E=np.load('atlas_E.npy');nm=json.load(open('names.json'))
ok=(cls!=3)&(hz<6)&(di>0);MID=np.array([0,1.9,5,8.4,12.4,18.])/26
print('CALIBRATION in unseen districts: predicted chance -> actual ISRO frequency')
for a,b in zip([0,.01,.03,.06,.1,.2,.3,.4,.5,.6],[.01,.03,.06,.1,.2,.3,.4,.5,.6,1]):
    m=ok&(p>=a)&(p<b);print(f'  {a:.2f}-{b:.2f}  said {p[m].mean():.3f}  was {MID[hz[m]].mean():.3f}  area {ha[m].sum()/1e5:.2f} lakh ha')
A=np.bincount(di,weights=p*ha,minlength=34)[1:];O=E.mean(1);big=O>1000;print('mean yearly area: model',round(A.sum()/1e5,2),'ISRO',round(O.sum()/1e5,2),' district r',round(np.corrcoef(A[big],O[big])[0,1],3),'median abs error %',round(float(np.median(abs(A-O)[big]/O[big])*100)))
print({nm[i]:(round(A[i]/1e3),round(O[i]/1e3)) for i in range(33) if big[i]})
fr=np.load('f_rad1.npy');L=(cls!=3)&(di>0);s=np.random.default_rng(3).choice(np.flatnonzero(L),1500000,replace=False);hand=np.nan_to_num(np.load('c_hand.npy')[s],nan=60)
strict=sum((np.asarray(R[y])[s]>=4).astype(int) for y in range(2,8))
for y,k in((2023,8),(2024,9)):
    o=np.asarray(R[k])[s]>=1;n=int(o.sum());print(y,'hidden radar year, flooded share',round(o.mean(),3))
    for t,v in(('new model',p[s]),('old site (strict radar count)',strict),('height above river',-hand)):
        j=np.argsort(-(v+1e-9*np.random.default_rng(1).random(len(s))));h=o[j[:n]].mean();m2=int(.135*len(s));print(f'   {t:30s} AUC {roc_auc_score(o,v):.3f}  overlap {h/(2-h):.2f}  caught when warning 13.5% of land {o[j[:m2]].sum()/n:.2f}')
