import fs from 'node:fs';import * as S from '../../js/solar-engine.js';
const dir='dl/pv/wx/';fs.mkdirSync(dir,{recursive:true});
async function J(u,k){const f=dir+k+'.json';if(fs.existsSync(f))return JSON.parse(fs.readFileSync(f));for(let i=0;i<6;i++){try{const r=await fetch(u);if(!r.ok)throw Error(r.status+' '+(await r.text()).slice(0,150));const j=await r.json();fs.writeFileSync(f,JSON.stringify(j));return j}catch(e){console.error(k,e.message);await new Promise(r=>setTimeout(r,8000*(i+1)))}}throw Error(k)}
const fill=(a)=>{for(let i=0;i<a.length;i++)if(a[i]==null||a[i]<-900)a[i]=i>=24?a[i-24]:0;return a};
/** weather for a calendar year [UTC], source nasa|sat|era5. Open-Meteo radiation is the mean of the hour before the label, so it is shifted back by one hour. */
export async function wx(src,lat,lon,y){const k=`${src}_${lat}_${lon}_${y}`,t0=Date.UTC(y,0,1),N=(Date.UTC(y+1,0,1)-t0)/36e5;
 const n=(await J(`https://power.larc.nasa.gov/api/temporal/hourly/point?parameters=ALLSKY_SFC_SW_DWN,ALLSKY_SFC_SW_DIFF,T2M,WS10M,PRECTOTCORR&community=RE&longitude=${lon}&latitude=${lat}&start=${y}0101&end=${y}1231&format=JSON&time-standard=UTC`,`nasa_${lat}_${lon}_${y}`)).properties.parameter,col=(p)=>fill(Object.keys(n[p]).sort().map(q=>n[p][q]));
 const o={t0,ghi:col('ALLSKY_SFC_SW_DWN'),dhi:col('ALLSKY_SFC_SW_DIFF'),temp:col('T2M'),wind:col('WS10M'),rain:col('PRECTOTCORR')};
 if(src!=='nasa'){const b=src==='sat'?'https://satellite-api.open-meteo.com/v1/archive':'https://archive-api.open-meteo.com/v1/archive';const h=(await J(`${b}?latitude=${lat}&longitude=${lon}&start_date=${y}-01-01&end_date=${y+1}-01-01&hourly=shortwave_radiation,diffuse_radiation`,k)).hourly;const miss=h.shortwave_radiation.filter(v=>v==null).length;if(miss>200)console.error('missing',k,miss);o.ghi=fill(h.shortwave_radiation.slice(1,N+1));o.dhi=fill(h.diffuse_radiation.slice(1,N+1))}
 return o}
export {S};
