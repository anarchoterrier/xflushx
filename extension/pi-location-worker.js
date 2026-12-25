// SPDX-License-Identifier: GPL-3.0-only
// Called only through the background writer's serialized tail.
async function piLocationCommand(message){
 const store=chrome.storage.local;
 if(message.type==='pi-location-status'){const state=(await store.get('piLocationOwner')).piLocationOwner;return {active:!!state,viewer:state?.viewer,total:state?.total||0,batchId:state?.batchId,lastImport:state?.lastImport||null};}
 if(message.type==='pi-location-release'){await store.remove(['piLocationHandoff','piLocationOwner']);await ensureAccountQueueAlarm();return {released:true};}
 if(message.type==='pi-location-export'){
  const viewer=message.viewer;if(typeof viewer!=='string'||!/^\d{1,25}$/.test(viewer))throw Error('Select an X account.');
  const saved=(await store.get('piLocationHandoff')).piLocationHandoff;if(saved){if(saved.viewer!==viewer)throw Error('A different account already has an active Pi handoff.');return {batch:PiLocationModel.batch(saved),existing:true};}
  const keys=typeof store.getKeys==='function'?await store.getKeys():Object.keys(await store.get(null)),pending=keys.filter(key=>key.startsWith('pendingAccount:'+viewer+':')),jobs=[];
  for(let offset=0;offset<pending.length;offset+=100){const part=await store.get(pending.slice(offset,offset+100)),ids=Object.values(part).map(job=>job.userId),facts=await store.get(ids.flatMap(id=>['accountId:'+id,'accountAvailability:'+id,'allow:'+viewer+':'+id]));
   for(const job of Object.values(part)){const cached=facts['accountId:'+job.userId];if(job.viewer!==viewer||job.userId===viewer||facts['allow:'+viewer+':'+job.userId]||facts['accountAvailability:'+job.userId])continue;if(cached&&!(cached.status==='failed'&&job.retryLookupAt>(cached.checkedAt||0)))continue;
    jobs.push({userId:job.userId,handle:job.handle,enqueuedAt:job.enqueuedAt||0});}
  }
  jobs.sort((a,b)=>a.enqueuedAt-b.enqueuedAt);if(!jobs.length)throw Error('No pending first lookups or explicitly retried failed lookups. Existing cache stays in Chrome.');
  const gate=await store.get({nextRequestAt:0,locationNextRequestAt:0,rateLimitUntil:0,serverBusyUntil:0,locationIntervalMs:5000,pauseReason:''});if(gate.pauseReason&&!/429|over capacity/i.test(gate.pauseReason))throw Error('Resolve the existing queue pause before exporting: '+gate.pauseReason);
  const batch=PiLocationModel.batch({schema:1,kind:'xflushx-location-work',batchId:crypto.randomUUID(),viewer,createdAt:Date.now(),notBefore:Math.max(Date.now(),gate.nextRequestAt,gate.locationNextRequestAt,gate.rateLimitUntil,gate.serverBusyUntil),intervalMs:Math.max(5000,gate.locationIntervalMs),jobs});
  await store.set({piLocationHandoff:batch,piLocationOwner:{batchId:batch.batchId,viewer:batch.viewer,total:batch.jobs.length,createdAt:batch.createdAt}});return {batch};
 }
 if(message.type==='pi-location-import'){
  const saved=(await store.get('piLocationHandoff')).piLocationHandoff;if(!saved)throw Error('No active Pi handoff.');
  const validated=PiLocationModel.results(message.results,saved);let imported=0,preserved=0;
  for(let offset=0;offset<validated.records.length;offset+=100){const records=validated.records.slice(offset,offset+100),current=await store.get(records.map(row=>'accountId:'+row.userId)),writes={};
   for(const record of records){const key='accountId:'+record.userId,old=current[key];if(old&&(['known','missing'].includes(old.status)||(old.checkedAt||0)>record.checkedAt)){preserved++;continue;}writes[key]={...record,lookupSource:'pi',piBatchId:saved.batchId};imported++;}
   if(Object.keys(writes).length)await store.set(writes);
  }
  const lastImport={at:Date.now(),imported,preserved,review:validated.reviews.length,complete:validated.complete};
  const owner=(await store.get('piLocationOwner')).piLocationOwner;await store.set({piLocationHandoff:{...saved,lastImport},piLocationOwner:{...owner,lastImport}});
  // Ownership stays with Pi after import, including a completed batch. Explicit
  // release requires stopping the Pi first and prevents stale files losing work.
  await piLocationReviewRecords(validated.records);await piLocationFollowers(validated.records,saved.viewer);await ensureAccountQueueAlarm();return lastImport;
 }
 throw Error('Unknown Pi location action.');
}

async function piLocationReviewRecords(records){
 if(typeof reviewLocations!=='function'||typeof LOCATIONS==='undefined')return;
 const store=chrome.storage.local,config=await store.get({locationAliases:{},locationCustom:[]});LOCATIONS.configure(config);const groups=new Map();
 for(const record of records)for(const value of reviewLocations(record)){const key='unmapped:'+encodeURIComponent(locationKey(value.label)||'(missing)');let row=groups.get(key);if(!row){row={label:value.label,kind:value.label?'unmapped':'missing',firstSeen:Date.now(),accountIds:new Set(),variants:new Set()};groups.set(key,row);}row.accountIds.add(record.userId);if(value.raw)row.variants.add(value.raw);}
 const keys=[...groups.keys()];for(let offset=0;offset<keys.length;offset+=100){const part=keys.slice(offset,offset+100),existing=await store.get(part),writes={};for(const key of part){const row=groups.get(key),old=existing[key];writes[key]={...(old||{label:row.label,kind:row.kind,firstSeen:row.firstSeen}),lastSeen:Date.now(),accountIds:[...new Set([...(old?.accountIds||[]),...row.accountIds])],variants:[...new Set([...(old?.variants||[]),...row.variants])]};}await store.set(writes);}
}

async function piLocationFollowers(records,viewer){
 if(typeof accountFollowerStats!=='function'||typeof ensureFollowerEnrichmentAlarm!=='function')return;
 const store=chrome.storage.local;if(!(await store.get({enabled:false})).enabled)return;let added=false;
 for(let offset=0;offset<records.length;offset+=100){const part=records.slice(offset,offset+100),facts=await store.get(part.flatMap(row=>['profileStats:'+row.userId,'pendingFollower:'+row.userId,'followerFailure:'+row.userId,'accountAvailability:'+row.userId,'allow:'+viewer+':'+row.userId,'pendingAccount:'+viewer+':'+row.userId])),writes={};
  for(const record of part){const id=record.userId,job=facts['pendingAccount:'+viewer+':'+id],key='pendingFollower:'+id,previous=facts[key],failure=facts['followerFailure:'+id];if(!job||facts['allow:'+viewer+':'+id]||facts['accountAvailability:'+id]||accountFollowerStats(facts,id).followersCount!==null||failure?.handle?.toLowerCase()===record.handle.toLowerCase())continue;if(!previous||previous.viewer!==viewer||previous.handle!==record.handle)writes[key]={...previous,userId:id,viewer,origin:['https://x.com','https://twitter.com'].includes(job.origin)?job.origin:'https://x.com',handle:record.handle,enqueuedAt:previous?.enqueuedAt||Date.now(),state:'queued'};}
  if(Object.keys(writes).length){await store.set(writes);added=true;}
 }
 if(added)await ensureFollowerEnrichmentAlarm();
}
