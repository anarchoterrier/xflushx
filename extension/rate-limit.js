// Persist cooldowns so reloading the extension cannot bypass X's limit.
async function scheduleRateLimit(response){
 const data=await chrome.storage.local.get({rateLimitUntil:0,rateLimitSource:'',rateLimitStrikes:0,rateLimitLastAt:0,pauseReason:''}),now=Date.now();
 const strikes=Math.min((data.rateLimitStrikes||0)+1,8);
 let until=now+Math.min(15*60000*2**(strikes-1),24*60*60000);
 const retry=response.headers?.get('retry-after'),reset=response.headers?.get('x-rate-limit-reset');
 const retryTime=retry?(/^\d+(?:\.\d+)?$/.test(retry)?now+Number(retry)*1000:Date.parse(retry)):NaN;
 const resetTime=reset?Number(reset)*1000:NaN;
 const advertised=[retryTime,resetTime].filter(t=>Number.isFinite(t)&&t>now);
 if(advertised.length)until=Math.max(...advertised)+5000;
 const source=(data.rateLimitUntil||0)>until?(data.rateLimitSource||'Existing cooldown'):advertised.length?'X response headers + 5s buffer':'Fallback backoff (no usable X deadline)';
 until=Math.max(until,data.rateLimitUntil||0);
 await chrome.storage.local.set({rateLimitUntil:until,rateLimitSource:source,rateLimitStrikes:strikes,rateLimitLastAt:now,pauseReason:'X returned HTTP 429',nextRequestAt:until});
 await chrome.alarms?.create('xflushx-rate-limit',{when:until});return until;
}
async function recoverRateLimit(){
 await recoverServerBusy();
 const data=await chrome.storage.local.get({rateLimitUntil:0,rateLimitSource:'',rateLimitStrikes:0,rateLimitLastAt:0,pauseReason:''}),now=Date.now();
 // Upgrade the old indefinite 429 pause without discarding successful caches.
 if(data.pauseReason==='X returned HTTP 429'&&!data.rateLimitUntil){
  const until=now+15*60000;await chrome.storage.local.set({rateLimitUntil:until,rateLimitStrikes:1,nextRequestAt:until});await chrome.alarms?.create('xflushx-rate-limit',{when:until});return;
 }
 if(!data.rateLimitUntil)return;
 if(now<data.rateLimitUntil){await chrome.alarms?.create('xflushx-rate-limit',{when:data.rateLimitUntil});return;}
 const expired=await chrome.storage.local.get(null),keys=Object.entries(expired).filter(([k,v])=>k.startsWith('accountId:')&&(v.status==='rate-limited'||v.status==='failed'&&v.error==='X returned HTTP 429')).map(([k])=>k);
 const retryJobs={};for(const key of keys){const record=expired[key],id=key.slice(10);if(!/^[A-Za-z0-9_]{1,15}$/.test(record.handle||''))continue;for(const source of Object.keys(expired)){const match=source.match(/^(?:encounter|ruleEvaluation):(\d+):(\d+)$/);if(!match||match[2]!==id||match[1]===id||expired['allow:'+match[1]+':'+id])continue;const pending='pendingAccount:'+match[1]+':'+id;if(!expired[pending])retryJobs[pending]={viewer:match[1],userId:id,handle:record.handle,origin:'https://x.com',enqueuedAt:record.checkedAt||now,queueReason:'failed-lookup-retry'};}}
 if(Object.keys(retryJobs).length)await chrome.storage.local.set(retryJobs);
 if(keys.length)await chrome.storage.local.remove(keys);
 await chrome.storage.local.set({rateLimitUntil:0,...(data.pauseReason==='X returned HTTP 429'?{pauseReason:''}:{}),cacheResetAt:now});
}
async function checkRateLimit(){
 await recoverRateLimit();const data=await chrome.storage.local.get({rateLimitUntil:0,rateLimitLastAt:0,rateLimitStrikes:0,serverBusyUntil:0});
 if(data.serverBusyUntil>Date.now()){const error=Error('X temporarily over capacity; automatic retry is scheduled.');error.serverBusy=true;throw error;}
 if(data.rateLimitUntil>Date.now()){const error=Error('X returned HTTP 429');error.pause=true;error.rateLimited=true;throw error;}
 if(data.rateLimitLastAt&&Date.now()-data.rateLimitLastAt>24*60*60000&&data.rateLimitStrikes)await chrome.storage.local.set({rateLimitStrikes:0});
}
chrome.alarms?.onAlarm.addListener(alarm=>{if(alarm.name==='xflushx-rate-limit')tail=tail.catch(()=>{}).then(recoverRateLimit).catch(()=>{});});
chrome.runtime.onStartup?.addListener(()=>{tail=tail.catch(()=>{}).then(recoverRateLimit).catch(()=>{});});
Promise.resolve().then(()=>{tail=tail.catch(()=>{}).then(recoverRateLimit).catch(()=>{});});

// Server overload is temporary service unavailability, not proof of a quota breach.
async function scheduleServerBusy(response){
 const now=Date.now(),data=await chrome.storage.local.get({serverBusyUntil:0,serverBusyStrikes:0,serverBusyLastAt:0,nextRequestAt:0,rateLimitUntil:0,pauseReason:''}),strikes=now-data.serverBusyLastAt>3600000?1:Math.min((data.serverBusyStrikes||0)+1,5);
 const retry=response?.headers?.get?.('retry-after'),advertised=retry?(/^\d+(?:\.\d+)?$/.test(retry)?now+Number(retry)*1000:Date.parse(retry)):NaN;
 const until=Math.max(data.serverBusyUntil||0,Number.isFinite(advertised)&&advertised>now?advertised+5000:now+Math.min(120000*2**(strikes-1),900000));
 const preserve=data.pauseReason&&!/OverCapacity|temporarily over capacity|X returned HTTP 429/i.test(data.pauseReason);
 await chrome.storage.local.set({serverBusyUntil:until,serverBusyStrikes:strikes,serverBusyLastAt:now,nextRequestAt:Math.max(data.nextRequestAt,data.rateLimitUntil,until),...(preserve?{}:{pauseReason:'X temporarily over capacity; automatic retry scheduled.'})});await chrome.alarms?.create('xflushx-server-busy',{when:until});return until;
}
async function recoverServerBusy(){
 const state=await chrome.storage.local.get({serverBusyUntil:0,pauseReason:''}),now=Date.now();
 if(!state.serverBusyUntil){if(/OverCapacity/i.test(state.pauseReason))await scheduleServerBusy();return;}
 if(state.serverBusyUntil>now)return;
 const data=await chrome.storage.local.get(null),remove=[],updates={serverBusyUntil:0};
 for(const [key,record]of Object.entries(data))if(key.startsWith('accountId:')&&(record.status==='server-busy'||record.status==='failed'&&/OverCapacity/i.test(record.error||''))){remove.push(key);const id=key.slice(10);for(const source of Object.keys(data)){const match=source.match(/^(?:encounter|ruleEvaluation):(\d+):(\d+)$/);if(!match||match[2]!==id||match[1]===id||data['allow:'+match[1]+':'+id]||!/^[A-Za-z0-9_]{1,15}$/.test(record.handle||''))continue;const pending='pendingAccount:'+match[1]+':'+id;if(!data[pending])updates[pending]={viewer:match[1],userId:id,handle:record.handle,origin:'https://x.com',enqueuedAt:now,queueReason:'failed-lookup-retry'};}}
 for(const [key,log]of Object.entries(data)){const match=key.match(/^mute:(\d+):(\d+)$/);if(match&&log.status==='failed'&&/OverCapacity/i.test(log.error||'')){updates[key]={...log,status:'server-busy'};const pending='pendingAccount:'+match[1]+':'+match[2];if(!data[pending]&&!data['allow:'+match[1]+':'+match[2]])updates[pending]={viewer:match[1],userId:match[2],handle:log.handle,origin:'https://x.com',enqueuedAt:now,queueReason:'failed-lookup-retry'};}}
 if(/temporarily over capacity/i.test(state.pauseReason))updates.pauseReason='';await chrome.storage.local.set(updates);if(remove.length)await chrome.storage.local.remove(remove);
 if(typeof ensureAccountQueueAlarm==='function')await ensureAccountQueueAlarm();
}
chrome.alarms?.onAlarm.addListener(alarm=>{if(alarm.name==='xflushx-server-busy')runLocationWake();});
