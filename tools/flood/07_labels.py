import json,numpy as np
from PIL import Image
from rasterio.warp import transform,transform_geom
from rasterio.features import rasterize
from rasterio.transform import from_origin
D='../data/assam/';idx=np.load('idx.npy');lat=np.load('lat.npy');lon=np.load('lon.npy');ha=np.load('ha.npy')
q=json.load(open('haz_utm46.json'));p=q['p'];A=np.array(Image.open('dl/atlas/hazard.png')).astype(np.int16)
# severity = 255-green (very low 240 ... very high 122); 0 = white, 255 = river, 254 = text/line
sev=(255-A[:,:,1]).astype(np.uint8);riv=(A[:,:,2]-A[:,:,0]>60);txt=(A.max(2)<200)&((A.max(2)-A.min(2))<30);grey=((A.max(2)-A.min(2))<12);sev[grey]=0;sev[(A[:,:,0]<A[:,:,2]-8)&~riv]=0;sev[riv]=255;sev[txt]=254
s=np.zeros(len(idx),np.uint8)
for a in range(0,len(idx),2_000_000):
    X,Y=transform('EPSG:4326',q['crs'],lon[a:a+2_000_000],lat[a:a+2_000_000]);X=np.array(X);Y=np.array(Y)
    s[a:a+2_000_000]=sev[np.clip((p[3]*X+p[4]*Y+p[5]).round().astype(int),0,A.shape[0]-1),np.clip((p[0]*X+p[1]*Y+p[2]).round().astype(int),0,A.shape[1]-1)]
w=np.bincount(s,weights=ha,minlength=256)/1e5;w[254:]=0;cum=np.cumsum(w[:0:-1])[::-1]  # area with severity >= k (k=1..)
T=[27.05,16.09,10.77,6.12,3.26];th=[int(np.argmin(abs(cum-t)))+1 for t in T];print('thresholds',th,[round(float(cum[t-1]),2) for t in th])
hz=np.zeros(len(idx),np.uint8)
for k,t in enumerate(th): hz[(s>=t)&(s<254)]=k+1
hz[s==255]=9;hz[s==254]=8;np.save('c_hz.npy',hz);print([(k,round(float(ha[hz==k].sum()/1e5),2)) for k in (0,1,2,3,4,5,8,9)])
# districts
g=json.load(open(D+'grid.json'));W=(g['x1']-g['x0']+1)*256;H=(g['y1']-g['y0']+1)*256;R0=20037508.342789244;res=2*R0/(2**11*256);TT=from_origin(-R0+g['x0']*256*res,R0-g['y0']*256*res,res,res)
ds=json.load(open(D+'districts.json'))['districts'];sh=[(transform_geom('EPSG:4326','EPSG:3857',{'type':'MultiPolygon','coordinates':[[[list(c) for c in r]] for r in d['ring']]}),i+1) for i,d in enumerate(ds)]
di=rasterize(sh,(H,W),transform=TT,dtype=np.uint8).reshape(-1)[idx];np.save('c_dist.npy',di);print('unassigned',(di==0).mean())
M={'Bajali':'Barpeta','Tamulpur':'Baksa','Kamrup-Rural':'Kamrup','Kamrup-Metro':'Kamrup Metropolitan','Karbi Anglong':'Karbi Anglong East','West Karbi Anglong':'Karbi Anglong West','Southsalmara':'South Salmara-Mankachar'}
at=json.load(open('atlas_area.json'));E=np.zeros((len(ds),26));nm=[d['name'] for d in ds]
for k,v in at['districts'].items(): E[nm.index(M.get(k,k))]+=v
np.save('atlas_E.npy',E);json.dump(nm,open('names.json','w'))
R=np.load('c_radar.npy');cls=np.load('c_cls.npy');land=cls!=3
from numpy import corrcoef
print('share of cells ISRO says ever flooded that radar saw (any detection 2017-23):',((R[2:9]>0).any(0)&(hz>0)&(hz<6)&land).sum()/((hz>0)&(hz<6)&land).sum())
for n in (1,2,4,6):
    X=np.array([[0]*7]*len(ds),float)
    for j,y in enumerate(range(2,9)): X[:,j]=np.bincount(di,weights=ha*((R[y]>=n)&land),minlength=len(ds)+1)[1:]
    O=E[:,19:];ok=O.mean(1)>1000
    print('rule',n,'state lakh ha',(X.sum(0)/1e5).round(2),'ISRO',(O.sum(0)/1e5).round(2),'r state',corrcoef(X.sum(0),O.sum(0))[0,1].round(2),'r district-mean',corrcoef(X[ok].mean(1),O[ok].mean(1))[0,1].round(2),'r within-district anomalies',corrcoef((np.log(X[ok]+300)-np.log(X[ok]+300).mean(1,keepdims=True)).ravel(),(np.log(O[ok]+300)-np.log(O[ok]+300).mean(1,keepdims=True)).ravel())[0,1].round(2))
