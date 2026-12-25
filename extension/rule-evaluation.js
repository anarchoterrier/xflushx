// Compact viewer/account decisions; locations remain independently cached.
function evaluationPolicySignature(data){return JSON.stringify([data.rules||[],Object.entries(data.locationAliases||{}).sort((a,b)=>a[0].localeCompare(b[0])),data.locationCustom||[],data.matchConnectedVia!==false,data.missingLocationAction||'allow',data.muteLocationWarning===true]);}
async function evaluationPolicy(data){
 const signature=evaluationPolicySignature(data);if(data.ruleEvaluationPolicy?.signature===signature&&data.ruleEvaluationPolicy.token)return data.ruleEvaluationPolicy;
 const token=globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);const policy={signature,token,version:(data.ruleEvaluationPolicy?.version||0)+1};await chrome.storage.local.set({ruleEvaluationPolicy:policy});data.ruleEvaluationPolicy=policy;return policy;
}
function evaluationFacts(data,viewer,id){const record=data['accountId:'+id],mute=data['mute:'+viewer+':'+id];return JSON.stringify([record?[record.userId,record.status,record.label||'',record.connectedVia||'',record.locationDataVersion||0,typeof record.locationAccurate==='boolean'?record.locationAccurate:null]:null,data['accountAvailability:'+id]?.checkedAt||0,!!data['allow:'+viewer+':'+id],mute?[mute.status,mute.time||0,mute.lastSeenUnmutedAt||0,mute.rateLimited===true]:null]);}
function explicitEvaluationRetry(data,viewer,id,job,stamp){
 const record=data['accountId:'+id],mute=data['mute:'+viewer+':'+id];
 return !!(job?.recheckAt>(stamp?.recheckAt||0)&&job.recheckAt>(mute?.time||0)||job?.retryLookupAt>Math.max(stamp?.retryLookupAt||0,record?.checkedAt||0)||mute&&['failed','interrupted'].includes(mute.status)&&data.retryFailedMutesAt>(stamp?.retryFailedMutesAt||0)&&data.retryFailedMutesAt>(mute.time||0));
}
function evaluationIsCurrent(data,viewer,id,job,policy){if(['rate-limited','server-busy'].includes(data['accountId:'+id]?.status))return false;const stamp=data['ruleEvaluation:'+viewer+':'+id];return !!stamp&&stamp.policyVersion===policy.version&&stamp.policyToken===policy.token&&stamp.facts===evaluationFacts(data,viewer,id)&&!explicitEvaluationRetry(data,viewer,id,job,stamp);}
function evaluationStamp(data,viewer,id,policy,outcome){return {policyVersion:policy.version,policyToken:policy.token,facts:evaluationFacts(data,viewer,id),outcome,evaluatedAt:Date.now(),retryFailedMutesAt:data.retryFailedMutesAt||0,recheckAt:data['pendingAccount:'+viewer+':'+id]?.recheckAt||0,retryLookupAt:data['pendingAccount:'+viewer+':'+id]?.retryLookupAt||0};}
async function rememberEvaluation(data,viewer,id,policy,outcome){const key='ruleEvaluation:'+viewer+':'+id,stamp=evaluationStamp(data,viewer,id,policy,outcome);await chrome.storage.local.set({[key]:stamp});data[key]=stamp;}
function localCachedDecision(data,viewer,id,job,configuredModel){
 if(data['allow:'+viewer+':'+id])return 'Always allowed';
 const record=data['accountId:'+id];if(!record)return null;
 const stamp=data['ruleEvaluation:'+viewer+':'+id];if(explicitEvaluationRetry(data,viewer,id,job,stamp))return null;
 if(data['accountAvailability:'+id])return 'Account unavailable';
 if(id===viewer)return 'Own account';
 if(['server-busy','rate-limited'].includes(record.status))return null;
 if(!['known','missing'].includes(record.status))return 'Lookup outcome cached';
 const model=configuredModel||createLocationModel();if(!configuredModel)model.configure(data);
 const matches=recordLocations(record).some(value=>(value.field!=='Connected via'||data.matchConnectedVia!==false)&&(data.rules||[]).some(rule=>{const actual=model.resolve(value.label),target=model.resolve(rule.label);return actual&&target&&(actual.id===target.id||rule.includeCountries&&model.descendants(target.id).some(n=>n.id===actual.id));}));
 if(!matches&&!(data.muteLocationWarning===true&&record.locationAccurate===false)&&!(record.status==='missing'&&data.missingLocationAction==='mute'))return 'No rule matches';
 const previous=data['mute:'+viewer+':'+id];
 if(previous?.status==='muted')return 'Already muted';
 if(previous&&previous.status!=='unavailable'&&previous.status!=='server-busy'&&!previous.rateLimited&&!(data.retryFailedMutesAt>(previous.time||0)))return 'Prior attempt recorded';
 return null;
}
async function settleCachedAccountQueue(data){
 const policy=await evaluationPolicy(data),model=createLocationModel();model.configure(data);let removed=0,updates={},keys=[];
 async function flush(){if(!keys.length)return;if(Object.keys(updates).length)await chrome.storage.local.set(updates);await chrome.storage.local.remove(keys);Object.assign(data,updates);for(const key of keys)delete data[key];removed+=keys.length;updates={};keys=[];}
 for(const [key,job]of Object.entries(data)){if(!key.startsWith('pendingAccount:')||!job?.viewer||!job.userId)continue;
  const current=evaluationIsCurrent(data,job.viewer,job.userId,job,policy),decision=current?null:localCachedDecision(data,job.viewer,job.userId,job,model);
  if(current||decision){if(!current)updates['ruleEvaluation:'+job.viewer+':'+job.userId]=evaluationStamp(data,job.viewer,job.userId,policy,decision);keys.push(key);if(keys.length>=100)await flush();}
 }
 await flush();return removed;
}
