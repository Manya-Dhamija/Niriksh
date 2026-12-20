# Compact arrays for cells inside Assam only. Saves memory.
import json,math,numpy as np
from PIL import Image
from rasterio.warp import transform
D='../data/assam/';g=json.load(open(D+'grid.json'));N=2**11*256
rgb=np.load('cache/rgb.npy',mmap_mode='r');H,W,_=rgb.shape
ins=np.zeros((H,W),bool)
for a in range(0,H,512): ins[a:a+512]=np.asarray(rgb[a:a+512,:,0])!=255
idx=np.flatnonzero(ins).astype(np.int32);np.save('idx.npy',idx);print('cells',len(idx))
def take(p,out,dt):
    a=np.load(p,mmap_mode='r');f=a.reshape(-1) if a.ndim==2 else None;np.save(out,np.asarray(f[idx]).astype(dt))
r,c=idx//W,idx%W
lat=np.degrees(np.arctan(np.sinh(math.pi*(1-2*(r+.5+g['y0']*256)/N)))).astype(np.float32);lon=((c+.5+g['x0']*256)/N*360-180).astype(np.float32)
np.save('lat.npy',lat);np.save('lon.npy',lon);m=40075016.7*np.cos(np.radians(lat))/N;np.save('ha.npy',(m*m/1e4).astype(np.float32))
take('cache/hand.npy','c_hand.npy',np.float32);take('cache/wc.npy','c_wc.npy',np.uint8);take('cache/occ.npy','c_occ.npy',np.uint8)
np.save('c_cls.npy',np.concatenate([np.asarray(rgb[a:a+512,:,1])[ins[a:a+512]] for a in range(0,H,512)]))
# ISRO hazard classes
q=json.load(open('haz_utm46.json'));p=q['p'];A=np.array(Image.open('dl/atlas/hazard.png')).astype(np.int16);hz=np.zeros(len(idx),np.uint8)
pal=np.array([(255,255,255),(255,235,175),(255,211,127),(255,190,190),(255,170,0),(245,122,182),(0,112,255),(0,0,0),(120,120,120)]);
cl=np.argmin(((A[:,:,None,:]-pal[None,None])**2).sum(-1),-1).astype(np.uint8)
for a in range(0,len(idx),2_000_000):
    X,Y=transform('EPSG:4326',q['crs'],lon[a:a+2_000_000],lat[a:a+2_000_000]);X=np.array(X);Y=np.array(Y)
    u=np.clip((p[0]*X+p[1]*Y+p[2]).round().astype(int),0,A.shape[1]-1);v=np.clip((p[3]*X+p[4]*Y+p[5]).round().astype(int),0,A.shape[0]-1);hz[a:a+2_000_000]=cl[v,u]
np.save('c_hz.npy',hz);ha=np.load('ha.npy')
print('area by class, lakh ha (atlas: 10.96 5.32 4.65 2.86 3.26; river)',[round(float(ha[hz==k].sum())/1e5,2) for k in range(9)],'total',round(float(ha.sum())/1e5,1))
