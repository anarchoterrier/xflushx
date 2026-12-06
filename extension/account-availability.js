// Unavailability is separate from cached location and confirmed mute state.
async function markAccountUnavailable(userId,handle,error){
 const detail=error.availability||{},record={userId,handle,kind:detail.kind||'unverified',label:detail.label||'Profile unavailable / handle changed',reason:detail.reason||error.message,checkedAt:Date.now()};
 const data=await chrome.storage.local.get(null),remove=Object.keys(data).filter(k=>k==='pendingFollower:'+userId||k==='followerFailure:'+userId||k.startsWith('pendingAccount:')&&k.endsWith(':'+userId));
 await chrome.storage.local.set({['accountAvailability:'+userId]:record});if(remove.length)await chrome.storage.local.remove(remove);
}
async function clearAccountUnavailable(userId){await chrome.storage.local.remove('accountAvailability:'+userId);}
// Old failures with both an unusable cached-handle profile and a mute-target
// 404 can be displayed as unavailable/unverified, never as proven deletion.
async function recoverUnavailableAccountRecords(){
 const data=await chrome.storage.local.get(null),failures=Object.entries(data).filter(([k,v])=>/^mute:\d+:\d+$/.test(k)&&v.status==='failed').sort((a,b)=>(b[1].time||0)-(a[1].time||0));let latestRecovered=false;
 for(const [key,log]of failures){const id=key.split(':')[2],profile=data['followerFailure:'+id];if(!/HTTP 404.*mutes\/users\/create\.json/.test(log.error||'')||!/verify.*profile|profile.*(?:verify|account ID)/i.test(profile?.error||''))continue;
  await markAccountUnavailable(id,log.handle||profile.handle,Error(profile.error));await chrome.storage.local.set({[key]:{...log,status:'unavailable',lastAttemptError:log.error,error:'Profile unavailable / handle changed; mute not confirmed.'}});
  if(key===failures[0]?.[0]&&data.pauseReason===log.error)latestRecovered=true;
 }
 if(latestRecovered&&!data.rateLimitUntil)await chrome.storage.local.set({pauseReason:''});
}
Promise.resolve().then(recoverUnavailableAccountRecords).catch(()=>{});
