import numpy as np,pandas as pd,json,yearly as Yl
from yearly import YR,L,nm,keep,fit_pred,loyo,skill
df=pd.read_pickle('feat2.pkl')
def X(fs,yrs): return np.stack([[[df.loc[y,(nm[i],f)] for f in fs] for i in keep] for y in yrs]).astype(float)
q=['q_main','q_trib'];r=['r3_near','r10_near','r30_near'];rl=['r10_loc','r30_loc'];u=['r10_up','r30_up']
G={'season river':['S_'+k for k in q],'imaged river':['I_'+k for k in q],'imaged river+n':['I_'+k for k in q]+['I_n'],'imaged rain':['I_'+k for k in r],'imaged river+rain':['I_'+k for k in q+['r10_near','r30_near']],
 'imaged river+rain+n':['I_'+k for k in q+['r10_near','r30_near']]+['I_n'],'imaged river+rain+up+n':['I_'+k for k in q+['r10_near','r30_near','r30_up','r10_loc']]+['I_n'],'season rain':['S_r10_near','S_r30_near'],'season river+rain':['S_'+k for k in q+['r10_near','r30_near']],'season river+rain loc':['S_'+k for k in q+['r3_near','r10_near','r30_near','r10_loc','r30_loc','r30_up']],'both':['S_'+k for k in q+['r10_near','r30_near']]+['I_'+k for k in q+['r10_near','r30_near']]+['I_n'],'season river+rain+n':['S_'+k for k in q+['r10_near','r30_near']]+['I_n']}
if __name__=='__main__':
    d=YR<=2018;best=(-9,)
    for k,f in G.items():
        x=X(f,YR[d]);s=[(round(float(skill(*loyo(x,L[d],l),L[d])),3),l) for l in(.3,1,3,10,30,100)];b=max(s);best=max(best,(*b,k));P,C=loyo(x,L[d],b[1])
        print(f'{k:26s}',[a for a,_ in s],'state r',np.corrcoef(P.mean(1),L[d].mean(1))[0,1].round(2))
    print('best',best);json.dump(dict(dev=best[0],lam=best[1],set=best[2],fs=G[best[2]]),open('frozen2.json','w'))
