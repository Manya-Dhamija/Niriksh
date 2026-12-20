"""Evidence step: lift the chance where radar saw water repeatedly. Offsets fitted on 2023 only. District totals are re-solved to ISRO's area afterwards, so this moves flooding between places and never adds any."""
import numpy as np,json
def solve(l,a,A):
    lo,hi=-14.,14.
    for _ in range(40):
        m=(lo+hi)/2
        if (a/(1+np.exp(-(l+m)))).sum()<A: lo=m
        else: hi=m
    return m
if __name__=='__main__':
    z=np.load('next.npz');E=z['A'];di=np.load('c_dist.npy');cls=np.load('c_cls.npy');p=np.load('p_year.npy');R=np.load('c_radar.npy',mmap_mode='r');ha=np.load('ha.npy')
    s=np.random.default_rng(7).choice(np.flatnonzero((cls!=3)&(di>0)),2500000,replace=False);land=np.bincount(di[(cls!=3)],weights=ha[cls!=3],minlength=34);samp=np.bincount(di[s],weights=ha[s],minlength=34);sc=samp/np.maximum(land,1)
    any_=sum((np.asarray(R[k])[s]>=1).astype(int) for k in range(2,8));q=np.clip(p[s],1e-4,.97);lg=np.log(q/(1-q));O={y:np.asarray(R[y-2015])[s]>=1 for y in(2023,2024)};d=di[s];H=ha[s].astype(float)
    def pred(b,y):
        l=lg+b[any_];out=np.zeros(len(s))
        for i in range(1,34):
            j=d==i
            if j.any(): out[j]=1/(1+np.exp(-(l[j]+solve(l[j],H[j],E[i-1,y-1998]*sc[i]))))
        return out
    b=np.zeros(7)
    for it in range(12):
        P=pred(b,2023)
        for k in range(1,7):
            m=any_==k;t=O[2023][m].mean();c=P[m].mean()
            if t>c or b[k]>0: b[k]=max(0,b[k]+np.log(t/(1-t))-np.log(c/(1-c)))
        b=np.maximum.accumulate(b)
    print('offsets',b.round(2));json.dump(b.tolist(),open('evidence.json','w'))
    for n,bb in(('before',b*0),('after',b)):
        for y in(2023,2024):
            P=pred(bb,y);o=O[y];c=int(o.sum());j=np.argsort(-(P+1e-9*np.random.default_rng(1).random(len(P))))[:c];h=o[j].mean();print(n,y,'(fitted)' if y==2023 else '(never seen)','said/radar saw by count',[(round(float(P[any_==k].mean()),2),round(float(o[any_==k].mean()),2)) for k in range(7)],'overlap',round(h/(2-h),3),'Brier',round(float(((P-o)**2).mean()),4),'caught in top 13.5%',round(o[np.argsort(-P)[:int(.135*len(P))]].sum()/c,2))
