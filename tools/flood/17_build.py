"""Chance of flooding next monsoon for every cell, and district ranges. Combines: where (p_year), how much (ISRO 1998-2023 + yearly model 2024-25), fading memory weights."""
import os,sys,json,math,shutil,numpy as np,pandas as pd
from PIL import Image
from scipy.ndimage import uniform_filter
from yearly import fit_pred
D=os.environ.get('NIRIKSH_DATA','../data/assam/')
g=json.load(open(D+'grid.json'));W=(g['x1']-g['x0']+1)*256;H=(g['y1']-g['y0']+1)*256;idx=np.load('idx.npy');di=np.load('c_dist.npy');cls=np.load('c_cls.npy');ha=np.load('ha.npy').astype(np.float64);p=np.load('p_year.npy');E=np.load('atlas_E.npy');nm=json.load(open('names.json'));st=json.load(open(D+'stations.json'))
Y=list(range(1998,2026));keep=[i for i in range(33) if E[i].mean()>1000]
fz=json.load(open('frozen2.json'));df=pd.read_pickle('feat2.pkl');imp=np.median([len(v) for v in json.load(open('imgdates.json')).values()])
X=lambda ys,pre:np.array([[[df.loc[y,(nm[i],f if pre=='I' else ('S_'+f[2:] if f!='I_n' else f))] for f in fz['fs']] for i in keep] for y in ys],float)
xt=X([2024,2025],'S');xt[...,fz['fs'].index('I_n')]=np.log(19)   # recent yearly number of images
P=np.exp(fit_pred(X(range(1998,2024),'I'),np.log(E[keep]+300).T,xt,fz['lam']))-300
A=np.zeros((33,28));A[:,:26]=E;A[keep,26:]=np.maximum(P.T,0);A[[i for i in range(33) if i not in keep],26:]=E[[i for i in range(33) if i not in keep]].mean(1)[:,None]
R=np.load('c_radar.npy',mmap_mode='r');rad=[float((ha*(np.asarray(R[k])>=1)*(cls!=3)).sum()/1e5) for k in range(2,10)]
print('2024, 2025 estimate, lakh ha',(A[:,26:].sum(0)/1e5).round(2),'| radar seen 2017-24',np.round(rad,2),'| ISRO/radar ratio',np.round(A[:,19:27].sum(0)/1e5/np.array(rad),2))
w=.5**((2026-np.array(Y)-1)/8);w/=w.sum()
land=(cls!=3)&(di>0);ph=np.clip(p,1e-4,.97);lg=np.log(ph/(1-ph));c8=sum((np.asarray(R[k])>=1).astype(np.float32) for k in range(2,10))*6/8;lg=(lg+np.interp(c8,np.arange(7),json.load(open('evidence.json')))).astype(np.float32);nxt=np.zeros(len(idx),np.float32);allp=np.zeros(len(idx),np.float32);DL=np.full((33,28),-14.)
pi=np.asarray(Image.open(D+'pop.png')).astype(np.uint32);pop=(pi[:,:,0]*256+pi[:,:,1])/10.;pw=pop.shape[1];b=(idx//W//8)*pw+(idx%W)//8;cnt=np.bincount(b[land],minlength=pop.size);ppl=np.where(land,pop.reshape(-1)[b]/np.maximum(cnt[b],1),0)
crop=ha*(cls==1);built=ha*(cls==2);H_=np.zeros((33,28,3))
for i in range(33):
    j=np.flatnonzero(land&(di==i+1));l=lg[j].astype(np.float64);a=ha[j];ed=np.linspace(l.min(),l.max()+1e-6,400);k=np.digitize(l,ed)-1;M=[np.bincount(k,weights=v,minlength=400) for v in(a,ppl[j],crop[j])];mid=(ed+(ed[1]-ed[0])/2);tab=np.zeros(400)
    for t in range(28):
        lo,hi=-14.,14.
        for _ in range(50):
            m=(lo+hi)/2;v=(M[0]/(1+np.exp(-(mid+m)))).sum();lo,hi=(m,hi) if v<A[i,t] else (lo,m)
        DL[i,t]=m;q=1/(1+np.exp(-(mid+m)));tab+=w[t]*q;H_[i,t]=[(M[1]*q).sum(),(M[2]*q).sum(),(M[0]*q).sum()]
    nxt[j]=tab[k];allp[j]=sum(1/(1+np.exp(-(mid+DL[i,t]))) for t in range(26))[k]/26
hz=np.load('c_hz.npy');MID=np.array([0,1.9,5,8.4,12.4,18.])/26;ok=land&(hz<6)
for a,b_ in zip([0,.01,.03,.06,.1,.2,.3,.4,.5,.6],[.01,.03,.06,.1,.2,.3,.4,.5,.6,1]):
    m=ok&(allp>=a)&(allp<b_);print('final vs ISRO 1998-2023',a,round(float(allp[m].mean()*100),1),round(float(MID[hz[m]].mean()*100),1),round(float(ha[m].sum()/1e5),2))
q=np.zeros(len(idx),np.uint8);x=np.clip(nxt,1e-9,.95);q=np.clip(np.round((np.log(x/(1-x))+5.3)/.25),0,31).astype(np.uint8);q[~land]=0
pv=np.where(np.arange(32)==0,0,1/(1+np.exp(5.3-.25*np.arange(32))));lev=np.where(pv>=.5,1,np.where(pv>=.25,2,np.where(pv>=.1,3,np.where(pv>=.02,4,0))));C=np.where(land,lev[q],0).astype(np.uint8)
print('area by level lakh ha',[round(float(ha[C==k].sum()/1e5),2) for k in range(5)],'people lakh',[round(float(ppl[C==k].sum()/1e5),1) for k in range(5)])
print('state by year: area lakh ha, people lakh',{y:(round(A[:,t].sum()/1e5,1),round(H_[:,t,0].sum()/1e5,1)) for t,y in enumerate(Y)})
def rng(v):
    o=np.argsort(v);c=np.cumsum(w[o]);return [round(float((v*w).sum()))]+[round(float(v[o][np.searchsorted(c,z)])) for z in(.1,.5,.9)]
np.savez('next.npz',C=C,q=q,nxt=nxt,H=H_,A=A,w=w,DL=DL);ds=json.load(open(D+'districts.json'));per=lambda j,v:[round(float(z),1) for z in np.bincount(C[j],weights=v[j],minlength=5)]
for i,d in enumerate(ds['districts']):
    j=np.flatnonzero(land&(di==i+1));d.update(people=per(j,ppl),crop=per(j,crop),built=per(j,built),area=per(j,ha),hist=[[round(z) for z in r] for r in H_[i].tolist()],years=[[round(z) for z in r] for r in H_[i,19:27].tolist()],next=dict(people=rng(H_[i,:,0]),crop=rng(H_[i,:,1]),area=rng(H_[i,:,2])))
ds['next']=dict(people=rng(H_[:,:,0].sum(0)),crop=rng(H_[:,:,1].sum(0)),area=rng(H_[:,:,2].sum(0)),w=[round(float(z),4) for z in w],from_=1998,measured=2023);print(ds['next'])
# facilities + roads: average chance of the land within ~100 m
full=np.zeros(H*W,np.float32);full[idx]=nxt;ln=np.zeros(H*W,np.float32);ln[idx[land]]=1;s3=uniform_filter(full.reshape(H,W),3);n3=uniform_filter(ln.reshape(H,W),3);del full;pm=np.where(n3>.05,s3/np.maximum(n3,.05),0);del s3,n3,ln
dg=np.zeros(H*W,np.uint8);dg[idx]=di;dg=dg.reshape(H,W);N=2**19
col=lambda lo:int((lo+180)/360*N)-g['x0']*256
row=lambda la:int((1-math.asinh(math.tan(math.radians(la)))/math.pi)/2*N)-g['y0']*256
def at(lo,la):
    r,c=row(la),col(lo)
    if not(0<=r<H and 0<=c<W) or dg[r,c]==0: return None
    v=pm[r,c];return int(dg[r,c])-1,(1 if v>=.5 else 2 if v>=.25 else 3 if v>=.1 else 4 if v>=.02 else 0),round(float(v)*100)
fac=[[t,n,lo,la,*z] for t,n,lo,la in json.load(open(D+'facilities.json',encoding='utf8')) if (z:=at(lo,la))]
json.dump(fac,open(D+'facilities-risk.json','w',encoding='utf8'),separators=(',',':'),ensure_ascii=False);rk=np.zeros((33,5));rd={}
for h,ref,v in json.load(open(D+'roads.json',encoding='utf8')):
    for i in range(0,len(v)-2,2):
        lo,la,lo2,la2=v[i:i+4];L=math.hypot((lo2-lo)*111.32*math.cos(math.radians(la)),(la2-la)*111.2);z=at((lo+lo2)/2,(la+la2)/2)
        if not z: continue
        rk[z[0],z[1]]+=L
        if z[1] and ref: rd.setdefault((z[0],ref),[0]*5)[z[1]]+=L
for i,d in enumerate(ds['districts']):
    d['roads']=[round(float(z),1) for z in rk[i]];d['roadNames']=[[r,*[round(z,1) for z in e[1:]]] for (n,r),e in sorted(rd.items(),key=lambda z:-sum(z[1])) if n==i and sum(e)>.5][:25]
json.dump(ds,open(D+'districts.json','w',encoding='utf8'),separators=(',',':'),ensure_ascii=False);print('facilities by level',np.bincount([f[5] for f in fac],minlength=5),'roads km',rk.sum(0).round())
# tiles: R height x10, G land use<<5 | chance step (0-31), B radar years
rgb=np.load('cache/rgb.npy',mmap_mode='r');G=np.zeros(H*W,np.uint8);G[idx]=q|(np.minimum(cls,5)<<5);G=G.reshape(H,W);B=np.zeros(H*W,np.uint8);B[idx]=np.load('cache/radar.npy',mmap_mode='r').reshape(-1)[idx];B=B.reshape(H,W);sz=0
shutil.rmtree(D+'tiles');os.makedirs(D+'tiles');hd=lambda sl:np.asarray(rgb[sl][...,0])
for t in g['tiles']:
    x,y=map(int,t.split('_'));i,j=(x-g['x0'])*256,(y-g['y0'])*256;s=np.s_[j:j+256,i:i+256];f=f'{D}tiles/{t}.png';Image.fromarray(np.dstack([hd(s),G[s],B[s]])).save(f,optimize=True);sz+=os.path.getsize(f)
o=np.s_[4::8,4::8];Image.fromarray(np.dstack([hd(o),G[o],B[o]])).save(D+'overview.png',optimize=True);print('tiles MB',round(sz/1e6,1),'overview KB',os.path.getsize(D+'overview.png')//1024)
