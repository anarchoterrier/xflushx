// Ongoing enrichment for encountered/processed accounts, not a bulk cache sweep.
async function queueMissingFollower(job){
 if(!job||typeof job.userId!=='string'||!/^\d{1,25}$/.test(job.userId)||typeof job.viewer!=='string'||!/^\d{1,25}$/.test(job.viewer)||!/^[A-Za-z0-9_]{1,15}$/.test(job.handle||'')||!['https://x.com','https://twitter.com'].includes(job.origin))return;
 const key='pendingFollower:'+job.userId,data=await chrome.storage.local.get({enabled:false,[key]:null,['followerFailure:'+job.userId]:null,['profileStats:'+job.userId]:null,['accountAvailability:'+job.userId]:null}),previous=data[key],failure=data['followerFailure:'+job.userId];
 if(!data.enabled||data['accountAvailability:'+job.userId]||accountFollowerStats(data,job.userId).followersCount!==null)return;
 if(failure?.handle?.toLowerCase()===job.handle.toLowerCase())return;
 if(!previous||previous.viewer!==job.viewer||previous.handle!==job.handle)await chrome.storage.local.set({[key]:{...previous,userId:job.userId,viewer:job.viewer,origin:job.origin,handle:job.handle,enqueuedAt:previous?.enqueuedAt||Date.now(),state:'queued'}});
 await ensureFollowerEnrichmentAlarm();
}
async function ensureFollowerEnrichmentAlarm(){
 if(chrome.alarms?.get&&await chrome.alarms.get('xflushx-follower-enrichment'))return;
 await chrome.alarms?.create?.('xflushx-follower-enrichment',{periodInMinutes:.5});
}
async function applyFollowerLookupPacing(response){
 const pacing=quotaRequestPacing(response.headers);pacing.source=pacing.quota?'X profile quota headers':'Configured 10s fallback (no usable profile quota headers)';
 const data=await chrome.storage.local.get({followerRequestSlot:0,nextRequestAt:0,rateLimitUntil:0}),owns=data.followerRequestSlot===data.nextRequestAt&&Number.isFinite(data.followerRequestSlot),next=Math.max(Date.now()+5000,data.rateLimitUntil||0,owns?0:data.nextRequestAt||0);
 await chrome.storage.local.set({followerPacing:pacing,followerNextRequestAt:pacing.nextAt,nextRequestAt:next,followerRequestSlot:0});scheduleLocationWake(next);
}
async function drainFollowerEnrichment(){
 await recoverRateLimit();
 const gate=await chrome.storage.local.get({piProcessingOwner:null,enabled:true,pauseReason:'',nextRequestAt:0,rateLimitUntil:0});if(gate.piProcessingOwner||!gate.enabled||gate.pauseReason||Math.max(gate.nextRequestAt,gate.rateLimitUntil)>Date.now())return;
 const data=await chrome.storage.local.get(null),jobs=Object.entries(data).filter(([k])=>k.startsWith('pendingFollower:')).sort(([,a],[,b])=>a.enqueuedAt-b.enqueuedAt);
 if(!jobs.length){await chrome.alarms?.clear?.('xflushx-follower-enrichment');return;}
 if(!data.enabled||data.pauseReason||data.followerEnrichmentPause||data.rateLimitUntil>Date.now()||data.nextRequestAt>Date.now()||data.followerNextRequestAt>Date.now())return;
 for(const [key,job]of jobs){
  if(accountFollowerStats(data,job.userId).followersCount!==null){await chrome.storage.local.remove(key);continue;}
  if(job.nextAt>Date.now()||job.state==='running'&&job.leaseUntil>Date.now())continue;
  if(!['https://x.com','https://twitter.com'].includes(job.origin))continue;
  const session=await readSession(job.origin);if(session.viewer!==job.viewer||!session.csrf)continue;
  // Counts may have arrived passively while the queue waited for this session.
  const latest=await chrome.storage.local.get('profileStats:'+job.userId);if(accountFollowerStats(latest,job.userId).followersCount!==null){await chrome.storage.local.remove(key);continue;}
  const attempt={...job,state:'running',leaseUntil:Date.now()+60000,attempts:(job.attempts||0)+1};await chrome.storage.local.set({[key]:attempt});
  try{await refreshAccountFollowers({viewer:job.viewer,userId:job.userId,handle:job.handle});await chrome.storage.local.remove([key,'followerFailure:'+job.userId]);}
  catch(error){
   if(error.accountUnavailable){await markAccountUnavailable(job.userId,job.handle,error);return;}
   if(error.serverBusy||error.rateLimited){await chrome.storage.local.set({[key]:{...attempt,state:'queued',leaseUntil:0}});return;}
   if(error.pause||[401,403,404].includes(error.status)){await chrome.storage.local.set({[key]:{...attempt,state:'queued',leaseUntil:0},followerEnrichmentPause:error.message});return;}
   const transient=error instanceof TypeError||['AbortError','TimeoutError'].includes(error.name)||/Failed to fetch|network|timed? ?out|HTTP 5\d\d/i.test(error.message),failures=(job.transientFailures||0)+1;
   if(transient&&failures<=3){const next=Date.now()+Math.min(60000*2**(failures-1),900000);await chrome.storage.local.set({[key]:{...attempt,state:'queued',leaseUntil:0,transientFailures:failures,nextAt:next,error:error.message}});scheduleLocationWake(next);return;}
   await chrome.storage.local.set({['followerFailure:'+job.userId]:{userId:job.userId,handle:job.handle,error:error.message,time:Date.now()}});await chrome.storage.local.remove(key);
  }
  return;
 }
}
async function restoreFollowerEnrichment(){
 if((await chrome.storage.local.get('executionMode')).executionMode?.mode==='hybrid')return;const data=await chrome.storage.local.get(null);if(Object.keys(data).some(k=>k.startsWith('pendingFollower:')))await ensureFollowerEnrichmentAlarm();}
chrome.alarms?.onAlarm.addListener(alarm=>{if(alarm.name==='xflushx-follower-enrichment')runLocationWake();});
chrome.runtime.onStartup?.addListener(restoreFollowerEnrichment);
Promise.resolve().then(restoreFollowerEnrichment).catch(()=>{});
