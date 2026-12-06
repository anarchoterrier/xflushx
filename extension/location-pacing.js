// Location endpoint quotas are independent of follower-profile quotas.
globalThis.locationLookupPacing=function(headers,now=Date.now()){
 let delayMs=30000,source='30s fallback (no usable quota headers)',quota=null,valid=false;
 for(const [a,b,c]of [['x-rate-limit-limit','x-rate-limit-remaining','x-rate-limit-reset'],['x-app-limit-24hour-limit','x-app-limit-24hour-remaining','x-app-limit-24hour-reset']]){
  const raw=[a,b,c].map(k=>headers?.get?.(k));if(raw.some(v=>v==null||!/^\d+$/.test(String(v))))continue;
  const [limit,remaining,seconds]=raw.map(Number),reset=seconds*1000;
  if(!Number.isSafeInteger(limit)||limit<=0||!Number.isSafeInteger(remaining)||remaining<0||remaining>limit||!Number.isSafeInteger(reset)||reset<=now)continue;
  const reserve=Math.max(2,Math.ceil(limit*.2)),usable=remaining-reserve;
  const delay=usable>0?Math.max(5000,Math.ceil((reset-now)*1.1/usable)):reset-now+5000;
  if(!valid||delay>delayMs){delayMs=delay;quota={limit,remaining,reset};}valid=true;
 }
 if(valid)source='X location quota headers';
 return {delayMs,nextAt:now+delayMs,source,quota,checkedAt:now};
};

async function reserveLocationRequest(values={}){
 const until=Date.now()+30000;
 await chrome.storage.local.set({...values,nextRequestAt:until,locationRequestSlot:until,lastRequestKind:'core'});
}
async function applyLocationLookupPacing(response){
 const pacing=locationLookupPacing(response.headers),data=await chrome.storage.local.get(null);
 // Only shorten our own provisional slot; never shorten another operation's
 // reservation or an active global rate-limit cooldown.
 const ownsSlot=data.locationRequestSlot===data.nextRequestAt&&Number.isFinite(data.locationRequestSlot);
 const next=Math.max(pacing.nextAt,data.rateLimitUntil||0,ownsSlot?0:data.nextRequestAt||0);
 await chrome.storage.local.set({locationPacing:pacing,nextRequestAt:next,locationRequestSlot:0});
 scheduleLocationWake(next);
}
let locationWakeTimer=null;
function scheduleLocationWake(next){
 if(locationWakeTimer!==null&&typeof clearTimeout==='function')clearTimeout(locationWakeTimer);locationWakeTimer=null;
 const wait=Math.max(0,next-Date.now());
 chrome.alarms?.create?.('xflushx-location-wake',{when:Math.max(next,Date.now()+30000)});
 // Real queued work can run sooner while the MV3 worker is alive. Chrome's
 // alarm provides recovery when it has slept; no keepalive polling is used.
 if(wait<25000&&typeof setTimeout==='function')locationWakeTimer=setTimeout(()=>{locationWakeTimer=null;runLocationWake();},Math.max(1000,wait));
}
function runLocationWake(){tail=tail.catch(()=>{}).then(runLookupWork).catch(()=>{});}
chrome.alarms?.onAlarm.addListener(alarm=>{if(alarm.name==='xflushx-location-wake')runLocationWake();});
