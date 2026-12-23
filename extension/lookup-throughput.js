// SPDX-License-Identifier: GPL-3.0-only
// Count only completed network lookups; cache reuse and discovery are excluded.
async function recordLookupCompletion(viewer,status,now=Date.now()){
 const key='lookupThroughput:'+viewer,data=await chrome.storage.local.get({[key]:null,locationRequestStartedAt:0}),previous=data[key]||{startedAt:now},minute=Math.floor(now/60000);
 const buckets=(previous.buckets||[]).filter(bucket=>bucket.minute>minute-120&&bucket.minute<=minute),bucket=buckets.find(item=>item.minute===minute)||{minute,completed:0,failed:0,rateLimited:0};
 if(!buckets.includes(bucket))buckets.push(bucket);const successful=['known','missing'].includes(status);const outcome=successful?'completed':status==='server-busy'?'serverBusy':status==='rate-limited'?'rateLimited':'failed';bucket[outcome]=(bucket[outcome]||0)+1;
 await chrome.storage.local.set({[key]:{...previous,buckets,lastResponseAt:now,lastRequestStartedAt:data.locationRequestStartedAt||null,lastRequestDurationMs:data.locationRequestStartedAt?Math.max(0,now-data.locationRequestStartedAt):null,...(successful?{lastCompletedAt:now}:{})}});
}
