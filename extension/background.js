importScripts('pi-location-model.js','pi-location-worker.js','pi-processing-transfer.js');
importScripts('hybrid-worker.js');
importScripts('worker-storage.js');
importScripts('update-checker.js','reply-discovery-model.js','reply-discovery-worker.js','reply-discovery-test-migration.js');
importScripts('profile-stats.js','account-availability.js','rule-evaluation.js','post-screenshot-worker.js','geography.js','regions.js','rate-limit.js','location-pacing.js','lookup-throughput.js','api.js','mute-reconcile.js','mute-history.js','video-actions.js','baseline-model.js','baseline-worker.js','follower-enrichment.js','bulk-restore.js');
// One writer across tabs. Persist before I/O: interrupted requests are not retried.
let tail=Promise.resolve(),lookupWorkQueued=false,queuedLookupContext;
// Retire the completed maintenance job without deleting collected follower facts.
async function retireFollowerMaintenance(){
 await chrome.alarms?.clear?.('xflushx-follower-backfill');
 const keys=(typeof chrome.storage.local.getKeys==='function'?await chrome.storage.local.getKeys():Object.keys(await chrome.storage.local.get(null))).filter(key=>key.startsWith('followerBackfill:')||key==='lastFollowerViewer');
 if(keys.length)await chrome.storage.local.remove(keys);
}
Promise.resolve().then(retireFollowerMaintenance).catch(()=>{});
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
 if(message.type==='execution-bootstrap'&&['https://x.com','https://twitter.com'].some(origin=>sender.url?.startsWith(origin+'/'))&&Number.isInteger(sender.tab?.id)){
  bootstrapExecutionContent(sender).then(reply,error=>reply({error:error.message}));return true;
 }
 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('companion.html')&&['execution-status','execution-connect','execution-sync','execution-return','execution-forget'].includes(message.type)){tail=tail.catch(()=>{}).then(()=>executionCommand(message)).then(reply,error=>reply({error:error.message}));return true;}
 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('companion.html')&&['pi-processing-export','pi-processing-import','pi-processing-release'].includes(message.type)){tail=tail.catch(()=>{}).then(()=>piProcessingCommand(message)).then(reply,error=>reply({error:error.message}));return true;}
 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('companion.html')&&['pi-location-status','pi-location-export','pi-location-import','pi-location-release'].includes(message.type)){tail=tail.catch(()=>{}).then(()=>piLocationCommand(message)).then(reply,error=>reply({error:error.message}));return true;}

 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('options.html')&&['start-reply-discovery','pause-reply-discovery','resume-reply-discovery','start-discovery-speed-trial','stop-discovery-speed-trial'].includes(message.type)){tail=tail.catch(()=>{}).then(()=>chromeModeOnly(replyDiscoveryCommand,message)).then(reply,error=>reply({error:error.message}));return true;}

 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('options.html')&&['preview-bulk-restore','start-bulk-restore','stop-bulk-restore','resume-bulk-restore'].includes(message.type)){tail=tail.catch(()=>{}).then(()=>chromeModeOnly(bulkRestoreCommand,message)).then(reply,error=>reply({error:error.message}));return true;}
 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('options.html')&&message.type==='sync-mutes'){

  tail=tail.then(()=>chromeModeOnly(syncMutePage,message)).then(reply,error=>reply({error:error.message}));return true;
 }
 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('options.html')&&message.type==='start-mute-locations'){
  tail=tail.then(()=>chromeModeOnly(startMuteLocations,message)).then(reply,error=>reply({error:error.message}));return true;
 }
 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('options.html')&&['protect-unmute','remove-protection'].includes(message.type)){
  tail=tail.then(()=>chromeModeOnly(protectUnmute,message)).then(reply,error=>reply({error:error.message}));return true;
 }
 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('options.html')&&message.type==='recheck-cached-account'){
  tail=tail.then(()=>chromeModeOnly(recheckCachedAccount,message)).then(reply,error=>reply({error:error.message}));return true;
 }
 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('options.html')&&message.type==='export-location-baseline'){
  tail=tail.then(async()=>{const sessions=await Promise.all(['https://x.com','https://twitter.com'].map(readSession));return {baseline:exportLocationBaseline(await chrome.storage.local.get(null),sessions.map(s=>s.viewer).filter(Boolean))};}).then(reply,error=>reply({error:error.message}));return true;
 }
 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('options.html')&&message.type==='retry-failed-lookups'){
  tail=tail.then(()=>chromeModeOnly(retryFailedLookups,message)).then(reply,error=>reply({error:error.message}));return true;
 }
 if(sender.url?.split('#')[0]===chrome.runtime.getURL?.('options.html')&&message.type==='refresh-follower-count'){
  tail=tail.catch(()=>{}).then(()=>chromeModeOnly(refreshAccountFollowers,message)).then(reply,error=>reply({error:error.message}));return true;
 }
 let origin;try{origin=new URL(sender.url).origin;}catch{return;}
 if(!['https://x.com','https://twitter.com'].includes(origin))return;
 if(message.type==='observe-discovery-query'){observeDiscoveryRecipe(message.recipe).then(reply,error=>reply({error:error.message}));return true;}
 if(message.type==='scan-post-replies'){tail=tail.catch(()=>{}).then(()=>replyDiscoveryCommand({...message,type:'start-reply-discovery'})).then(reply,error=>reply({error:error.message}));return true;}
 if(message.type==='observe-account-types'){queueAccountTypeObservations(message.accounts).then(reply,error=>reply({error:error.message}));return true;}
 if(message.type==='observe-followers'){queueFollowerObservations(message.accounts).then(reply,error=>reply({error:error.message}));return true;}
 if(['post-screenshot-asset','post-screenshot-save'].includes(message.type)){
  postScreenshotAction(message).then(reply,error=>reply({error:error.message}));return true;
 }
 if(['photo-save','photo-bytes'].includes(message.type)){
  photoAction(message).then(reply,error=>reply({error:error.message}));return true;
 }
 if(['gif-source','gif-bytes','gif-save-video','gif-download'].includes(message.type)){
  gifAction(message).then(reply,error=>reply({error:error.message}));return true;
 }
 if(['video-source','video-save'].includes(message.type)){
  videoAction(message).then(reply,error=>reply({error:error.message}));return true;
 }
 if(message.type!=='encounter')return;
 tail=tail.then(()=>queuedEncounter(message,origin)).then(reply,error=>reply({error:String(error.message)}));
 return true;
});
async function gifAction(message){
 const settings=await chrome.storage.local.get({restoreImageMenu:false});if(!settings.restoreImageMenu)throw Error('Photo actions menu is disabled.');
 if(message.type==='gif-source'){
  if(typeof message.postId!=='string'||!/^\d{1,25}$/.test(message.postId))throw Error('Invalid post ID.');
  const response=await fetch('https://cdn.syndication.twimg.com/tweet-result?'+new URLSearchParams({id:message.postId,token:'0'}),{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('Could not resolve animation: HTTP '+response.status);
  const data=await response.json();
  const variants=(data.mediaDetails||[]).filter(m=>m.type==='animated_gif').flatMap(m=>m.video_info?.variants||[]);
  const urls=[...new Set(variants.filter(v=>v.content_type==='video/mp4').map(v=>v.url))].filter(value=>{try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='video.twimg.com'&&/^\/tweet_video\/[\w-]+\.mp4$/.test(u.pathname)&&!u.username&&!u.password&&!u.port;}catch{return false;}});
  if(urls.length!==1)throw Error('Could not identify a single GIF in this post. Play the animation once and right-click directly on it.');
  return {url:urls[0]};
 }
 if(message.type==='gif-download'){
  const data=message.base64;if(typeof data!=='string'||data.length>35*1024*1024||!/^R0lGODlh[A-Za-z0-9+/]*={0,2}$/.test(data))throw Error('Invalid or oversized GIF.');
  await chrome.downloads.download({url:'data:image/gif;base64,'+data,filename:'xflushx-animation.gif',saveAs:true});return {ok:true};
 }
 const url=new URL(message.url);
 if(url.protocol!=='https:'||url.hostname!=='video.twimg.com'||!/^\/tweet_video\/[\w-]+\.mp4$/.test(url.pathname)||url.username||url.password||url.port)throw Error('Unsupported animation source.');
 if(message.type==='gif-save-video'){await chrome.downloads.download({url:url.href,saveAs:true});return {ok:true};}
 const response=await fetch(url.href,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error('Animation download failed: HTTP '+response.status);
 const length=Number(response.headers.get('content-length')||0);if(length>25*1024*1024)throw Error('Animation is too large to convert. Save the original video.');
 const raw=new Uint8Array(await response.arrayBuffer());if(raw.length>25*1024*1024)throw Error('Animation is too large to convert.');
 let binary='';for(let i=0;i<raw.length;i+=8192)binary+=String.fromCharCode(...raw.subarray(i,i+8192));return {base64:btoa(binary)};
}
async function photoAction(message){
 const settings=await chrome.storage.local.get({restoreImageMenu:false});if(!settings.restoreImageMenu)throw Error('Photo menu is disabled.');
 const url=new URL(message.url);
 if(url.protocol!=='https:'||url.hostname!=='pbs.twimg.com'||!url.pathname.startsWith('/media/')||url.username||url.password||url.port)throw Error('Unsupported image URL.');
 const displayed=url.href;url.searchParams.set('name','orig');
 let r,available,failures=[];
 for(const candidate of new Set([url.href,displayed])){
  try{
   const response=await fetch(candidate,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000)});
   if(!response.ok){failures.push('HTTP '+response.status);await response.body?.cancel();continue;}
   const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
   if(type&&!type.startsWith('image/')&&type!=='application/octet-stream'){failures.push('Unexpected response type '+type);await response.body?.cancel();continue;}
   r=response;available=candidate;break;
  }catch(error){failures.push(error.name==='TimeoutError'?'Request timed out':error.message);}
 }
 if(!r)throw Error('Image download failed: '+failures.join('; ')+'.');
 if(message.type==='photo-save'){await r.body?.cancel();await chrome.downloads.download({url:available,saveAs:true});return {ok:true};}
 const buffer=await r.arrayBuffer();if(buffer.byteLength>25*1024*1024)throw Error('Image is too large to copy. Use Save image.');
 const bytes=new Uint8Array(buffer);let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return {base64:btoa(binary)};
}
async function processEncounter(message,origin){
 if((await chrome.storage.local.get('executionMode')).executionMode?.mode==='hybrid')return {disabled:true,ownedByPi:true};
 const {handle,userId}=message;
 const {csrf,viewer}=await readSession(origin);
 if(!/^[a-zA-Z0-9_]{1,15}$/.test(handle||'')||typeof userId!=='string'||!/^\d{1,25}$/.test(userId)||!/^\d+$/.test(viewer||'')||typeof csrf!=='string'||!csrf)return {skipped:true};
 if((await chrome.storage.local.get('allow:'+viewer+':'+userId))['allow:'+viewer+':'+userId])return {protected:true};
 await checkRateLimit().catch(()=>{});
 await migrateCache();
 let settings=await chrome.storage.local.get({enabled:false,rules:[],pauseReason:'',nextRequestAt:0,locationNextRequestAt:0,piLocationOwner:null,queryId:X_API.defaultQuery});
 if(!settings.enabled)return {disabled:true};
 const name=handle.toLowerCase(),key='accountId:'+userId;
 let record=(await chrome.storage.local.get(key))[key];
 const lookupJob=(await chrome.storage.local.get('pendingAccount:'+viewer+':'+userId))['pendingAccount:'+viewer+':'+userId];
 const retryLookup=record?.status==='failed'&&lookupJob?.retryLookupAt>(record.checkedAt||0);
 if(!record||retryLookup){
  if(settings.piLocationOwner)return {paused:'Location lookups are assigned to the Pi. Import results or stop the Pi and return lookups to Chrome.'};
  if(settings.pauseReason)return {paused:settings.pauseReason};
  if(Date.now()<Math.max(settings.nextRequestAt,settings.locationNextRequestAt||0))return {retryAfter:Math.max(settings.nextRequestAt,settings.locationNextRequestAt||0)-Date.now()};
  record={userId,handle:name,status:'interrupted',label:'',checkedAt:Math.max(Date.now(),lookupJob?.retryLookupAt||0),error:'Lookup did not finish. Clear this entry to retry.'};
  await reserveLocationRequest({[key]:record});
  try{Object.assign(record,await X_API.lookup(origin,name,csrf,settings.queryId,userId),{error:''});}
  catch(error){record.status=error.serverBusy?'server-busy':error.rateLimited?'rate-limited':'failed';record.error=error.message;if(error.pause)await chrome.storage.local.set({pauseReason:error.message});}
  await chrome.storage.local.set({[key]:record});
  await recordLookupCompletion(viewer,record.status).catch(()=>{});
 }else if(record.handle!==name){record.handle=name;await chrome.storage.local.set({[key]:record});}
 settings=await chrome.storage.local.get({enabled:false,rules:[],pauseReason:'',nextRequestAt:0,muteNextRequestAt:0,locationAliases:{},locationCustom:[],missingLocationAction:'allow',muteLocationWarning:false,matchConnectedVia:true,retryFailedMutesAt:0});
 LOCATIONS.configure(settings);
 await catchLocation(record);
 if(['known','missing'].includes(record.status))await queueMissingFollower({viewer,origin,userId:record.userId,handle:name});
 if(record.status==='server-busy')return {paused:'X temporarily over capacity'};
 if(record.status==='rate-limited')return {paused:'X returned HTTP 429'};
 const missingMatch=record.status==='missing'&&settings.missingLocationAction==='mute';
 const locationMatch=matchRecord(record,settings.rules,settings.matchConnectedVia)||(settings.muteLocationWarning===true&&record.locationAccurate===false&&['known','missing'].includes(record.status)?{field:'Location accuracy',rule:'Location accuracy warning'}:null);
 if(!settings.enabled||(!missingMatch&&!locationMatch)||!record.userId||record.userId===viewer)return {cached:true,status:record.status};
 const muteKey=`mute:${viewer}:${record.userId}`;
 const previous=(await chrome.storage.local.get(muteKey))[muteKey];
 const queued=(await chrome.storage.local.get('pendingAccount:'+viewer+':'+record.userId))['pendingAccount:'+viewer+':'+record.userId];
 const recheck=queued?.recheckAt>(previous?.time||0);
 if(previous?.status==='muted'&&!recheck)return {cached:true,status:record.status,mute:'muted'};
 if(previous&&previous.status!=='unavailable'&&previous.status!=='server-busy'&&!recheck&&!previous.rateLimited&&!(settings.retryFailedMutesAt>(previous.time||0)))return {cached:true,status:record.status,mute:previous.status,error:previous.error||'Earlier mute attempt interrupted. Resume the queue to retry.'};
 if(settings.pauseReason)return {paused:settings.pauseReason};
 if(Date.now()<Math.max(settings.nextRequestAt,settings.muteNextRequestAt||0))return {retryAfter:Math.max(settings.nextRequestAt,settings.muteNextRequestAt||0)-Date.now()};
 const current=await readSession(origin);
 if(current.viewer!==viewer||current.csrf!==csrf)return {retryAfter:2000};
 const result={handle:name,label:record.label,status:'interrupted',time:Date.now(),connectedVia:record.connectedVia||'',matchedField:locationMatch?.field||(missingMatch?'Account based in':''),matchedRule:locationMatch?.rule||(missingMatch?'No location returned':'')};
 await chrome.storage.local.set({[muteKey]:result,nextRequestAt:Date.now()+5000,muteNextRequestAt:Date.now()+30000,lastRequestKind:'core'});
 try{const response=await X_API.mute(origin,record.userId,csrf,name);result.status='muted';result.source=response.source==='legacy'&&previous?'tool':response.source;if(response.source==='legacy'&&previous){result.attribution='inferred-after-attempt';result.time=previous.time||result.time;}result.verification=response.verification||(previous?'existing-state-after-prior-attempt':'existing-state');if(response.source==='legacy'&&previous?.status==='muted'){Object.assign(result,previous,{stateCheckedAt:Date.now()});delete result.error;}}
 catch(error){result.status=error.serverBusy?'server-busy':error.accountUnavailable?'unavailable':'failed';result.rateLimited=error.rateLimited===true;result.error=error.message;if(error.accountUnavailable)await markAccountUnavailable(record.userId,name,error);if(error.pause)await chrome.storage.local.set({pauseReason:error.message});}
 if(result.status==='muted'&&result.source==='tool')result.confirmedAt=Date.now();
 await chrome.storage.local.set({[muteKey]:result});
 if(result.status==='server-busy')return {paused:'X temporarily over capacity'};
 if(record.status==='rate-limited'||result.rateLimited)return {paused:'X returned HTTP 429'};
 return {cached:true,status:record.status,mute:result.status};
}
async function catchLocation(record){
 for(const value of reviewLocations(record)){
  const raw=value.label,key='unmapped:'+encodeURIComponent(locationKey(raw)||'(missing)');
  const stored=(await chrome.storage.local.get(key))[key];
  const row=stored||{label:raw,kind:raw?'unmapped':'missing',firstSeen:Date.now(),accountIds:[],variants:[]};
  let changed=!stored;
  if(!row.accountIds.includes(record.userId)){row.accountIds.push(record.userId);row.lastSeen=Date.now();changed=true;}
  if(value.raw&&!row.variants.includes(value.raw)){row.variants.push(value.raw);changed=true;}
  if(changed)await chrome.storage.local.set({[key]:row});
 }
}
async function readSession(origin){
 const [csrfCookie,viewerCookie]=await Promise.all(['ct0','twid'].map(name=>chrome.cookies.get({url:origin,name})));
 let value='';try{value=decodeURIComponent(viewerCookie?.value||'');}catch{}
 return {csrf:csrfCookie?.value||'',viewer:value.match(/^(?:u=)?(\d+)$/)?.[1]};
}
async function migrateCache(){
 const marker=await chrome.storage.local.get('idCacheVersion');if(marker.idCacheVersion===1)return;
 // Old handle-keyed observations cannot prove which account owned the handle
 // at lookup time. Discard rather than promoting an unverified binding.
 const data=await chrome.storage.local.get(null);
 const legacy=Object.keys(data).filter(k=>k.startsWith('account:')||k==='observations');
 if(legacy.length)await chrome.storage.local.remove(legacy);
 await chrome.storage.local.set({idCacheVersion:1});
}
let badgeUpdate=Promise.resolve();
function scheduleBadge(){
 badgeUpdate=badgeUpdate.catch(()=>{}).then(updateReviewBadge);
}
async function updateReviewBadge(){
 if(!chrome.action?.setBadgeText)return;
 if((await chrome.storage.local.get('executionMode')).executionMode?.mode==='hybrid'){await chrome.action.setBadgeText({text:''});await chrome.action.setTitle({title:'xflushx — Pi companion mode'});return;}
 const data=await chrome.storage.local.get(null);
 // Use a separate matching context: never mutate the lookup worker's model
 // while it is applying rules to an in-flight encounter.
 const knownSettings={locationAliases:data.locationAliases||{},locationCustom:data.locationCustom||[]};
 const model=createLocationModel();model.configure(knownSettings);
 const pending=new Map();
 for(const [key,row]of Object.entries(data))if(key.startsWith('unmapped:'))pending.set(key,{...row,accountIds:[...row.accountIds]});
 for(const [key,r]of Object.entries(data)){
  if(!key.startsWith('accountId:'))continue;
  for(const value of reviewLocations(r,model)){
   const raw=value.label,id='unmapped:'+encodeURIComponent(locationKey(raw)||'(missing)');
   const row=pending.get(id)||{label:raw,kind:raw?'unmapped':'missing',accountIds:[]};
   if(!row.accountIds.includes(r.userId))row.accountIds.push(r.userId);pending.set(id,row);
  }
 }
 let count=0;
 for(const row of pending.values())if(row.kind!=='missing'&&locationKey(row.label)&&!model.resolve(row.label)&&!row.reviewed&&!(row.reviewedCount>0))count++;
 await chrome.action.setBadgeBackgroundColor({color:'#B65C12'});
 await chrome.action.setBadgeText({text:count?(count>99?'99+':String(count)):''});
 await chrome.action.setTitle({title:count?`xflushx — ${count} location label${count===1?'':'s'} need review`:'xflushx'});
}
chrome.storage.onChanged?.addListener((changes,area)=>{
 if(area==='local'&&Object.keys(changes).some(k=>k.startsWith('unmapped:')||k.startsWith('accountId:')||['locationAliases','locationCustom'].includes(k)))scheduleBadge();
});
scheduleBadge();

// Explicit exceptions are scoped to the signed-in viewer and immutable target ID.
async function protectUnmute(message){
 const {viewer,origin,csrf}=await historySession(),userId=message.userId;
 if(viewer!==message.viewer)throw Error('Sign in to the X account selected in this list first.');
 if(typeof userId!=='string'||!/^\d{1,25}$/.test(userId))throw Error('Invalid numeric account ID.');
 const key='allow:'+viewer+':'+userId;
 if(message.type==='remove-protection'){await chrome.storage.local.remove(key);const logKey='mute:'+viewer+':'+userId,log=(await chrome.storage.local.get(logKey))[logKey];if(log?.status==='unmuted')await chrome.storage.local.remove(logKey);return {ok:true};}
 const old=(await chrome.storage.local.get(key))[key];
 await chrome.storage.local.set({[key]:{...old,userId,handle:message.handle||'',time:Date.now(),status:'pending'}});
 try{
  await X_API.unmute(origin,userId,csrf,message.handle);
  const data=await chrome.storage.local.get(null),updates={};
  for(const prefix of ['muteSnapshot:','muteImport:']){const k=prefix+viewer;if(data[k])updates[k]={...data[k],users:data[k].users.filter(u=>u.userId!==userId)};}
  const logKey='mute:'+viewer+':'+userId;
  if(data[logKey])updates[logKey]={...data[logKey],status:'unmuted',lastSeenUnmutedAt:Date.now()};
  updates[key]={userId,handle:message.handle||'',time:Date.now(),status:'unmuted'};
  await chrome.storage.local.set(updates);return {ok:true};
 }catch(error){await chrome.storage.local.set({[key]:{userId,handle:message.handle||'',status:'failed',error:error.message,time:Date.now()}});throw error;}
}

async function readAccountEvaluationState(viewer,userId){
 const defaults={enabled:false,rules:[],locationAliases:{},locationCustom:[],matchConnectedVia:true,missingLocationAction:'allow',muteLocationWarning:false,ruleEvaluationPolicy:null,retryFailedMutesAt:0};
 for(const prefix of ['pendingAccount','encounter','ruleEvaluation','mute','allow'])defaults[prefix+':'+viewer+':'+userId]=null;
 for(const prefix of ['accountId','accountAvailability','profileStats'])defaults[prefix+':'+userId]=null;
 return chrome.storage.local.get(defaults);
}
// Persist pending work independently of lookup results and the visible tab.
async function queuedEncounter(message,origin,fromDrain=false,queueOnly=false){
 const remote=await hybridEncounter(message,origin);if(remote)return remote;
 const {viewer}=await readSession(origin),{userId,handle}=message;
 if(!/^\d{1,25}$/.test(userId||'')||typeof userId!=='string'||!/^[A-Za-z0-9_]{1,15}$/.test(handle||'')||!viewer)return {skipped:true};
 if(!(await chrome.storage.local.get({enabled:false})).enabled)return {disabled:true};
 const key='pendingAccount:'+viewer+':'+userId;
 const before=await readAccountEvaluationState(viewer,userId);
 const existing=before[key];
 // A real page encounter is distinct from a proactively seeded baseline job.
 const seenKey='encounter:'+viewer+':'+userId;
 if(!fromDrain&&userId!==viewer&&message.detection?.kind!=='reprocess'){
  const now=Date.now(),seen=before[seenKey],input=message.detection;
  const at=input?.kind==='detection'?input.detectedAt:now;
  if(Number.isFinite(at)&&at>0&&at<=now&&(!seen||at>(seen.lastSeenAt||seen.firstSeen||0))){
   const sources=['profile-heading','profile-link','post-profile-link','account-card','browse-discovery','quote-author','reply-discovery'];
   const safePath=value=>{try{const u=new URL(value,origin);return u.origin===origin?u.pathname.slice(0,512):undefined;}catch{return undefined;}};
   const detection={at,source:sources.includes(input?.source)?input.source:'legacy-unspecified',pagePath:safePath(input?.pagePath||'/'),...(input?.postPath?{postPath:safePath(input.postPath)}:{}),...(input?.replyPath?{replyPath:safePath(input.replyPath)}:{})};
   if(!seen||at-(seen.lastSeenAt||seen.firstSeen||0)>=60000)await chrome.storage.local.set({[seenKey]:{...seen,userId,firstSeen:seen?.firstSeen||at,lastSeenAt:at,lastDetection:detection,detectionHistory:[...(seen?.detectionHistory||[]),detection].slice(-5)}});
  }
 }
 const policy=await evaluationPolicy(before),stamp=before['ruleEvaluation:'+viewer+':'+userId];
 const record=before['accountId:'+userId];LOCATIONS.configure(before);if(record)await catchLocation(record);if(record&&record.handle!==handle){if(before['accountAvailability:'+userId]){await clearAccountUnavailable(userId);delete before['accountAvailability:'+userId];}record.handle=handle;await chrome.storage.local.set({['accountId:'+userId]:record});}
 if(record&&['known','missing'].includes(record.status))await queueMissingFollower({viewer,origin,userId,handle});
 const current=evaluationIsCurrent(before,viewer,userId,existing,policy),decision=current?null:localCachedDecision(before,viewer,userId,existing);
 if(current||decision){if(!current)await rememberEvaluation(before,viewer,userId,policy,decision);if(existing)await chrome.storage.local.remove(key);return {cached:true,evaluated:true,outcome:decision||stamp.outcome};}
 if(!existing||existing.handle!==handle||existing.origin!==origin){
  const encounter=(await chrome.storage.local.get(seenKey))[seenKey];
  const queueReason=existing?.queueReason||(message.queueReason==='reply-discovery'?'reply-discovery':message.detection?.source==='settings-change'?'rules-changed':message.detection?.kind==='reprocess'?'reprocessing':stamp&&stamp.policyToken!==policy.token?'rules-changed':'new-detection');
  await chrome.storage.local.set({[key]:{...existing,viewer,userId,handle,origin,enqueuedAt:existing?.enqueuedAt||Date.now(),queueReason,detection:existing?.detection||encounter?.lastDetection}});
 }
 await ensureAccountQueueAlarm();
 if(queueOnly)return {queued:true};
 if(!fromDrain){const data=await chrome.storage.local.get(null),first=orderedAccountQueue(data,viewer)[0];if(first&&first[0]!==key)return {queued:true};}
 const result=await processEncounter(message,origin);
 if(!result?.paused&&!result?.retryAfter&&!result?.skipped&&!result?.disabled){const after=await readAccountEvaluationState(viewer,userId);if(evaluationPolicySignature(after)===policy.signature){await rememberEvaluation(after,viewer,userId,policy,result?.mute||result?.status||'Processed');await chrome.storage.local.remove(key);}}

 return result;
}
async function drainAccountQueue(){
 await recoverRateLimit();
 const gate=await chrome.storage.local.get({enabled:true,pauseReason:'',nextRequestAt:0,rateLimitUntil:0});if(gate.enabled&&!gate.pauseReason&&Math.max(gate.nextRequestAt,gate.rateLimitUntil)>Date.now())return;
 const data=await readWorkerQueueState('accounts');
 await settleCachedAccountQueue(data);
 const pending=orderedAccountQueue(data);
 if(!pending.length){await chrome.alarms?.clear('xflushx-account-queue');return;}
 if(!data.enabled||data.pauseReason||data.rateLimitUntil>Date.now()||data.nextRequestAt>Date.now())return;
 const sessions=new Map();let earliest=Infinity;
 for(const [,job]of pending){
  if(!['https://x.com','https://twitter.com'].includes(job.origin))continue;
  const record=data['accountId:'+job.userId],needsLookup=!record||record.status==='failed'&&job.retryLookupAt>(record.checkedAt||0),deadline=needsLookup?data.locationNextRequestAt||0:data.muteNextRequestAt||0;
  if(needsLookup&&data.piLocationOwner)continue;
  if(deadline>Date.now()){earliest=Math.min(earliest,deadline);continue;}
  if(!sessions.has(job.origin))sessions.set(job.origin,await readSession(job.origin));const session=sessions.get(job.origin);if(session.viewer!==job.viewer||!session.csrf)continue;
  await queuedEncounter(job,job.origin,true);return true;
 }
 if(Number.isFinite(earliest))scheduleLocationWake(earliest);
}
async function restoreAccountQueue(){
 if((await chrome.storage.local.get('executionMode')).executionMode?.mode==='hybrid')return;
 const data=await chrome.storage.local.get(null);
 await settleCachedAccountQueue(data);
 if(Object.keys(data).some(k=>k.startsWith('pendingAccount:')))await ensureAccountQueueAlarm();
}
chrome.alarms?.onAlarm.addListener(alarm=>{if(alarm.name==='xflushx-account-queue')queueLookupWork();});
chrome.runtime.onStartup?.addListener(restoreAccountQueue);
Promise.resolve().then(restoreAccountQueue).catch(()=>{});

function orderedAccountQueue(data,viewer){
 return Object.entries(data).filter(([key,job])=>key.startsWith('pendingAccount:')&&(!viewer||job.viewer===viewer)).sort(([,a],[,b])=>{
  const aCached=!!data['accountId:'+a.userId],bCached=!!data['accountId:'+b.userId];
  return Number(bCached)-Number(aCached)||(a.enqueuedAt||0)-(b.enqueuedAt||0);
 });
}
async function ensureAccountQueueAlarm(){
 if(chrome.alarms?.get&&await chrome.alarms.get('xflushx-account-queue'))return;
 await chrome.alarms?.create('xflushx-account-queue',{periodInMinutes:0.5});
}

async function recheckCachedAccount(message){
 const session=await historySession(),{viewer,origin}=session,userId=message.userId;
 if(message.viewer!==viewer)throw Error('Sign in to the X account selected in the cache list first.');
 if(typeof userId!=='string'||!/^\d{1,25}$/.test(userId))throw Error('Invalid account ID.');
 const data=await chrome.storage.local.get(null),record=data['accountId:'+userId];
 if(!data.enabled)throw Error('Enable Automatic muting before re-checking rules.');
 if(!record||record.userId!==userId||!/^[A-Za-z0-9_]{1,15}$/.test(record.handle||''))throw Error('No valid cached account identity.');
 if(data['allow:'+viewer+':'+userId])return {protected:true,message:'Always allowed: this account will not be muted.'};
 if(userId===viewer)return {protected:true,message:'Your own account is excluded.'};
 if(!['known','missing'].includes(record.status))throw Error('No usable location result. Clear this account’s lookup to retry the location request.');
 LOCATIONS.configure(data);const match=matchRecord(record,data.rules||[],data.matchConnectedVia!==false);
 if(!match&&!(data.muteLocationWarning===true&&record.locationAccurate===false&&['known','missing'].includes(record.status))&&!(record.status==='missing'&&data.missingLocationAction==='mute'))return {matched:false,message:'No current rule matches; the account stays allowed.'};
 await clearAccountUnavailable(userId);
 const key='pendingAccount:'+viewer+':'+userId,previous=data['mute:'+viewer+':'+userId];
 await chrome.storage.local.set({[key]:{...data[key],viewer,userId,handle:record.handle,origin,enqueuedAt:data[key]?.enqueuedAt||Date.now(),queueReason:"manual-recheck",recheckAt:Math.max(Date.now(),(previous?.time||0)+1)}});
 await ensureAccountQueueAlarm();return {queued:true,message:'Queued for rule re-check. Request spacing and cooldowns still apply.'};
}

async function retryFailedLookups(message={}){
 const {viewer,origin}=await historySession();if(message.viewer&&message.viewer!==viewer)throw Error('Sign in to the X account selected in this list first.');
 const data=await chrome.storage.local.get(null);if(!data.enabled)throw Error('Enable Automatic muting before retrying lookups.');
 if(message.userIds!==undefined&&(!Array.isArray(message.userIds)||message.userIds.some(id=>typeof id!=='string'||!/^\d{1,25}$/.test(id))))throw Error('Invalid target account IDs.');
 const selected=message.userIds?new Set(message.userIds):null,updates={};let count=0,alreadyQueued=0,skipped=0;
 for(const [key,record]of Object.entries(data)){
  if(!key.startsWith('accountId:')||record?.status!=='failed'||record.userId!==key.slice(10)||!/^\d{1,25}$/.test(record.userId||'')||!/^[A-Za-z0-9_]{1,15}$/.test(record.handle||'')||selected&&!selected.has(record.userId))continue;
  if(record.userId===viewer||data['allow:'+viewer+':'+record.userId]){skipped++;continue;}
  const queueKey='pendingAccount:'+viewer+':'+record.userId,previous=data[queueKey];
  if(previous?.retryLookupAt>(record.checkedAt||0)){alreadyQueued++;continue;}
  updates[queueKey]={...previous,viewer,origin,userId:record.userId,handle:record.handle,enqueuedAt:previous?.enqueuedAt||Date.now(),queueReason:"failed-lookup-retry",retryLookupAt:Math.max(Date.now(),(record.checkedAt||0)+1)};count++;
 }
 // An explicit retry permits one new attempt after a non-rate-limit pause.
 // Do not change the stored cooldown or the next allowed request time.
 if(count&&data.pauseReason&&data.pauseReason!=='X returned HTTP 429'&&!(data.rateLimitUntil>Date.now()))updates.pauseReason='';
 if(Object.keys(updates).length)await chrome.storage.local.set(updates);
 if(count||alreadyQueued)await ensureAccountQueueAlarm();
 return {queued:count,alreadyQueued,skipped,message:count+' failed lookup'+(count===1?'':'s')+' queued for one retry. '+(alreadyQueued?alreadyQueued+' already queued. ':'')+(skipped?skipped+' allowed/own accounts skipped. ':'')+'Successful cache entries remain unchanged; cooldowns and request spacing apply.'};
}

// Explicit single-account review action; never starts a background profile sweep.
async function refreshAccountFollowers(message){
 if(typeof message.userId!=='string'||!/^\d{1,25}$/.test(message.userId)||typeof message.viewer!=='string'||!/^\d{1,25}$/.test(message.viewer))throw Error('Select a valid account and signed-in X viewer.');
 const session=await historySession();if(session.viewer!==message.viewer)throw Error('Sign in to the selected X account first.');
 await checkRateLimit();const data=await chrome.storage.local.get(null);if(data.pauseReason)throw Error('Requests paused: '+data.pauseReason);
 if(Math.max(data.nextRequestAt||0,data.followerNextRequestAt||0)>Date.now())throw Error('Please wait until '+new Date(Math.max(data.nextRequestAt||0,data.followerNextRequestAt||0)).toLocaleTimeString()+' before refreshing another account.');
 const handle=data['accountId:'+message.userId]?.handle||message.handle;
 if(typeof handle!=='string'||!/^[A-Za-z0-9_]{1,15}$/.test(handle))throw Error('No current handle is available. Visit this account on X first.');
 const slot=Date.now()+5000;await chrome.storage.local.set({nextRequestAt:slot,followerNextRequestAt:Date.now()+30000,followerRequestSlot:slot,lastRequestKind:'follower',lastAuxiliaryKind:'follower'});
 const result=await X_API.followerProfile(handle,session.csrf,message.userId);
 await queueFollowerObservations([result],{force:true});const saved=await chrome.storage.local.get('profileStats:'+message.userId);
 await chrome.storage.local.remove(['pendingFollower:'+message.userId,'followerFailure:'+message.userId]);
 await chrome.storage.local.set({followerEnrichmentPause:''});
 return {...result,followersObservedAt:saved['profileStats:'+message.userId]?.observedAt};
}

function queueLookupWork(context={}){
 if(lookupWorkQueued){if(Number.isFinite(context.expectedAt))queuedLookupContext.expectedAt=Math.min(queuedLookupContext.expectedAt||Infinity,context.expectedAt);return tail;}
 lookupWorkQueued=true;queuedLookupContext={...context};
 tail=tail.catch(()=>{}).then(()=>{const next=queuedLookupContext;lookupWorkQueued=false;queuedLookupContext=undefined;return runLookupWork(next);}).catch(()=>{});return tail;
}
async function runLookupWork(context={}){
 if((await chrome.storage.local.get('executionMode')).executionMode?.mode==='hybrid'){await hybridSync();return;}
 const startedAt=Date.now(),phases={},before=await chrome.storage.local.get({locationNextRequestAt:0,nextRequestAt:0,locationPacing:null});
 const phase=async(name,fn)=>{const at=Date.now();try{return await fn();}finally{phases[name]=Date.now()-at;}};
 try{await phase('transferredUnmutes',drainTransferredUnmutes);await phase('restoration',drainBulkRestore);const accountWorked=await phase('accountQueue',drainAccountQueue),data=await chrome.storage.local.get({lastAuxiliaryKind:'',prioritizeAccountQueue:false});
 if(data.prioritizeAccountQueue&&accountWorked){phases.discovery=0;phases.followers=0;phases.muteEnrichment=0;await phase('schedule',schedulePriorityRecheck);}
 else{if(data.lastAuxiliaryKind==='discovery'){await phase('followers',drainFollowerEnrichment);await phase('discovery',drainReplyDiscovery);}else{await phase('discovery',drainReplyDiscovery);await phase('followers',drainFollowerEnrichment);}
 await phase('muteEnrichment',enrichOneMute);await phase('schedule',scheduleNextLookupWork);}}
 finally{try{const saved=(await chrome.storage.local.get('lookupScheduler'))?.lookupScheduler||{},after=await chrome.storage.local.get({locationPacing:null,nextRequestAt:0,locationNextRequestAt:0});const version=chrome.runtime.getManifest?.().version||null,entry={at:startedAt,elapsedMs:Date.now()-startedAt,phases,wakeLateMs:Number.isFinite(context?.expectedAt)?Math.max(0,startedAt-context.expectedAt):null,locationOverdueMs:before.locationNextRequestAt?Math.max(0,startedAt-Math.max(before.locationNextRequestAt,before.nextRequestAt)):null,locationRequestCompleted:after.locationPacing?.checkedAt!==before.locationPacing?.checkedAt};await chrome.storage.local.set({lookupScheduler:{version,trackingStartedAt:saved.version===version?saved.trackingStartedAt||startedAt:startedAt,updatedAt:Date.now(),recent:[...(saved.version===version?saved.recent||[]:[]),entry].slice(-20)}});}catch{}}
}
// One narrow recheck after actual core work. The next cycle re-evaluates
// eligibility; if no account work can advance, normal auxiliary scheduling resumes.
async function schedulePriorityRecheck(){
 const gate=await chrome.storage.local.get({enabled:false,pauseReason:'',nextRequestAt:0,rateLimitUntil:0,serverBusyUntil:0});
 if(!gate.enabled||gate.pauseReason)return;
 scheduleLocationWake(Math.max(Date.now()+1000,gate.nextRequestAt,gate.rateLimitUntil,gate.serverBusyUntil));
}
async function scheduleNextLookupWork(){
 const data=await readWorkerQueueState('schedule');if(!data.enabled||data.pauseReason)return;
 const now=Date.now(),shared=Math.max(now,data.nextRequestAt||0,data.rateLimitUntil||0),deadlines=[];
 for(const [key,job]of Object.entries(data)){if(!key.startsWith('pendingAccount:'))continue;const record=data['accountId:'+job.userId],lookup=!record||record.status==='failed'&&job.retryLookupAt>(record.checkedAt||0);if(lookup&&data.piLocationOwner)continue;deadlines.push(Math.max(shared,lookup?data.locationNextRequestAt||0:data.muteNextRequestAt||0));}
 if(!data.piProcessingOwner&&!data.followerEnrichmentPause)for(const [key,job]of Object.entries(data))if(key.startsWith('pendingFollower:'))deadlines.push(Math.max(shared,data.followerNextRequestAt||0,job.nextAt||0,job.state==='running'?job.leaseUntil||0:0));
 for(const [key,job]of Object.entries(data))if(!data.piProcessingOwner&&key.startsWith('replyDiscovery:')&&job.state==='running')for(const [taskKey,task]of Object.entries(data))if(taskKey.startsWith('replyDiscoveryTask:'+job.viewer+':'+job.token+':')&&task.state==='pending'&&data['replyDiscoveryQuery:'+task.operation]){const pace=data['replyDiscoveryPacing:'+job.viewer+':'+task.operation],quota=data['replyDiscoveryQuota:'+job.viewer+':'+task.operation]||data['replyDiscoveryQuota:'+task.operation];deadlines.push(Math.max(shared,pace?.nextAt||0,quota?.remaining===0?quota.reset||0:0));}
 if(deadlines.length){const soonest=deadlines.reduce((best,at)=>Math.min(best,at),Infinity);scheduleLocationWake(Math.max(now+(soonest>now?1000:5000),soonest));}
}
