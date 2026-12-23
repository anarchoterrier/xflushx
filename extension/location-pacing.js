// Location endpoint quotas are independent of follower-profile quotas.
globalThis.quotaRequestPacing=function(headers,now=Date.now()){
 let delayMs=10000,source='Configured 10s fallback (no usable quota headers)',quota=null,valid=false;
 for(const [a,b,c]of [['x-rate-limit-limit','x-rate-limit-remaining','x-rate-limit-reset'],['x-app-limit-24hour-limit','x-app-limit-24hour-remaining','x-app-limit-24hour-reset']]){
  const raw=[a,b,c].map(k=>headers?.get?.(k));if(raw.some(v=>v==null||!/^\d+$/.test(String(v))))continue;
  const [limit,remaining,seconds]=raw.map(Number),reset=seconds*1000;
  if(!Number.isSafeInteger(limit)||limit<=0||!Number.isSafeInteger(remaining)||remaining<0||remaining>limit||!Number.isSafeInteger(reset)||reset<=now)continue;
  const reserve=1,usable=remaining-reserve;
  const delay=usable>0?Math.max(5000,Math.ceil((reset-now)*1.02/usable)):reset-now+5000;
  if(!valid||delay>delayMs){delayMs=delay;quota={limit,remaining,reset};}valid=true;
 }
 if(valid)source='X location quota headers';
 return {delayMs,nextAt:now+delayMs,source,quota,checkedAt:now,reserveRequests:valid?1:0,safetyMargin:valid?0.02:0};
};

globalThis.adaptiveLocationPacing=function(input=[],intervalMs=5000,now=Date.now()){
 intervalMs=Number.isSafeInteger(intervalMs)&&intervalMs>=5000?intervalMs:5000;
 const quotas=input.filter(q=>q&&Number.isSafeInteger(q.limit)&&q.limit>0&&Number.isSafeInteger(q.remaining)&&q.remaining>=0&&q.remaining<=q.limit&&Number.isSafeInteger(q.reset)&&q.reset>now);
 const exhausted=quotas.filter(q=>q.remaining===0).sort((a,b)=>b.reset-a.reset)[0],delayMs=exhausted?Math.max(intervalMs,exhausted.reset-now+5000):intervalMs;
 return {delayMs,requestedIntervalMs:intervalMs,nextAt:now+delayMs,source:exhausted?'X location quota exhausted; waiting for reset':'Adaptive location target ('+(intervalMs/1000)+'s)',mode:'adaptive',quota:exhausted||quotas[0]||null,quotas,quotaExhausted:!!exhausted,checkedAt:now,reserveRequests:0,safetyMargin:0};
};
globalThis.locationLookupPacing=function(headers,now=Date.now(),intervalMs=5000){
 const quotas=[];for(const [limit,remaining,reset]of [['x-rate-limit-limit','x-rate-limit-remaining','x-rate-limit-reset'],['x-app-limit-24hour-limit','x-app-limit-24hour-remaining','x-app-limit-24hour-reset']]){const raw=[limit,remaining,reset].map(name=>headers?.get?.(name));if(raw.every(value=>value!=null&&/^\d+$/.test(String(value))))quotas.push({limit:Number(raw[0]),remaining:Number(raw[1]),reset:Number(raw[2])*1000,scope:limit.includes('24hour')?'app24h':'endpoint'});}
 return adaptiveLocationPacing(quotas,intervalMs,now);
};

function observeLocationQuotaWindows(pacing,previous={}){
 const history={...previous};pacing.quotas=pacing.quotas.map(quota=>{const scope=quota.scope||'endpoint',old=history[scope],same=old?.limit===quota.limit,lead=Math.max(0,quota.reset-pacing.checkedAt),largestLeadMs=Math.max(same?old.largestLeadMs||0:0,lead),delta=same?quota.reset-old.reset:0;let observedWindowMs=same?old.observedWindowMs||0:0;
  if(scope==='endpoint'&&delta>=Math.max(60000,largestLeadMs))observedWindowMs=observedWindowMs?Math.min(observedWindowMs,delta):delta;
  const windowMs=scope==='app24h'?86400000:Math.max(observedWindowMs||900000,Math.ceil(largestLeadMs/60000)*60000),windowSource=scope==='app24h'?'24-hour header':observedWindowMs?'observed reset intervals':'15-minute assumption';
  history[scope]={limit:quota.limit,reset:Math.max(quota.reset,same?old.reset:0),largestLeadMs,observedWindowMs,windowMs,windowSource};return {...quota,scope,windowMs,windowSource};
 });pacing.quota=pacing.quotas.find(quota=>quota.scope===(pacing.quota?.scope||'endpoint')&&quota.limit===pacing.quota?.limit)||pacing.quota;return history;
}

async function reserveLocationRequest(values={}){
 const now=Date.now(),until=now+5000;
 await chrome.storage.local.set({...values,nextRequestAt:until,locationNextRequestAt:now+30000,locationRequestSlot:until,locationRequestStartedAt:now,lastRequestKind:'core'});
}
async function applyLocationLookupPacing(response){
 const data=await chrome.storage.local.get({locationQuotaWindows:{},locationIntervalMs:5000,locationRequestSlot:0,locationRequestStartedAt:0,nextRequestAt:0,rateLimitUntil:0}),pacing=locationLookupPacing(response.headers,Date.now(),data.locationIntervalMs);
 const quotaWindows=observeLocationQuotaWindows(pacing,data.locationQuotaWindows);
 // Only shorten our own provisional slot; never shorten another operation's
 // reservation or an active global rate-limit cooldown.
 const ownsSlot=data.locationRequestSlot===data.nextRequestAt&&Number.isFinite(data.locationRequestSlot);
 if(!pacing.quotaExhausted&&data.locationRequestStartedAt)pacing.nextAt=Math.max(Date.now(),data.locationRequestStartedAt+pacing.requestedIntervalMs);
 const shared=Math.max(ownsSlot?data.locationRequestSlot:Date.now()+5000,data.rateLimitUntil||0,ownsSlot?0:data.nextRequestAt||0);
 await chrome.storage.local.set({locationQuotaWindows:quotaWindows,locationPacing:pacing,locationNextRequestAt:pacing.nextAt,nextRequestAt:shared,locationRequestSlot:0});
 scheduleLocationWake(Math.min(pacing.nextAt,shared));
}
let locationWakeTimer=null,locationWakeAt=0;
function scheduleLocationWake(next){
 if(locationWakeTimer!==null&&locationWakeAt>Date.now()&&locationWakeAt<=next)return;
 if(locationWakeTimer!==null&&typeof clearTimeout==='function')clearTimeout(locationWakeTimer);locationWakeTimer=null;
 const wait=Math.max(0,next-Date.now());
 chrome.alarms?.create?.('xflushx-location-wake',{when:Math.max(next,Date.now()+30000)});
 // Real queued work can run sooner while the MV3 worker is alive. Chrome's
 // alarm provides recovery when it has slept; no keepalive polling is used.
 if(wait<30000&&typeof setTimeout==='function'){locationWakeAt=next;locationWakeTimer=setTimeout(()=>{locationWakeTimer=null;locationWakeAt=0;runLocationWake(next);},Math.max(1000,wait));}
}
function runLocationWake(expectedAt=Date.now()){queueLookupWork({expectedAt});}
chrome.alarms?.onAlarm.addListener(alarm=>{if(alarm.name==='xflushx-location-wake')runLocationWake();});

// Separate endpoint deadlines from the shared minimum gap. Existing long slots
// are shortened only when their provenance matches a saved quota deadline.
async function migrateRequestScheduling(){
 const data=await chrome.storage.local.get(null);if(data.requestSchedulingVersion===2)return;
 const updates={requestSchedulingVersion:2};let shared=data.nextRequestAt||0;
 for(const [field,nextKey]of [['locationPacing','locationNextRequestAt'],['followerPacing','followerNextRequestAt']]){const pace=data[field];if(!pace?.nextAt)continue;updates[nextKey]=Math.max(data[nextKey]||0,pace.nextAt);if(shared===pace.nextAt&&!data.rateLimitUntil&&!data.pauseReason)shared=Math.max(Date.now(),(pace.checkedAt||Date.now())+5000);}
 updates.nextRequestAt=Math.max(shared,data.rateLimitUntil||0);await chrome.storage.local.set(updates);
}
Promise.resolve().then(()=>{tail=tail.catch(()=>{}).then(migrateRequestScheduling).catch(()=>{});}).catch(()=>{});

async function migrateAdaptiveLocationPacing(){
 const data=await chrome.storage.local.get({adaptiveLocationPacingVersion:0,locationIntervalMs:5000,locationPacing:null,locationRequestStartedAt:0,nextRequestAt:0,rateLimitUntil:0,serverBusyUntil:0});if(data.adaptiveLocationPacingVersion===1)return;
 const old=data.locationPacing,pacing=adaptiveLocationPacing(old?.quotas||(old?.quota?[old.quota]:[]),data.locationIntervalMs);if(!pacing.quotaExhausted)pacing.nextAt=Math.max(Date.now(),data.locationRequestStartedAt?data.locationRequestStartedAt+pacing.requestedIntervalMs:Date.now());
 await chrome.storage.local.set({adaptiveLocationPacingVersion:1,locationIntervalMs:pacing.requestedIntervalMs,locationPacing:pacing,locationNextRequestAt:pacing.nextAt});if(old||data.locationRequestStartedAt)scheduleLocationWake(Math.max(pacing.nextAt,data.nextRequestAt,data.rateLimitUntil,data.serverBusyUntil));
}
async function recordLocationRateLimit(response){
 const data=await chrome.storage.local.get({locationQuotaWindows:{},locationIntervalMs:5000,locationRateLimitCount:0}),intervalMs=Math.max(5000,Number.isSafeInteger(data.locationIntervalMs)?data.locationIntervalMs:5000)+1000,pacing=locationLookupPacing(response?.headers,Date.now(),intervalMs);
 const quotaWindows=observeLocationQuotaWindows(pacing,data.locationQuotaWindows);
 await chrome.storage.local.set({locationQuotaWindows:quotaWindows,locationIntervalMs:intervalMs,locationRateLimitCount:data.locationRateLimitCount+1,locationLastRateLimitAt:Date.now(),locationPacing:pacing,locationNextRequestAt:pacing.nextAt});return intervalMs;
}
Promise.resolve().then(()=>{tail=tail.catch(()=>{}).then(migrateAdaptiveLocationPacing).catch(()=>{});}).catch(()=>{});
