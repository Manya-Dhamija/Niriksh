# STEP D: odds for NEXT year. Forward chaining: stand at the end of year t-1, issue a distribution for year t from past years only. CRPS, lower is better.
import numpy as np,json
E=np.load('atlas_E.npy');keep=E.mean(1)>1000;S=E[keep]/1e3;Y=np.arange(1998,2024);im=json.load(open('imgdates.json'))
def crps(x,w,o): w=w/w.sum();return (w*abs(x-o)).sum()-.5*(w[:,None]*w[None]*abs(x[:,None]-x[None])).sum()
W={'all past years':lambda a:np.ones_like(a),'last 5':lambda a:(a<=5)*1.,'last 10':lambda a:(a<=10)*1.,'last 15':lambda a:(a<=15)*1.,'fading memory 8y':lambda a:.5**(a/8),'fading memory 15y':lambda a:.5**(a/15),'last year only':lambda a:(a==1)*1.}
for k,f in W.items():
    r=[];st=[];cov=[]
    for t in range(8,26):
        w=f((t-np.arange(t)).astype(float));r.append([crps(s[:t],w,s[t]) for s in S]);x=S.sum(0);st.append(crps(x[:t],w,x[t]))
        for s in S:
            o=np.argsort(s[:t]);c=np.cumsum(w[o])/w.sum();lo=s[:t][o][np.searchsorted(c,.1)];hi=s[:t][o][min(t-1,np.searchsorted(c,.9))];cov.append(lo<=s[t]<=hi)
    r=np.array(r);print(f'{k:20s} district CRPS {r.mean():.2f}  (2006-14 {r[:9].mean():.2f}, 2015-23 {r[9:].mean():.2f})  state {np.mean(st):.0f}  80% range held {np.mean(cov)*100:.0f}%')
