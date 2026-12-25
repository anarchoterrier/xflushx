// SPDX-License-Identifier: GPL-3.0-only
// Read pending-work state without copying unrelated cache/history values.
async function readWorkerQueueState(purpose='accounts'){
 if(typeof chrome.storage.local.getKeys!=='function')return chrome.storage.local.get(null);
 const keys=await chrome.storage.local.getKeys(),available=new Set(keys),selected=new Set(),ids=new Set();
 const settings={piProcessingOwner:null,piLocationOwner:null,enabled:false,pauseReason:'',rateLimitUntil:0,nextRequestAt:0,locationNextRequestAt:0,muteNextRequestAt:0,followerNextRequestAt:0,followerEnrichmentPause:'',rules:[],locationAliases:{},locationCustom:[],matchConnectedVia:true,missingLocationAction:'allow',muteLocationWarning:false,ruleEvaluationPolicy:null,retryFailedMutesAt:0};
 for(const key of keys)if(key.startsWith('pendingAccount:')){selected.add(key);const [,viewer,id]=key.split(':');ids.add(id);if(purpose==='accounts')for(const prefix of ['mute','allow','ruleEvaluation'])selected.add(prefix+':'+viewer+':'+id);}
 for(const id of ids)for(const prefix of ['accountId','accountAvailability'])selected.add(prefix+':'+id);
 if(purpose==='schedule')for(const key of keys)if(/^(pendingFollower|replyDiscovery|replyDiscoveryTask|replyDiscoveryPacing|replyDiscoveryQuota|replyDiscoveryQuery):/.test(key))selected.add(key);
 const defaults={...settings};for(const key of selected)if(available.has(key))defaults[key]=null;
 return chrome.storage.local.get(defaults);
}
