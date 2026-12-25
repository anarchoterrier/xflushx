// Pi execution ownership and incremental replication. Never forwards X authentication.
function hybridOrigin(value){const url=new URL(value);const parts=url.hostname.split('.').map(Number);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||parts.length!==4||!parts.every(n=>Number.isInteger(n)&&n>=0&&n<=255)||!(parts[0]===10||parts[0]===127||parts[0]===192&&parts[1]===168||parts[0]===172&&parts[1]>=16&&parts[1]<=31))throw Error('Use your private Pi address, for example http://192.168.178.56:8765.');return url.origin;}
async function chromeModeOnly(fn,message){if((await chrome.storage.local.get('executionMode')).executionMode?.mode==='hybrid')throw Error('Account processing is managed on your Pi dashboard. Your original Chrome queues remain saved.');return fn(message);}
async function hybridApi(config,route,body){const response=await fetch(hybridOrigin(config.origin)+route,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+config.token,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(route==='/api/processing/setup'?120000:20000)});const result=await response.json();if(!response.ok)throw Error(result.error||'Companion HTTP '+response.status);return result;}
async function hybridEncounter(message,origin){
 const cfg=(await chrome.storage.local.get('executionMode')).executionMode;if(cfg?.mode!=='hybrid')return null;
 const {viewer}=await readSession(origin),{userId,handle}=message;
 if(viewer!==cfg.viewer||typeof userId!=='string'||!/^\d{1,25}$/.test(userId)||!/^[A-Za-z0-9_]{1,15}$/.test(handle||''))return {skipped:true};
 if(userId===viewer||message.detection?.kind==='reprocess')return {cached:true};
 const key='hybridOutbox:'+viewer+':'+userId,known='hybridKnown:'+viewer+':'+userId,saved=await chrome.storage.local.get([key,known]);
 if(saved[known]||saved[key])return {cached:!!saved[known],queued:!!saved[key]};
 const sources=['post-profile-link','profile-link','profile-heading','account-card','browse-discovery','quote-author'];
 await chrome.storage.local.set({[key]:{userId,handle:handle.toLowerCase(),at:Date.now(),source:sources.includes(message.detection?.source)?message.detection.source:'legacy-unspecified'},executionMode:{...cfg,outboxCount:(cfg.outboxCount||0)+1}});
 await chrome.alarms.create('xflushx-hybrid',{when:Date.now()+1000,periodInMinutes:.5});return {queued:true};
}
async function hybridMerge(config,result){
 if(!Array.isArray(result.updates)||result.updates.length>200||!Number.isSafeInteger(result.cursor)||result.cursor<(config.cursor||0))throw Error('Invalid companion synchronization page.');
 const ids=result.updates.map(row=>row.value?.userId).filter(Boolean);if(ids.some(id=>typeof id!=='string'||!/^\d{1,25}$/.test(id)))throw Error('Invalid synchronized account ID.');
 const wanted=ids.flatMap(id=>['accountId:'+id,'profileStats:'+id,'encounter:'+config.viewer+':'+id,'mute:'+config.viewer+':'+id]),old=await chrome.storage.local.get(wanted),writes={};
 for(const {kind,value:r}of result.updates){
  if(kind==='location'){
   if(!/^[A-Za-z0-9_]{1,15}$/.test(r.handle||'')||!['known','missing','failed','interrupted'].includes(r.status)||!Number.isSafeInteger(r.checkedAt)||typeof r.label!=='string'||r.label.length>200||typeof r.connectedVia!=='string'||r.connectedVia.length>300)throw Error('Invalid synchronized location.');
   const key='accountId:'+r.userId,previous=writes[key]||old[key];if(!previous||(r.checkedAt||0)>=(previous.checkedAt||0))writes[key]={...r,error:'',lookupSource:'pi',...(typeof r.locationAccurate==='boolean'?{}:{locationAccurate:undefined})};
  }else if(kind==='followers'){
   if(!Number.isSafeInteger(r.followersCount)||r.followersCount<0||!Number.isSafeInteger(r.observedAt))throw Error('Invalid synchronized follower count.');const key='profileStats:'+r.userId;if(r.observedAt>((writes[key]||old[key])?.observedAt||0))writes[key]=r;
  }else if(kind==='mute'){
   if(!['muted','unmuted'].includes(r.status)||!['tool','legacy'].includes(r.source)||!Number.isSafeInteger(r.time))throw Error('Invalid synchronized mute.');const {userId,...log}=r;writes['mute:'+config.viewer+':'+userId]=log;
  }else if(kind==='account'){
   const seen='encounter:'+config.viewer+':'+r.userId,previous=writes[seen]||old[seen];
   if(Number.isSafeInteger(r.firstSeen)&&r.firstSeen>0&&!previous)writes[seen]={userId:r.userId,firstSeen:r.firstSeen,lastSeenAt:r.lastSeenAt,lastDetection:{at:r.lastSeenAt,source:r.source||'pi-discovery'}};
   // A local receipt avoids submitting this account again after a reload.
   writes['hybridKnown:'+config.viewer+':'+r.userId]={at:Date.now()};
   if(r.outcome==='review')writes['piReview:'+config.viewer+':'+r.userId]={userId:r.userId,handle:r.handle,reason:r.reason||'Pi review required',at:Date.now()};
   if(r.outcome==='pending'||r.outcome==='waiting-mute')writes['pendingAccount:'+config.viewer+':'+r.userId]={viewer:config.viewer,userId:r.userId,handle:r.handle,origin:'https://x.com',enqueuedAt:r.firstSeen||Date.now(),queueReason:'pi-processing'};
  }else if(kind==='allow'){
   if(typeof r.allowed!=='boolean')throw Error('Invalid synchronized exception.');writes['allow:'+config.viewer+':'+r.userId]=r.allowed?{userId:r.userId,status:'pi-protected',time:Date.now()}:null;
  }else if(kind==='policy'){
   if(!r||!Array.isArray(r.rules)||r.rules.length>500)throw Error('Invalid synchronized policy.');for(const key of ['enabled','rules','locationAliases','locationCustom','matchConnectedVia','missingLocationAction','muteLocationWarning'])if(r[key]!==undefined)writes[key]=r[key];
  }else throw Error('Unsupported synchronization update.');
 }
 // Membership snapshots must agree with the Pi without inventing mute dates.
 const mutes=result.updates.filter(row=>row.kind==='mute');if(mutes.length){const keys=['muteSnapshot:','muteImport:'].map(prefix=>prefix+config.viewer),snapshots=await chrome.storage.local.get(keys);for(const key of keys){const snapshot=snapshots[key];if(!snapshot?.users)continue;const users=new Map(snapshot.users.map(row=>[row.userId,row]));for(const {value:r}of mutes){if(r.status==='muted')users.set(r.userId,{...(users.get(r.userId)||{}),userId:r.userId,handle:r.handle});else users.delete(r.userId);}writes[key]={...snapshot,users:[...users.values()]};}}
 const next={...config,cursor:result.cursor,lastSyncAt:Date.now(),error:'',active:result.active,stage:'connected',catchingUp:result.more===true};writes.executionMode=next;
 await chrome.storage.local.set(writes); // Facts and cursor commit together; replay is idempotent.
 const completed=result.updates.filter(row=>row.kind==='account'&&!['pending','waiting-mute'].includes(row.value.outcome)).map(row=>'pendingAccount:'+config.viewer+':'+row.value.userId);if(completed.length)await chrome.storage.local.remove(completed);
 return next;
}
async function hybridSync(){
 let config=(await chrome.storage.local.get('executionMode')).executionMode;if(config?.mode!=='hybrid')return;
 try{
  if(config.stage==='importing'){
   const progress=await hybridApi(config,'/api/processing/import-status');
   if(progress.state==='idle'||progress.state==='complete'&&progress.id===config.beforeImportId){config={...config,stage:'setup-needed'};await chrome.storage.local.set({executionMode:config});return;}
   if(progress.state!=='complete'){if(['failed','interrupted'].includes(progress.state)){config={...config,stage:'setup-failed'};throw Error(progress.message);}await chrome.storage.local.set({executionMode:{...config,importProgress:progress.stage||progress.state,error:''}});return;}
   config={...config,stage:'connected',needsStart:true,needsRefresh:false,importProgress:''};await chrome.storage.local.set({executionMode:config});
  }
  if(config.stage==='connecting'||config.stage==='setup-needed'){
   const remote=await hybridApi(config,'/api/engine/status');if(remote.protocol!==1)throw Error('Update the Pi companion before enabling this mode.');
   if(remote.configured){if(remote.viewer!==config.viewer)throw Error('The Pi is configured for a different X account.');await hybridApi(config,'/api/hybrid/acquire',{owner:config.owner,viewer:config.viewer});}
   if(!remote.configured||config.needsRefresh){
    if(remote.configured)await hybridApi(config,'/api/hybrid/command',{owner:config.owner,viewer:config.viewer,action:'pause'});
    await chrome.storage.local.set({piProcessingOwner:{token:config.owner,viewer:config.viewer,createdAt:Date.now(),seedIds:[]}});
    const {pack}=await piProcessingCommand({type:'pi-processing-export',viewer:config.viewer,standalone:true}),previous=await hybridApi(config,'/api/processing/import-status');
    config={...config,owner:pack.token,stage:'importing',setupSent:true,beforeImportId:previous.id||null};await chrome.storage.local.set({executionMode:config});
    try{await hybridApi(config,'/api/processing/setup',pack);}catch(error){if(!/Connection|fetch|network|abort|timeout/i.test(error.message)){config={...config,stage:'setup-needed'};await chrome.storage.local.set({executionMode:config});}throw error;}return;
   }
   config={...config,stage:'connected'};await chrome.storage.local.set({executionMode:config});
  }
  if(config.stage==='setup-failed')return;
  if(config.needsStart){config={...config,startAttempted:true};await chrome.storage.local.set({executionMode:config});await hybridApi(config,'/api/hybrid/command',{owner:config.owner,viewer:config.viewer,action:'resume'});config={...config,needsStart:false};await chrome.storage.local.set({executionMode:config});}
  const outbox=(await chrome.storage.local.getKeys()).filter(key=>key.startsWith('hybridOutbox:'+config.viewer+':'));config={...config,outboxCount:outbox.length};
  const savedRecipes=await chrome.storage.local.get(['replyDiscoveryQuery:UserTweets','replyDiscoveryQuery:TweetDetail']),recipes={};for(const op of ['UserTweets','TweetDetail']){const value=globalThis.replyDiscoveryRecipe?.(savedRecipes['replyDiscoveryQuery:'+op]);if(value)recipes[op]=value;}
  for(let page=0;page<20;page++){
   const keys=outbox.splice(0,100),queued=await chrome.storage.local.get(keys),accounts=Object.values(queued);
   const result=await hybridApi(config,'/api/hybrid/exchange',{owner:config.owner,viewer:config.viewer,cursor:config.cursor||0,accounts,recipes});config=await hybridMerge(config,result);
   const accepted=new Set(result.accepted||[]);for(const row of accounts)if(accepted.has(row.userId))await chrome.storage.local.set({['hybridKnown:'+config.viewer+':'+row.userId]:{at:Date.now()}});
   const acknowledged=keys.filter(key=>accepted.has(queued[key].userId));if(acknowledged.length)await chrome.storage.local.remove(acknowledged);
   config={...config,outboxCount:Math.max(0,(config.outboxCount||0)-acknowledged.length)};await chrome.storage.local.set({executionMode:config});
   if(!result.more&&keys.length<100)break;
  }
 }catch(error){await chrome.storage.local.set({executionMode:{...config,error:error.message,lastAttemptAt:Date.now()}});}
}
async function executionCommand(message){
 const store=chrome.storage.local;
 if(message.type==='execution-status'){const saved=await store.get(['executionMode','companionConnection']),config=saved.executionMode||{mode:'chrome'},connection=config.mode==='hybrid'?config:saved.companionConnection;const {token,...safe}=config;return {...safe,outbox:config.outboxCount||0,hasSavedToken:typeof connection?.token==='string'&&connection.token.length>=32,savedOrigin:connection?.origin||'',savedViewer:connection?.viewer||''};}
 if(message.type==='execution-forget'){if((await store.get('executionMode')).executionMode?.mode==='hybrid')throw Error('Return to full Chrome mode before forgetting the connection. Pi processing and saved queues will remain intact.');await store.remove('companionConnection');return executionCommand({type:'execution-status'});}
 if(message.type==='execution-sync'){await hybridSync();return executionCommand({type:'execution-status'});}
 if(message.type==='execution-connect'){
  if(typeof message.origin!=='string'||!message.origin.trim())throw Error('Enter the Pi dashboard address, including http:// or https://.');
  const origin=hybridOrigin(message.origin),viewer=message.viewer;if(typeof viewer!=='string'||!/^\d{1,25}$/.test(viewer))throw Error('Select an X account in the X account selector.');
  const previous=(await store.get(['executionMode','piProcessingOwner','companionConnection'])),old=previous.executionMode,saved=old?.mode==='hybrid'?old:previous.companionConnection;
  const useSaved=message.reuseSavedToken===true&&!message.token&&saved?.origin===origin&&saved?.viewer===viewer,token=useSaved?saved.token:message.token;
  if(typeof token!=='string'||!token)throw Error('Enter the companion access token used to sign into your Pi dashboard.');
  if(token.length<32)throw Error('The companion access token must be at least 32 characters. Use your Pi dashboard access token, not your Pi SSH password or X password.');
  if(token.length>4096)throw Error('The companion access token is too long. Use only the Pi dashboard access token.');
  if(/[\r\n]/.test(token))throw Error('Paste the companion access token on a single line, without line breaks.');
  if(!await chrome.permissions.contains({origins:[new URL(origin).origin.replace(/:\d+$/,'')+'/*']}))throw Error('Allow access to this Pi address first.');
  if(old?.mode==='hybrid'&&(old.origin!==origin||old.viewer!==viewer))throw Error('Return processing to Chrome before connecting another Pi or account.');
  const config={...old,mode:'hybrid',origin,viewer,token,owner:old?.owner||previous.piProcessingOwner?.token||crypto.randomUUID(),cursor:old?.cursor||0,stage:old?.stage==='setup-failed'?'setup-needed':old?.stage||'connecting',needsRefresh:old?.mode==='hybrid'?old.needsRefresh:true,needsStart:old?.needsStart??true,error:''};
  await store.set({executionMode:config,companionConnection:{origin,viewer,token}}); // Fence Chrome before transferring any work; remember the connection locally.
  await chrome.alarms.create('xflushx-hybrid',{when:Date.now()+1000,periodInMinutes:.5});await hybridSync();return executionCommand({type:'execution-status'});
 }
 if(message.type==='execution-return'){
  const cfg=(await store.get('executionMode')).executionMode;if(cfg?.mode!=='hybrid')return {mode:'chrome'};
  if(typeof cfg.token==='string')await store.set({companionConnection:{origin:cfg.origin,viewer:cfg.viewer,token:cfg.token}});
  if(cfg.stage==='connecting'&&!cfg.setupSent&&!cfg.startAttempted){await store.set({executionMode:{mode:'chrome'}});await chrome.alarms.clear('xflushx-hybrid');return {mode:'chrome'};}
  await hybridApi(cfg,'/api/hybrid/command',{owner:cfg.owner,viewer:cfg.viewer,action:'pause'});
  await hybridSync();const current=(await store.get('executionMode')).executionMode;if(current.error)throw Error(current.error);
  const pending=(await store.getKeys()).filter(key=>key.startsWith('hybridOutbox:'+cfg.viewer+':'));if(pending.length)throw Error('Waiting for saved submissions to reach the Pi. Retry after synchronization finishes.');
  // Drain the entire change feed before releasing ownership; never resume with partial facts.
  let config=current;for(let page=0;;page++){if(page>=1000)throw Error('Synchronization is still catching up. Retry Return to Chrome after it finishes.');const result=await hybridApi(config,'/api/hybrid/exchange',{owner:config.owner,viewer:config.viewer,cursor:config.cursor||0,accounts:[]});config=await hybridMerge(config,result);if(!result.more)break;}
  await hybridReturnCheckpoints(config);
  await hybridApi(cfg,'/api/hybrid/command',{owner:cfg.owner,viewer:cfg.viewer,action:'release'});
  await store.set({executionMode:{mode:'chrome',returnedAt:Date.now()}});await store.remove(['piLocationOwner','piProcessingOwner','piLocationHandoff']);await chrome.alarms.clear('xflushx-hybrid');await ensureAccountQueueAlarm();return {mode:'chrome'};
 }
 throw Error('Unsupported execution mode action.');
}

async function hybridReturnCheckpoints(config){
 const store=chrome.storage.local,key='replyDiscovery:'+config.viewer,old=(await store.get(key))[key],job=old||{viewer:config.viewer,origin:'https://x.com',token:crypto.randomUUID(),startedAt:Date.now(),requests:0,profiles:0,posts:0,discovered:0,queued:0,reused:0,skipped:0,replyParserVersion:2,issues:[]};let enabled=false;
 const restoreKey='bulkRestore:'+config.viewer,restore=(await store.get(restoreKey))[restoreKey],restorations=new Set(restore?.pending||[]);let manualUnmutes=0;
 for(const phase of ['tasks','relations','authors','actions']){let after=0;for(;;){const result=await hybridApi(config,'/api/hybrid/handoff',{owner:config.owner,viewer:config.viewer,phase,after});enabled=result.discoveryEnabled;const writes={};
   for(const row of result.rows){
    if(phase==='tasks'&&['UserTweets','TweetDetail'].includes(row.operation)){
     const hash=await discoveryHash(JSON.stringify([row.operation,row.id,row.cursor||''])),taskKey='replyDiscoveryTask:'+config.viewer+':'+job.token+':'+hash;writes[taskKey]={operation:row.operation,id:row.id,handle:row.handle,sourceId:row.sourceId,cursor:row.cursor,state:row.state==='done'?'done':row.state==='review'?'done':'pending',...(row.state==='review'?{skipped:true,reviewNeeded:true}:{}),createdAt:row.at||Date.now(),parserVersion:2};
    }else if(phase==='tasks'&&row.operation==='Followers'&&row.state==='pending')writes['pendingFollower:'+row.id]={viewer:config.viewer,userId:row.id,handle:row.handle,origin:'https://x.com',state:'queued',enqueuedAt:row.at||Date.now()};
    else if(phase==='relations')writes['replyDiscoveryRelation:'+config.viewer+':'+job.token+':'+row.rootId+':'+row.post.postId]=row.post;
    else if(phase==='authors')writes['replyDiscoveryAccount:'+config.viewer+':'+job.token+':'+row.userId]={postId:row.postId,foundAt:row.foundAt,wasCached:row.wasCached,source:'pi-handoff'};
    else if(phase==='actions'){if(row.reason==='rule-restoration')restorations.add(row.userId);else{writes['transferredUnmute:'+config.viewer+':'+row.userId]={viewer:config.viewer,userId:row.userId,state:'queued',enqueuedAt:Date.now()};manualUnmutes++;}}
   }
   for(const op of ['UserTweets','TweetDetail']){if(result.recipes[op])writes['replyDiscoveryQuery:'+op]=result.recipes[op];const meta=result.auxiliaryOperations?.[op];if(meta){writes['replyDiscoveryPacing:'+config.viewer+':'+op]={delayMs:meta.intervalSeconds*1000,nextAt:meta.nextAt};if(meta.quota?.[0])writes['replyDiscoveryQuota:'+config.viewer+':'+op]=meta.quota[0];}}
   const location=result.operations?.Location,mute=result.operations?.Mute,followers=result.auxiliaryOperations?.Followers;
   if(location){writes.locationNextRequestAt=location.nextAt;writes.locationIntervalMs=location.intervalSeconds*1000;}
   if(mute)writes.muteNextRequestAt=mute.nextAt;if(followers)writes.followerNextRequestAt=followers.nextAt;if(Number.isSafeInteger(result.nextAt))writes.nextRequestAt=Math.max(result.nextAt,...Object.values(result.operations||{}).map(op=>op.nextAt||0),...Object.values(result.auxiliaryOperations||{}).map(op=>op.nextAt||0));
   if(Object.keys(writes).length)await store.set(writes);after=result.after;if(!result.more)break;
  }}
 await store.set({[key]:{...job,state:enabled?'running':'paused',pause:null,error:'',resumedAt:Date.now(),resumeSource:'pi-handoff'}});
 if(restorations.size){await store.set({[restoreKey]:{viewer:config.viewer,origin:'https://x.com',restored:0,skipped:0,unavailable:[],failures:[],...restore,pending:[...restorations],total:Math.max(restore?.total||0,restorations.size),state:'running',startedAt:restore?.startedAt||Date.now()}});await chrome.alarms.create('xflushx-bulk-restore',{periodInMinutes:.5});}
 if(manualUnmutes){await store.set({transferredUnmutesPending:true});await chrome.alarms.create('xflushx-transferred-unmutes',{periodInMinutes:.5});}
}

async function drainTransferredUnmutes(){
 const store=chrome.storage.local,gate=await store.get({transferredUnmutesPending:false,executionMode:null,nextRequestAt:0,rateLimitUntil:0,pauseReason:''});if(!gate.transferredUnmutesPending||gate.executionMode?.mode==='hybrid'||gate.pauseReason||Math.max(gate.nextRequestAt,gate.rateLimitUntil)>Date.now())return;
 const keys=(typeof store.getKeys==='function'?await store.getKeys():Object.keys(await store.get(null))).filter(key=>key.startsWith('transferredUnmute:'));if(!keys.length){await store.set({transferredUnmutesPending:false});await chrome.alarms.clear('xflushx-transferred-unmutes');return;}const jobs=await store.get(keys);
 for(const [key,job]of Object.entries(jobs)){if(!['queued','running'].includes(job.state))continue;const session=await readSession('https://x.com');if(session.viewer!==job.viewer||!session.csrf)return;const data=await store.get(['accountId:'+job.userId,'mute:'+job.viewer+':'+job.userId]),handle=data['accountId:'+job.userId]?.handle||data['mute:'+job.viewer+':'+job.userId]?.handle;if(!handle)return;
  await store.set({[key]:{...job,state:'running'},nextRequestAt:Date.now()+10000});
  try{if(await X_API.muteState('https://x.com',job.userId,session.csrf,handle))await X_API.unmute('https://x.com',job.userId,session.csrf,handle);const logKey='mute:'+job.viewer+':'+job.userId;await store.set({[logKey]:{...data[logKey],handle,status:'unmuted',lastSeenUnmutedAt:Date.now()},['allow:'+job.viewer+':'+job.userId]:{userId:job.userId,handle,status:'unmuted',time:Date.now()}});await store.remove(key);
  }catch(error){await store.set({[key]:{...job,state:error.rateLimited||error.serverBusy?'queued':'review',error:error.message}});}
  if(typeof scheduleLocationWake==='function')scheduleLocationWake(Date.now()+10000);return;
 }
 await store.set({transferredUnmutesPending:false});await chrome.alarms.clear('xflushx-transferred-unmutes');
}

async function bootstrapExecutionContent(sender){
 const mode=(await chrome.storage.local.get('executionMode')).executionMode?.mode||'chrome',target={tabId:sender.tab.id,frameIds:[sender.frameId||0]};
 const gate=await chrome.scripting.executeScript({injectImmediately:true,target,world:'ISOLATED',args:[mode],func:selected=>{if(globalThis.xflushxContentLoaded)return false;globalThis.xflushxContentLoaded=true;globalThis.xflushxContentMode=selected;return true;}});if(!gate[0]?.result)return {mode};
 if(sender.frameId&&mode==='hybrid')return {mode};
 if(mode==='hybrid'){
  await chrome.scripting.executeScript({injectImmediately:true,target,world:'ISOLATED',files:['reply-discovery-model.js','geography.js','regions.js','quote-authors.js','mute.js','country-labels.js']});
  await chrome.scripting.executeScript({injectImmediately:true,target,world:'MAIN',func:()=>{globalThis.xflushxLightweight=true;}});
  await chrome.scripting.executeScript({injectImmediately:true,target,world:'MAIN',files:['quote-authors.js','identity.js']});
 }else{
  await chrome.scripting.executeScript({injectImmediately:true,target,world:'MAIN',files:['clean-links.js','autoplay.js']});
  if(!sender.frameId){await chrome.scripting.executeScript({injectImmediately:true,target,world:'ISOLATED',files:['reply-discovery-model.js','geography.js','regions.js','quote-authors.js','mute.js','gif-encoder.js','gif-convert.js','menu-icons.js','image-menu.js','country-labels.js','hide-ads.js','post-screenshot-render.js','reply-discovery-menu.js','post-screenshot.js','follower-metrics.js','flag-data.js','flag-emoji.js']});await chrome.scripting.executeScript({injectImmediately:true,target,world:'MAIN',files:['quote-authors.js','identity.js']});}
  await chrome.scripting.executeScript({injectImmediately:true,target,world:'ISOLATED',files:['features.js']});
 }
 return {mode};
}
chrome.alarms?.onAlarm.addListener(alarm=>{if(alarm.name==='xflushx-hybrid')tail=tail.catch(()=>{}).then(hybridSync).catch(()=>{});if(alarm.name==='xflushx-transferred-unmutes')queueLookupWork();});
Promise.resolve().then(async()=>{if((await chrome.storage.local.get('executionMode')).executionMode?.mode==='hybrid')await chrome.alarms.create('xflushx-hybrid',{when:Date.now()+1000,periodInMinutes:.5});}).catch(()=>{});
