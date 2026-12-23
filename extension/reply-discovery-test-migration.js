// SPDX-License-Identifier: GPL-3.0-only
// Retire the validation panel only after its verified authors are durably submitted.
async function importReplyDiscoveryTests(){
 let data=await chrome.storage.local.get(null);const entries=Object.entries(data).filter(([key])=>/^replyDiscoveryTest:\d+$/.test(key));if(!entries.length)return;
 await chrome.alarms?.create('xflushx-reply-discovery',{periodInMinutes:0.5});
 for(const [testKey,test]of entries){
  const viewer=testKey.slice('replyDiscoveryTest:'.length),summaryKey='replyDiscoveryTestImport:'+viewer;
  if(test.viewer!==viewer||!['https://x.com','https://twitter.com'].includes(test.origin))continue;
  let summary=data[summaryKey];
  if(summary?.token===test.token&&summary.completedAt){await chrome.storage.local.remove(testKey);continue;}
  if(!data.enabled)continue;let session;try{session=await readSession(test.origin);}catch{continue;}if(session.viewer!==viewer||!session.csrf)continue;
  const authors=replyDiscoverySavedTestAuthors(data,test);
  if(!summary||summary.token!==test.token)summary={token:test.token,postId:test.postId,total:authors.length,processed:0,processedIds:[],queued:0,reused:0,skipped:0,startedAt:Date.now(),error:''};
  const jobKey='replyDiscovery:'+viewer;let job=data[jobKey];
  if(!job){job=replyDiscoveryPause({viewer,origin:test.origin,token:crypto.randomUUID(),startedAt:Date.now(),requests:0,profiles:0,posts:0,discovered:0,queued:0,reused:0,skipped:0,replyParserVersion:2,issues:[]},'validation-import','Validated thread authors imported. Resume discovery to continue the broad scan.');await chrome.storage.local.set({[jobKey]:job});}
  if(/read-only thread|Parser updated/.test(job.error||'')){job=replyDiscoveryPause(job,job.parserRecovery?'parser-upgrade':'validation-import',job.parserRecovery?'Parser checkpoints reset. Resume discovery to reanalyze.':'Discovery remains paused after thread validation. Resume discovery to continue.');await chrome.storage.local.set({[jobKey]:job});}
  const processed=new Set(summary.processedIds||[]);let batch=0;
  for(const author of authors){
   if(processed.has(author.userId))continue;if(batch++>=20)break;
   try{
    // Re-read before each author so current exceptions and policy decisions win.
    data=await chrome.storage.local.get(null);if(!data.enabled)break;
    if((await readSession(test.origin)).viewer!==viewer)break;
    job=data[jobKey]||job;
    const markerKey='replyDiscoveryAccount:'+viewer+':'+job.token+':'+author.userId;
    if(!data[markerKey]){const now=Date.now();job={...job,discovered:(job.discovered||0)+1};await chrome.storage.local.set({[markerKey]:{postId:author.postId,foundAt:now,wasCached:!!data['accountId:'+author.userId],cacheStatusAtDiscovery:data['accountId:'+author.userId]?.status||null,alreadyMuted:!!replyDiscoveryCurrentMute(data,viewer,author.userId),source:'validated-thread-import'},[jobKey]:job});}
    let outcome='skipped';
    if(author.userId!==viewer&&!data['allow:'+viewer+':'+author.userId]&&!data['accountAvailability:'+author.userId]){
     const path='/'+test.handle+'/status/'+test.postId,at=[test.startedAt,test.lastAt].find(value=>Number.isFinite(value)&&value>0&&value<=Date.now())||summary.startedAt;
     const result=await queuedEncounter({userId:author.userId,handle:author.handle,queueReason:'reply-discovery',detection:{kind:'detection',source:'reply-discovery',detectedAt:at,pagePath:path,postPath:path,replyPath:'/'+author.handle+'/status/'+author.postId}},test.origin,false,true);
     if(result?.disabled||result?.skipped)break;outcome=result?.queued?'queued':'reused';
    }
    processed.add(author.userId);summary={...summary,processedIds:[...processed],processed:processed.size,[outcome]:(summary[outcome]||0)+1,error:''};
    job={...job,[outcome]:(job[outcome]||0)+1};await chrome.storage.local.set({[summaryKey]:summary,[jobKey]:job});
   }catch(error){summary={...summary,error:'Transfer will retry: '+error.message};await chrome.storage.local.set({[summaryKey]:summary});break;}
  }
  if(summary.processed===authors.length){
   const finished={...summary,completedAt:Date.now(),error:''};delete finished.processedIds;
   // Commit completion first; a failed removal is safe to retry after restart.
   await chrome.storage.local.set({[summaryKey]:finished});await chrome.storage.local.remove(testKey);
  }else if(typeof scheduleLocationWake==='function')scheduleLocationWake(Date.now()+1000);
  data=await chrome.storage.local.get(null);
 }
}
