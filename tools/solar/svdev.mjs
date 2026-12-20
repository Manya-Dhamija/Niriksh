import {wx,S} from './sv.mjs';import fs from 'node:fs';
// hourly POA from the engine in UTC, written for comparison in python
const lat=40.3864,lon=-104.5512,out={};
for(const src of ['nasa','era5','sat'])for(const y of [2018,2019])for(const sky of ['hay','perez']){let w;try{w=await wx(src,lat,lon,y)}catch(e){console.log(src,y,'no data');continue}
 const r=S.dcPerKwp(w,lat,lon,{...S.DEFAULTS,mount:'tracker',gcr:.35,bifacial:false,albedo:.2,gamma:0,sky});out[`${src}_${sky}_${y}`]=[...r.dc].map(v=>+(v*1000).toFixed(1));out[`${src}_ghi_${y}`]=w.ghi.reduce((a,b)=>a+b)/1000;out[`${src}_dif_${y}`]=w.dhi.reduce((a,b)=>a+b)/1000}
fs.writeFileSync('dl/pv/dev.json',JSON.stringify(out));
