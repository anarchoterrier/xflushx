async function initializeDiscoveryTimelineTemplate(){const template=replyDiscoveryDefaultTimeline(),data=await chrome.storage.local.get({'replyDiscoveryQuery:UserTweets':null,'replyDiscoveryInvalid:UserTweets':null});if(!data['replyDiscoveryQuery:UserTweets']&&data['replyDiscoveryInvalid:UserTweets']!==template.queryId)await chrome.storage.local.set({['replyDiscoveryQuery:UserTweets']:template});}
// SPDX-License-Identifier: GPL-3.0-only
// Durable, explicitly started discovery. All muting remains in the normal queue.
async function discoveryHash(value){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('');}
async function discoveryTask(job,updates,task){const hash=await discoveryHash(JSON.stringify([task.operation,task.id,task.cursor||''])),key='replyDiscoveryTask:'+job.viewer+':'+job.token+':'+hash;if(updates[key]||(await chrome.storage.local.get(key))[key])return false;updates[key]={...task,createdAt:Date.now(),state:'pending'};return true;}
async function replyDiscoveryCommand(message){
 const session=await historySession(),{viewer}=session;if(message.viewer&&message.viewer!==viewer)throw Error('Sign in to the selected X account first.');
 const key='replyDiscovery:'+viewer,data=await chrome.storage.local.get(null);let job=data[key];
 if(['start-discovery-speed-trial','stop-discovery-speed-trial'].includes(message.type)){if(!job)throw Error('Start a discovery job first.');const start=message.type==='start-discovery-speed-trial',updates={[key]:{...job,speedTrialUntil:start?Date.now()+2*60*60*1000:0}};if(start)for(const operation of ['UserTweets','TweetDetail']){const paceKey='replyDiscoveryPacing:'+viewer+':'+operation;updates[paceKey]={...data[paceKey],delayMs:Math.max(10000,data[paceKey]?.delayMs||10000),successes:0};}await chrome.storage.local.set(updates);return {viewer};}
 if(message.type==='pause-reply-discovery'){if(job)await chrome.storage.local.set({[key]:replyDiscoveryPause(job,'user-command','Paused from discovery controls.')});return {viewer};}
 if(message.type==='resume-reply-discovery'){if(!job)throw Error('No scan to resume.');await chrome.storage.local.set({[key]:{...job,state:'running',error:'',pause:null,resumedAt:Date.now()}});await chrome.alarms?.create('xflushx-reply-discovery',{periodInMinutes:0.5});return {viewer};}
 if(!data.enabled)throw Error('Enable Automatic muting before starting reply discovery.');
 if(job?.state==='running'&&!message.postId)throw Error('A discovery job is already running. Pause it before starting another.');
 const append=message.postId&&job&&job.state!=='complete';
 if(!append){job={viewer,origin:session.origin,token:crypto.randomUUID(),state:'running',startedAt:Date.now(),requests:0,profiles:0,posts:0,discovered:0,queued:0,reused:0,skipped:0,replyParserVersion:2,issues:[]};}
 const updates={};if(message.postId){if(!/^\d{1,25}$/.test(message.postId)||!/^[A-Za-z0-9_]{1,15}$/.test(message.handle||''))throw Error('Invalid post to scan.');await discoveryTask(job,updates,{operation:'TweetDetail',id:message.postId,handle:message.handle});}
 else {const ids=new Set(Object.keys(data).filter(k=>k.startsWith('mute:'+viewer+':')).map(k=>k.split(':')[2]));for(const row of data['muteSnapshot:'+viewer]?.users||[])ids.add(row.userId);for(const id of ids)if(replyDiscoveryMuted(data,viewer,id))await discoveryTask(job,updates,{operation:'UserTweets',id});job.sources=Object.keys(updates).length;if(!job.sources)throw Error('No currently recorded muted accounts to scan. Sync your muted accounts first.');}
 if(!append){const stale=Object.keys(data).filter(k=>['replyDiscoveryTask:','replyDiscoveryRelation:','replyDiscoveryAccount:'].some(prefix=>k.startsWith(prefix+viewer+':')));for(let i=0;i<stale.length;i+=200)await chrome.storage.local.remove(stale.slice(i,i+200));}updates[key]=job;await chrome.storage.local.set(updates);await chrome.alarms?.create('xflushx-reply-discovery',{periodInMinutes:0.5});return {viewer,sources:job.sources||1,state:job.state};
}
async function observeDiscoveryRecipe(input){const recipe=replyDiscoveryRecipe(input);if(!recipe)return {ignored:true};const key='replyDiscoveryQuery:'+recipe.operation;const old=(await chrome.storage.local.get(key))[key];const invalid=(await chrome.storage.local.get('replyDiscoveryInvalid:'+recipe.operation))['replyDiscoveryInvalid:'+recipe.operation];if(invalid===recipe.queryId)return {ignored:true};if(JSON.stringify(old)!==JSON.stringify(recipe))await chrome.storage.local.set({[key]:recipe});return {ok:true};}
async function drainReplyDiscovery(){
 await recoverRateLimit();
 const gate=await chrome.storage.local.get({piProcessingOwner:null,enabled:true,pauseReason:'',nextRequestAt:0,rateLimitUntil:0});if(gate.piProcessingOwner||!gate.enabled||gate.pauseReason||Math.max(gate.nextRequestAt,gate.rateLimitUntil)>Date.now())return;
 await importReplyDiscoveryTests();
 await recoverRateLimit();const data=await chrome.storage.local.get(null);await recoverDiscoveryStoragePause(data);const jobs=Object.entries(data).filter(([k,j])=>k.startsWith('replyDiscovery:')&&j.state==='running');
 if(!jobs.length||!data.enabled||data.pauseReason||data.rateLimitUntil>Date.now()||data.nextRequestAt>Date.now())return;
 for(const [jobKey,job]of jobs){
  let session;try{session=await historySession();}catch{return;}if(session.viewer!==job.viewer)return;
  const prefix='replyDiscoveryTask:'+job.viewer+':'+job.token+':',pending=Object.entries(data).filter(([k,t])=>k.startsWith(prefix)&&t.state==='pending').sort(([,a],[,b])=>Number(b.operation==='TweetDetail')-Number(a.operation==='TweetDetail')||a.createdAt-b.createdAt);
  if(!pending.length){await chrome.storage.local.set({[jobKey]:{...job,state:'complete',finishedAt:Date.now(),error:''}});continue;}
  const storage=await replyDiscoveryStorageStatus();if(storage.nearLimit){await chrome.storage.local.set({[jobKey]:{...replyDiscoveryPause(job,'storage-limit','Discovery paused: local storage is nearly full. Existing lookup and discovery queues are preserved.'),storage}});return;}
  const now=Date.now(),operationReady=task=>{const state=data['replyDiscoveryPacing:'+job.viewer+':'+task.operation],quota=data['replyDiscoveryQuota:'+job.viewer+':'+task.operation]||data['replyDiscoveryQuota:'+task.operation];return !(state?.nextAt>now)&&!(quota?.remaining===0&&quota.reset>now);};
  const selected=pending.find(([,task])=>operationReady(task));if(!selected){const next=Math.min(...pending.map(([,task])=>{const state=data['replyDiscoveryPacing:'+job.viewer+':'+task.operation],quota=data['replyDiscoveryQuota:'+job.viewer+':'+task.operation]||data['replyDiscoveryQuota:'+task.operation];return Math.max(state?.nextAt||0,quota?.remaining===0?quota.reset||0:0);}));await chrome.storage.local.set({[jobKey]:{...job,error:'Discovery pacing / quota wait until '+new Date(next).toLocaleTimeString()}});if(typeof scheduleLocationWake==='function')scheduleLocationWake(Math.max(next,data.nextRequestAt||0,data.rateLimitUntil||0));return;}
  const [taskKey,task]=selected;if((task.sourceId||task.operation==='UserTweets')&&!replyDiscoveryMuted(data,job.viewer,task.sourceId||task.id)){await chrome.storage.local.set({[taskKey]:{state:'done',skipped:true},[jobKey]:{...job,skipped:job.skipped+1}});return;}
  const recipe=replyDiscoveryRecipe(data['replyDiscoveryQuery:'+task.operation]);
  if(!recipe){await chrome.storage.local.set({[jobKey]:{...job,error:'Waiting for X request setup: '+task.operation+'. See the discovery setup instructions.'}});return;}
  if(recipe.queryName==='UserOriginalsTimeline'){const handle=data['accountId:'+task.id]?.handle||data['mute:'+job.viewer+':'+task.id]?.handle||data['muteSnapshot:'+job.viewer]?.users?.find(user=>user.userId===task.id)?.handle||task.handle;if(!/^[A-Za-z0-9_]{1,15}$/.test(handle||'')){await chrome.storage.local.set({[taskKey]:{state:'done',skipped:true},[jobKey]:{...job,skipped:job.skipped+1,error:'',issues:[...(job.issues||[]),{operation:task.operation,id:task.id,error:'No cached handle is available for this account timeline.',time:Date.now()}].slice(-100)}});return;}}
  const quota=data['replyDiscoveryQuota:'+job.viewer+':'+task.operation]||data['replyDiscoveryQuota:'+task.operation];if(quota?.reset>Date.now()&&quota.remaining===0){await chrome.storage.local.set({[jobKey]:{...job,error:task.operation+' quota cooldown until '+new Date(quota.reset).toLocaleString()}});return;}
  const paceKey='replyDiscoveryPacing:'+job.viewer+':'+task.operation,state=data[paceKey]||{},pacing=replyDiscoveryPace(job,state,quota),slot=Date.now()+5000;await chrome.storage.local.set({nextRequestAt:slot,lastRequestKind:'discovery',lastAuxiliaryKind:'discovery',[paceKey]:{...state,delayMs:pacing.targetMs,nextAt:Date.now()+pacing.delayMs,lastSource:pacing.source},[jobKey]:{...job,error:'',requests:job.requests+1,lastRequestAt:Date.now()}});if(typeof scheduleLocationWake==='function')scheduleLocationWake(slot);
  try{
   const handle=data['accountId:'+task.id]?.handle||data['mute:'+job.viewer+':'+task.id]?.handle||data['muteSnapshot:'+job.viewer]?.users?.find(user=>user.userId===task.id)?.handle||task.handle;
   const variables=replyDiscoveryVariables(recipe,task,handle);
   const response=await X_API.discoveryPage(recipe,variables,session.csrf);
   const current=await readSession(session.origin);if(current.viewer!==job.viewer)throw Error('Signed-in X account changed during discovery.');
   job.lastResponseAudit={operation:task.operation,postId:task.id,hasCursor:!!task.cursor,capturedAt:Date.now(),structure:replyDiscoveryResponseAudit(response.data)};
   if(task.operation==='TweetDetail')job.lastReplyResponseAudit=job.lastResponseAudit;
   const saved=(await chrome.storage.local.get(jobKey))[jobKey]||job;await chrome.storage.local.set({[jobKey]:{...saved,lastResponseAudit:job.lastResponseAudit,...(job.lastReplyResponseAudit?{lastReplyResponseAudit:job.lastReplyResponseAudit}:{})},...(response.quota?{['replyDiscoveryQuota:'+job.viewer+':'+task.operation]:response.quota}:{})});
   const page=replyDiscoveryPage(response.data,task.operation,task.id);if(task.operation==='TweetDetail'&&!task.cursor&&!page.posts.some(post=>post.postId===task.id&&!post.conflicted)){throw Error('Reply response did not verify the selected post. Copy the latest response diagnostic; no reply authors were guessed.');}
   const updates={},latest=await chrome.storage.local.get(null);let queued=0,reused=0,discovered=0,skipped=0;
   if(response.quota)updates['replyDiscoveryQuota:'+job.viewer+':'+task.operation]=response.quota;const learned=replyDiscoveryPacingResult(job,state),after=replyDiscoveryPace(job,learned,response.quota||quota);updates[paceKey]={...learned,nextAt:Math.max(slot,Date.now()+after.delayMs),lastSource:after.source};
   if(task.operation==='UserTweets'){for(const post of page.posts)if(post.userId===task.id)await discoveryTask(job,updates,{operation:'TweetDetail',id:post.postId,handle:post.handle,sourceId:task.id});}
   else {
    // Prove ancestry from persisted parent relationships across reply pages.
    const relations={};for(const [key,post]of Object.entries(latest))if(key.startsWith('replyDiscoveryRelation:'+job.viewer+':'+job.token+':'+task.id+':'))relations[post.postId]=post;
    for(const post of page.posts){const key='replyDiscoveryRelation:'+job.viewer+':'+job.token+':'+task.id+':'+post.postId,merged=replyDiscoveryMergePost(relations[post.postId],post);updates[key]=merged.post;relations[post.postId]=merged.post;
     if(merged.conflict||post.conflicted&&!latest[key]?.conflicted){job.replyConflicts=(job.replyConflicts||0)+1;job.issues=[...(job.issues||[]),{operation:'TweetDetail',id:post.postId,error:'Skipped conflicting numeric author/parent IDs for this post; discovery continues.',time:Date.now()}].slice(-100);}
    }
    const belongs=post=>replyDiscoveryBelongs(relations,post,task.id);
    const candidates=Object.values(relations).filter(post=>!post.conflicted&&post.postId!==task.id&&belongs(post));
    job.lastReplyPage={postId:task.id,hasCursor:!!task.cursor,posts:page.posts.length,parentLinks:page.posts.filter(post=>post.parent&&!post.conflicted).length,conversationLinks:page.posts.filter(post=>post.conversationId===task.id&&post.postId!==task.id&&!post.conflicted).length,verifiedReplies:candidates.length};
    for(const post of candidates){const seenKey='replyDiscoveryAccount:'+job.viewer+':'+job.token+':'+post.userId;if(updates[seenKey]||latest[seenKey])continue;updates[seenKey]={postId:post.postId,foundAt:Date.now(),wasCached:!!latest['accountId:'+post.userId],cacheStatusAtDiscovery:latest['accountId:'+post.userId]?.status||null,alreadyMuted:!!replyDiscoveryCurrentMute(latest,job.viewer,post.userId)};discovered++;
     if(post.userId===job.viewer||latest['allow:'+job.viewer+':'+post.userId]||latest['accountAvailability:'+post.userId]){skipped++;continue;}
     const rootHandle=task.handle||page.posts.find(item=>item.postId===task.id)?.handle;const rootPath=rootHandle?'/'+rootHandle+'/status/'+task.id:'/i/web/status/'+task.id;
     const result=await queuedEncounter({userId:post.userId,handle:post.handle,queueReason:'reply-discovery',detection:{kind:'detection',source:'reply-discovery',detectedAt:Date.now(),pagePath:rootPath,postPath:rootPath,replyPath:'/'+post.handle+'/status/'+post.postId}},session.origin,false,true);
     if(result?.disabled||result?.skipped)throw Error('Account submission stopped; resume after checking sign-in and Automatic muting.');if(result?.queued)queued++;else reused++;
    }
   }
   const repeated=[];for(const cursor of page.cursors)if(!await discoveryTask(job,updates,{...task,cursor}))repeated.push(cursor);if(repeated.length)job.issues=[...(job.issues||[]),{operation:task.operation,id:task.id,error:'X repeated an already scheduled pagination cursor; duplicate pages were skipped.',time:Date.now()}].slice(-100);
   updates[taskKey]={...task,state:'done',completedAt:Date.now(),parserVersion:2};updates[jobKey]={...job,error:'',requests:job.requests+1,profiles:job.profiles+(task.operation==='UserTweets'&&!task.cursor?1:0),posts:job.posts+(task.operation==='TweetDetail'&&!task.cursor?1:0),discovered:job.discovered+discovered,queued:job.queued+queued,reused:job.reused+reused,skipped:job.skipped+skipped,lastRequestAt:Date.now()};await chrome.storage.local.set(updates);
   if(task.operation==='TweetDetail'){const stillPending=Object.entries({...latest,...updates}).some(([key,t])=>key.startsWith(prefix)&&t.state==='pending'&&t.operation==='TweetDetail'&&t.id===task.id);if(!stillPending){const relations=Object.keys({...latest,...updates}).filter(key=>key.startsWith('replyDiscoveryRelation:'+job.viewer+':'+job.token+':'+task.id+':'));if(relations.length)await chrome.storage.local.remove(relations);}}
  }catch(error){
   const fresh=(await chrome.storage.local.get(jobKey))[jobKey]||job;
   if(error.status===404){await chrome.storage.local.set({['replyDiscoveryInvalid:'+task.operation]:recipe.queryId});const currentRecipe=(await chrome.storage.local.get('replyDiscoveryQuery:'+task.operation))['replyDiscoveryQuery:'+task.operation];if(currentRecipe?.queryId===recipe.queryId)await chrome.storage.local.remove('replyDiscoveryQuery:'+task.operation);await chrome.storage.local.set({[jobKey]:{...fresh,error:'X returned 404 for '+task.operation+'. Waiting to learn a current request; core lookups can continue.'}});}
   else if(error.accountUnavailable||error.discoveryIdentityMismatch){await chrome.storage.local.set({[taskKey]:{state:'done',skipped:true},[jobKey]:{...fresh,error:'',skipped:fresh.skipped+1,issues:[...(fresh.issues||[]),{operation:task.operation,id:task.id,error:error.message,time:Date.now()}].slice(-100)}});}
   else if(error.serverBusy)await chrome.storage.local.set({[jobKey]:{...fresh,error:'X temporarily over capacity; discovery will retry automatically.'}});
   else if(error.rateLimited)await chrome.storage.local.set({[paceKey]:{...replyDiscoveryPacingResult(job,state,true),nextAt:Math.max(Date.now()+20000,(await chrome.storage.local.get('rateLimitUntil')).rateLimitUntil||0)},[jobKey]:{...fresh,error:'X cooldown; discovery will resume automatically.'}});
   else await chrome.storage.local.set({[jobKey]:{...replyDiscoveryPause(fresh,'request-error',error.message||'Discovery request failed without an error message.',{operation:task.operation,id:task.id}),issues:[...(fresh.issues||[]),{operation:task.operation,id:task.id,error:error.message,time:Date.now()}].slice(-100)}});
  }
  const shared=await chrome.storage.local.get({nextRequestAt:0,rateLimitUntil:0});if(typeof scheduleLocationWake==='function')scheduleLocationWake(Math.max(Date.now()+1000,shared.nextRequestAt,shared.rateLimitUntil));
  return;
 }
}
chrome.alarms?.onAlarm.addListener(alarm=>{if(alarm.name==='xflushx-reply-discovery')queueLookupWork();});
chrome.runtime.onStartup?.addListener(()=>chrome.alarms?.create('xflushx-reply-discovery',{periodInMinutes:0.5}));
chrome.runtime.onInstalled?.addListener(()=>chrome.alarms?.create('xflushx-reply-discovery',{periodInMinutes:0.5}));

async function recoverReplyConflictPause(){const data=await chrome.storage.local.get(null),updates={};for(const [key,job]of Object.entries(data))if(key.startsWith('replyDiscovery:')&&job.state==='paused'&&job.error==='Reply parent or author changed; scan paused for review.'&&!job.semanticConflictRecovery){updates[key]={...job,state:'running',error:'',semanticConflictRecovery:true};}if(Object.keys(updates).length)await chrome.storage.local.set(updates);}
async function recoverReplyParserCheckpoints(){
 const data=await chrome.storage.local.get(null);
 for(const [jobKey,job]of Object.entries(data)){
  if(!jobKey.startsWith('replyDiscovery:')||job.replyParserVersion>=2)continue;
  const prefix='replyDiscoveryTask:'+job.viewer+':'+job.token+':',tasks=Object.entries(data).filter(([key])=>key.startsWith(prefix)),roots=new Map(),add=task=>{if(['UserTweets','TweetDetail'].includes(task.operation)&&/^\d{1,25}$/.test(task.id||'')){const copy={...task};delete copy.cursor;delete copy.state;delete copy.completedAt;roots.set(task.operation+':'+task.id,copy);}};
  for(const [,task]of tasks)if(task.state==='pending'||task.state==='done'&&!task.skipped&&task.operation)add(task);
  // Old completed markers retained only a hash. Reconstruct their source
  // timelines from cached/mute IDs, then rediscover posts from those sources.
  const ids=new Set(Object.keys(data).filter(key=>key.startsWith('accountId:')).map(key=>key.slice(10)));
  for(const key of Object.keys(data))if(key.startsWith('mute:'+job.viewer+':'))ids.add(key.split(':')[2]);for(const user of data['muteSnapshot:'+job.viewer]?.users||[])ids.add(user.userId);
  let recoveredTimelines=0;for(const id of ids){const key=prefix+await discoveryHash(JSON.stringify(['UserTweets',id,''])),task=data[key];if(task?.state==='done'&&!task.skipped){add({operation:'UserTweets',id});recoveredTimelines++;}}
  const lastPost=job.lastReplyResponseAudit?.postId||job.lastReplyPage?.postId;if(/^\d{1,25}$/.test(lastPost||''))add({operation:'TweetDetail',id:lastPost});
  const remove=Object.keys(data).filter(key=>key.startsWith(prefix)||key.startsWith('replyDiscoveryRelation:'+job.viewer+':'+job.token+':'));
  const updates={};for(const task of roots.values()){const key=prefix+await discoveryHash(JSON.stringify([task.operation,task.id,'']));updates[key]={...task,state:'pending',createdAt:job.startedAt||Date.now(),parserVersion:2};}
  updates[jobKey]={...replyDiscoveryPause(job,'parser-upgrade','Parser updated. Previous discovery checkpoints reset; resume discovery to reanalyze.'),replyParserVersion:2,profiles:0,posts:0,lastReplyPage:null,parserRecovery:{at:Date.now(),previous:{profiles:job.profiles||0,posts:job.posts||0,requests:job.requests||0},sourceTimelinesRecovered:recoveredTimelines,requeuedRoots:roots.size}};
  await chrome.storage.local.set(updates);
  const stale=remove.filter(key=>!Object.hasOwn(updates,key));for(let i=0;i<stale.length;i+=200)await chrome.storage.local.remove(stale.slice(i,i+200));
 }
}
async function recoverDiscoveryStoragePause(existing){
 const data=existing||await chrome.storage.local.get(null),jobs=Object.entries(data).filter(([key,job])=>key.startsWith('replyDiscovery:')&&job.state==='paused'&&(job.pause?.source==='storage-limit'||!job.pause&&job.error==='Discovery paused: local storage is nearly full. Existing lookup and discovery queues are preserved.'));
 if(!jobs.length)return;const storage=await replyDiscoveryStorageStatus();if(!storage.unlimited)return;
 const updates={};for(const [key,job]of jobs)updates[key]={...job,state:'running',error:'',pause:null,storage,resumedAt:Date.now(),resumeSource:'storage-capacity-restored'};
 await chrome.storage.local.set(updates);Object.assign(data,updates);await chrome.alarms?.create('xflushx-reply-discovery',{periodInMinutes:0.5});if(typeof scheduleLocationWake==='function')scheduleLocationWake(Date.now()+1000);
}
Promise.resolve().then(()=>{tail=tail.catch(()=>{}).then(async()=>{if((await chrome.storage.local.get('executionMode')).executionMode?.mode==='hybrid')return;await initializeDiscoveryTimelineTemplate();await recoverReplyConflictPause();await recoverReplyParserCheckpoints();await importReplyDiscoveryTests();await recoverDiscoveryStoragePause();const data=await chrome.storage.local.get(null);if(Object.entries(data).some(([key,job])=>key.startsWith('replyDiscovery:')&&job.state==='running'))await chrome.alarms?.create('xflushx-reply-discovery',{periodInMinutes:0.5});}).catch(()=>{});}).catch(()=>{});
