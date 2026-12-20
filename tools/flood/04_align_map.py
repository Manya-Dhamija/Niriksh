# Georeference ISRO's hazard map by matching its blue rivers to our permanent-water map. No flood data is used.
import json,math,numpy as np
from PIL import Image
from rasterio.warp import transform
from scipy.ndimage import distance_transform_edt,zoom
from scipy.optimize import minimize
A=np.array(Image.open('dl/atlas/hazard.png')).astype(int);H,W,_=A.shape
blue=(A[:,:,0]<70)&(abs(A[:,:,1]-112)<45)&(A[:,:,2]>210);blue[:,int(W*.7):][int(H*.5):]=False
g=json.load(open('../data/assam/grid.json'));N=2**11*256
rgb=np.load('cache/rgb.npy',mmap_mode='r')
wat=np.zeros((rgb.shape[0]//5,rgb.shape[1]//5),np.float32)
for k in range(wat.shape[0]): wat[k]=(np.asarray(rgb[k*5:k*5+5,:wat.shape[1]*5,1])==3).reshape(5,-1,5).mean((0,2))
ys,xs=np.where(wat>.6);px=(xs+.5)*5+g['x0']*256;py=(ys+.5)*5+g['y0']*256
lon=px/N*360-180;lat=np.degrees(np.arctan(np.sinh(math.pi*(1-2*py/N))))
# blue pixels -> nearest water and water -> nearest blue, symmetric
Db=np.minimum(distance_transform_edt(~blue),30)
rng=np.random.default_rng(0);sel=rng.choice(len(lon),6000,replace=False)
for name,crs in (('utm46','EPSG:32646'),('geo','EPSG:4326')):
    X,Y=transform('EPSG:4326',crs,lon[sel],lat[sel]);X=np.array(X);Y=np.array(Y)
    s0=333 if name=='utm46' else None
    def cost(p):
        u=(p[0]*X+p[1]*Y+p[2]);v=(p[3]*X+p[4]*Y+p[5]);i=np.round(v).astype(int);j=np.round(u).astype(int);ok=(i>=0)&(i<H)&(j>=0)&(j<W);return (Db[np.clip(i,0,H-1),np.clip(j,0,W-1)]*ok+30*~ok).mean()
    by,bx=np.where(blue);best=(99,)
    sx,sy=(1/333,1/333) if s0 else (1/(333/(111320*math.cos(math.radians(26.3)))),111320/333)
    ox=np.percentile(bx,50)-np.percentile(X*sx,50);oy=np.percentile(by,50)+np.percentile(Y*sy,50)
    for dx in range(-160,161,8):
        for dy in range(-160,161,8):
            p=[sx,0,ox+dx,0,-sy,oy+dy];c=cost(p)
            if c<best[0]: best=(c,p)
    mX,mY=X.mean(),Y.mean()
    def q2p(q): return [sx*(1+q[0]/1000),sx*q[1]/1000*(1 if s0 else 1),best0[2]+q[2]-sx*q[0]/1000*mX-sx*q[1]/1000*mY, -sy*q[3]/1000,-sy*(1+q[4]/1000),best0[5]+q[5]+sy*q[3]/1000*mX+sy*q[4]/1000*mY]
    best0=best[1];q=np.zeros(6)
    for step in (12,5,2):
        r=minimize(lambda q:cost(q2p(q)),q,method='Nelder-Mead',options=dict(initial_simplex=np.vstack([q]+[q+np.eye(6)[k]*step for k in range(6)]),maxiter=1500,xatol=.01,fatol=1e-4));q=r.x
    p=q2p(q);u=p[0]*X+p[1]*Y+p[2];v=p[3]*X+p[4]*Y+p[5];d=Db[np.clip(v.round().astype(int),0,H-1),np.clip(u.round().astype(int),0,W-1)]
    print(name,'coarse',best[0],'fit mean',round(r.fun,3),'median',np.median(d),'within 2px',(d<=2).mean().round(3),q.round(2));json.dump(dict(crs=crs,p=[float(v) for v in p]),open(f'haz_{name}.json','w'))
