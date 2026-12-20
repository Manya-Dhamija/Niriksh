import json,numpy as np
from scipy.ndimage import uniform_filter,distance_transform_edt,zoom
D='../data/assam/';g=json.load(open(D+'grid.json'));W=(g['x1']-g['x0']+1)*256;H=(g['y1']-g['y0']+1)*256;idx=np.load('idx.npy')
def ms(full,ks,tag):   # neighbourhood means at several scales, in strips
    for k in ks:
        o=np.empty(len(idx),np.float32);p=0
        for a in range(0,H,512):
            lo=max(0,a-k);s=uniform_filter(full[lo:min(H,a+512+k)].astype(np.float32),k,mode='nearest')[a-lo:a-lo+min(512,H-a)];i0,i1=np.searchsorted(idx,[a*W,(a+512)*W]);o[i0:i1]=s.reshape(-1)[idx[i0:i1]-a*W]
        np.save(f'f_{tag}{k}.npy',o.astype(np.float16));print(tag,k,o.mean(),flush=True)
R=np.load('c_radar.npy',mmap_mode='r');ha=np.load('c_hand.npy')
def grid(v,dt,fill=0): f=np.full(H*W,fill,dt);f[idx]=v;return f.reshape(H,W)
fr=np.zeros(len(idx),np.uint8)
for y in range(2,8): fr+=(np.asarray(R[y])>=1)          # 2017-2022 only: 2023 and 2024 stay hidden
np.save('f_rad1.npy',fr);G=grid(fr,np.uint8);ms(G,(5,15,45),'rad');del G
h=np.load('cache/hand.npy',mmap_mode='r');G=np.empty((H,W),np.uint8)
for a in range(0,H,512): G[a:a+512]=np.clip(np.nan_to_num(np.asarray(h[a:a+512]).astype(np.float32),nan=25,posinf=25)*8,0,200)
ms(G,(5,15,45),'hand');del G
o=np.load('cache/occ.npy',mmap_mode='r');G=np.empty((H,W),np.uint8);o_=o
for a in range(0,H,512): x=np.asarray(o[a:a+512]);G[a:a+512]=np.where(x>100,0,x)
ms(G,(5,15,45),'occ');del G
cls=np.load('c_cls.npy');w=grid((cls==3).astype(np.uint8),np.uint8)
w4=w[:H//4*4,:W//4*4].reshape(H//4,4,W//4,4).mean((1,3))>.5;d=np.minimum(distance_transform_edt(~w4).astype(np.float32),400);r,c=idx//W,idx%W;np.save('f_dist.npy',d[np.minimum(r//4,H//4-1),np.minimum(c//4,W//4-1)].astype(np.float16))
# big-river distance only
from scipy.ndimage import binary_opening
b=binary_opening(w4,np.ones((3,3)));d=np.minimum(distance_transform_edt(~b).astype(np.float32),600);np.save('f_dbig.npy',d[np.minimum(r//4,H//4-1),np.minimum(c//4,W//4-1)].astype(np.float16));print('ok')
