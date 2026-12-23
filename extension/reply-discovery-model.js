// SPDX-License-Identifier: GPL-3.0-only
// Read-only request templates and strict, ID-bound discovery parsing.
globalThis.replyDiscoveryRecipe=function(input){
 const queryName=input?.queryName||input?.operation;
 if(!['UserTweets','UserOriginalsTimeline','TweetDetail'].includes(queryName)||!/^[-_A-Za-z0-9]{5,100}$/.test(input?.queryId||''))return null;
 const operation=queryName==='UserOriginalsTimeline'?'UserTweets':queryName;
 if(input.operation!==operation&&input.operation!==queryName)return null;
 if(!['https://x.com','https://twitter.com','https://api.x.com'].includes(input.origin))return null;
 const prefix=input.origin==='https://api.x.com'?'/graphql/':'/i/api/graphql/';
 if(input.path!==prefix+input.queryId+'/'+queryName)return null;
 const copy=value=>{if(!value||typeof value!=='object'||Array.isArray(value)||JSON.stringify(value).length>30000)return null;const out={};for(const [k,v]of Object.entries(value)){if(/cookie|authorization|csrf|password|secret|token/i.test(k)||!/^[_A-Za-z0-9]{1,160}$/.test(k))continue;if(v===null||['boolean','string','number'].includes(typeof v))out[k]=v;}return out;};
 const variables=copy(input.variables);if(!variables)return null;
 if(queryName==='UserOriginalsTimeline'?!/^[A-Za-z0-9_]{1,15}$/.test(variables.screenName||''):operation==='UserTweets'?typeof variables.userId!=='string':typeof variables.focalTweetId!=='string')return null;
 delete variables.cursor;return {operation,queryName,origin:input.origin,path:input.path,queryId:input.queryId,variables,features:copy(input.features)||{},fieldToggles:copy(input.fieldToggles)||{}};
};
globalThis.replyDiscoveryVariables=function(recipe,task,handle){
 const variables={...recipe.variables};delete variables.cursor;
 if(task.operation==='UserTweets'){
  if(recipe.queryName==='UserOriginalsTimeline'){if(!/^[A-Za-z0-9_]{1,15}$/.test(handle||''))throw Error('No current handle is available for this account timeline.');delete variables.userId;variables.screenName=handle;variables.count=20;variables.sortByMostLiked=null;}
  else {delete variables.screenName;variables.userId=task.id;variables.count=20;variables.includePromotedContent=false;}
 }else{delete variables.screenName;variables.focalTweetId=task.id;variables.includePromotedContent=false;}
 if(task.cursor)variables.cursor=task.cursor;return variables;
};
globalThis.replyDiscoveryTypedUserId=function(user){
 const ids=new Set();for(const id of [user?.rest_id,user?.id_str]){if(id===undefined)continue;if(typeof id!=='string'||!/^\d{1,25}$/.test(id))return null;ids.add(id);}
 if(typeof user?.id==='string'&&user.id.length<100&&typeof atob==='function'){try{const id=atob(user.id).match(/^User:(\d{1,25})$/)?.[1];if(id)ids.add(id);}catch{}}
 return ids.size===1?[...ids][0]:null;
};
globalThis.replyDiscoveryMuted=function(data,viewer,id){
 if(id===viewer||data['allow:'+viewer+':'+id]||data['accountAvailability:'+id])return false;
 return replyDiscoveryCurrentMute(data,viewer,id);
};
// Compare identity facts, not object serialization or mutable screen names.
globalThis.replyDiscoveryMergePost=function(previous,current){
 if(!previous)return {post:current,conflict:false};
 if(previous.conflicted)return {post:previous,conflict:false};
 const conflict=previous.postId!==current.postId||previous.userId!==current.userId||previous.parent&&current.parent&&previous.parent!==current.parent||previous.conversationId&&current.conversationId&&previous.conversationId!==current.conversationId;
 if(conflict)return {post:{postId:current.postId,conflicted:true,observed:[{userId:previous.userId,parent:previous.parent},{userId:current.userId,parent:current.parent}]},conflict:true};
 return {post:{postId:current.postId,userId:current.userId,handle:current.handle,parent:current.parent||previous.parent||null,...(current.conversationId||previous.conversationId?{conversationId:current.conversationId||previous.conversationId}:{})},conflict:false};
};
globalThis.replyDiscoveryCurrentMute=function(data,viewer,id){
 const log=data['mute:'+viewer+':'+id],snapshot=data['muteSnapshot:'+viewer];
 return snapshot&&snapshot.completedAt>=Math.max(log?.time||0,log?.confirmedAt||0,log?.stateCheckedAt||0,log?.lastSeenUnmutedAt||0)?snapshot.users.some(user=>user.userId===id):log?.status==='muted'&&!(log.lastSeenUnmutedAt>log.time);
};
globalThis.replyDiscoveryOutcomes=function(data,job){
 const totals={found:0,muted:0,alreadyMuted:0,pending:0,exceptions:0,failed:0,notMuted:0,unknown:0};if(!job)return totals;
 const prefix='replyDiscoveryAccount:'+job.viewer+':'+job.token+':';
 for(const [key,entry]of Object.entries(data)){if(!key.startsWith(prefix))continue;const id=key.slice(prefix.length);if(!/^\d{1,25}$/.test(id))continue;totals.found++;
  if(entry.alreadyMuted){totals.alreadyMuted++;continue;}
  if(!Number.isFinite(entry.foundAt)||entry.foundAt<=0){totals.unknown++;continue;}
  const log=data['mute:'+job.viewer+':'+id];
  if(log?.source==='tool'&&log.status==='muted'&&Math.max(log.time||0,log.confirmedAt||0,log.stateCheckedAt||0)>=entry.foundAt&&replyDiscoveryCurrentMute(data,job.viewer,id)){totals.muted++;continue;}
  if(id===job.viewer||data['allow:'+job.viewer+':'+id]){totals.exceptions++;continue;}
  if(data['pendingAccount:'+job.viewer+':'+id]){totals.pending++;continue;}
  if(data['accountAvailability:'+id]||['failed','interrupted','unavailable'].includes(log?.status)||['failed','interrupted'].includes(data['accountId:'+id]?.status))totals.failed++;else totals.notMuted++;
 }
 return totals;
};
globalThis.replyDiscoveryAssessment=function(data,viewer,id,configuredModel){
 const model=configuredModel||createLocationModel();if(!configuredModel)model.configure(data);const matches=record=>recordLocations(record).some(field=>(field.field!=='Connected via'||data.matchConnectedVia!==false)&&(data.rules||[]).some(rule=>{const actual=model.resolve(field.label),target=model.resolve(rule.label);return actual&&target&&(actual.id===target.id||rule.includeCountries&&model.descendants(target.id).some(node=>node.id===actual.id));}));
  const record=data['accountId:'+id];let bucket;
  if(id===viewer||data['allow:'+viewer+':'+id])bucket='exceptions';
  else if(data['accountAvailability:'+id])bucket='failed';
  else if(record?.status==='interrupted'&&data['pendingAccount:'+viewer+':'+id]||record?.status==='failed'&&data['pendingAccount:'+viewer+':'+id]?.retryLookupAt>(record.checkedAt||0))bucket='waiting';
  else if(['failed','interrupted'].includes(record?.status))bucket='failed';
  else if(!record||!['known','missing'].includes(record.status))bucket='waiting';
  else if(data.muteLocationWarning===true&&record.locationAccurate===false||matches(record))bucket='matchesMuteRule';
  else if(record.status==='missing'||!String(record.label||'').trim())bucket=data.missingLocationAction==='mute'?'noLocationMute':'noLocationAllow';
  else if(!model.resolve(record.label))bucket='unmapped';
  else bucket='noRuleMatch';
 return bucket;
};
// Historical cache coverage and current rule assessment are separate dimensions.
globalThis.replyDiscoveryMetrics=function(data,job){
 const coverage={found:0,newToCache:0,previouslyCached:0,unknown:0},labels=['matchesMuteRule','noRuleMatch','noLocationMute','noLocationAllow','exceptions','waiting','failed','unmapped'],all=Object.fromEntries(labels.map(key=>[key,0])),newAccounts={...all};
 if(!job)return {coverage,all,newAccounts,outcomes:replyDiscoveryOutcomes(data,job)};
 const model=createLocationModel();model.configure(data);
 const prefix='replyDiscoveryAccount:'+job.viewer+':'+job.token+':';
 for(const [key,entry]of Object.entries(data)){if(!key.startsWith(prefix))continue;const id=key.slice(prefix.length);if(!/^\d{1,25}$/.test(id))continue;coverage.found++;if(entry.wasCached===true)coverage.previouslyCached++;else if(entry.wasCached===false)coverage.newToCache++;else coverage.unknown++;
  const bucket=replyDiscoveryAssessment(data,job.viewer,id,model);
  all[bucket]++;if(entry.wasCached===false)newAccounts[bucket]++;
 }
 return {coverage,all,newAccounts,outcomes:replyDiscoveryOutcomes(data,job)};
};
// Structural diagnostic only: no post text, cookies, headers or response bodies.
globalThis.replyDiscoveryResponseAudit=function(payload){
 const audit={dataKeys:Object.keys(payload?.data||{}),instructions:[],entries:0,tweetObjects:0,parentFields:0,resolvedReplyParents:0,conversationFields:0,samples:[],truncated:false};const stack=[{value:payload?.data,path:'data'}],seen=new Set();let budget=20000;
 while(stack.length&&budget-->0){const {value:item,path}=stack.pop();if(!item||typeof item!=='object'||seen.has(item))continue;seen.add(item);
  if(Array.isArray(item.instructions)&&audit.instructions.length<5)audit.instructions.push({path,types:item.instructions.map(i=>i.__typename||i.type||'unknown').slice(0,20)});
  if(item.entry_id||item.entryId)audit.entries++;
  if(item.__typename==='Tweet'||item.rest_id&&item.legacy&&item.core?.user_results){audit.tweetObjects++;if(replyDiscoveryParent(item).id)audit.resolvedReplyParents++;if(typeof item.legacy?.conversation_id_str==='string')audit.conversationFields++;if(audit.samples.length<3)audit.samples.push({path,postId:typeof item.rest_id==='string'&&/^\d{1,25}$/.test(item.rest_id)?item.rest_id:null,keys:Object.keys(item).slice(0,35),legacyKeys:Object.keys(item.legacy||{}).slice(0,45),coreKeys:Object.keys(item.core||{}).slice(0,25),replyTo:item.reply_to_results?{keys:Object.keys(item.reply_to_results),resultKeys:Object.keys(item.reply_to_results.result||{}),resultType:item.reply_to_results.result?.__typename||null,parentId:replyDiscoveryParent(item).id}:null,conversationId:typeof item.legacy?.conversation_id_str==='string'&&/^\d{1,25}$/.test(item.legacy.conversation_id_str)?item.legacy.conversation_id_str:null,relationKeys:Object.keys(item).filter(key=>/reply|parent|conversation/i.test(key)).slice(0,15)});}
  for(const [key,child]of Object.entries(item)){if(/in_reply_to.*id|parent.*id/i.test(key)&&typeof child==='string'&&/^\d{1,25}$/.test(child))audit.parentFields++;if(!['quoted_status_result','retweeted_status_result','reply_to_results','reply_to_user_results','promotedMetadata','promoted_metadata'].includes(key)&&child&&typeof child==='object')stack.push({value:child,path:(path+'.'+key).slice(-200)});}
 }
 audit.truncated=!!stack.length;return audit;
};
globalThis.replyDiscoveryTweetId=function(node){
 if(!node||typeof node!=='object'||node.__typename==='User')return null;const ids=new Set();for(const id of [node.rest_id,node.id_str,node.legacy?.id_str]){if(id===undefined)continue;if(typeof id!=='string'||!/^\d{1,25}$/.test(id))return null;ids.add(id);}
 for(const field of ['id','__id'])if(typeof node[field]==='string'&&node[field].length<100&&typeof atob==='function'){try{const id=atob(node[field]).match(/^Tweet:(\d{1,25})$/)?.[1];if(id)ids.add(id);}catch{}}
 return ids.size===1?[...ids][0]:null;
};
globalThis.replyDiscoveryParent=function(item){
 const ids=new Set();const legacy=item.legacy?.in_reply_to_status_id_str;if(typeof legacy==='string'&&/^\d{1,25}$/.test(legacy))ids.add(legacy);
 const relation=item.reply_to_results;const result=relation?.result?.tweet||relation?.result||relation?.tweet||relation;
 const modern=replyDiscoveryTweetId(result);if(modern)ids.add(modern);
 return {id:ids.size===1?[...ids][0]:null,conflicted:ids.size>1};
};
globalThis.replyDiscoveryBelongs=function(relations,post,rootId){
 const seen=new Set();let at=post;for(let i=0;at&&i<200;i++){if(at.conflicted)return false;if(at.postId!==rootId&&at.conversationId===rootId)return true;if(at.parent===rootId)return true;if(!at.parent||seen.has(at.postId))return false;seen.add(at.postId);at=relations[at.parent];}return false;
};
globalThis.replyDiscoveryPage=function(payload,operation,expectedId){
 const user=payload?.data?.user?.result||payload?.data?.user_result_by_rest_id?.result||payload?.data?.user_result_by_screen_name?.result;
 if(operation==='UserTweets'&&replyDiscoveryTypedUserId(user)!==expectedId){const error=Error('Post timeline did not confirm the requested numeric account ID; the handle may have changed.');error.discoveryIdentityMismatch=true;throw error;}
 const root=operation==='UserTweets'?(user.profile_user_originals_timeline?.timeline||user.timeline_v2?.timeline||user.timeline?.timeline||user.timeline):payload?.data?.threaded_conversation_with_injections_v2;
 if(!root||!Array.isArray(root.instructions))throw Error('X returned an unsupported discovery response; no accounts were queued.');
 const focal=operation==='TweetDetail'?payload?.data?.tweet_result_by_rest_id?.result:null;if(focal&&replyDiscoveryTweetId(focal)&&replyDiscoveryTweetId(focal)!==expectedId){const error=Error('Reply response returned a different focal post ID.');error.discoveryIdentityMismatch=true;throw error;}
 const posts=new Map(),cursors=new Set(),stack=[root,...(focal&&replyDiscoveryTweetId(focal)===expectedId?[focal]:[])],seen=new Set();let budget=100000,postEntries=0;const terminated=root.instructions.some(i=>(i.__typename||i.type)==='TimelineTerminateTimeline'&&String(i.direction).toLowerCase()==='bottom');
 while(stack.length&&budget-->0){const item=stack.pop();if(!item||typeof item!=='object'||seen.has(item))continue;seen.add(item);if(item.promotedMetadata||item.promoted_metadata||String(item.entryId||'').startsWith('promoted'))continue;
  if((item.cursorType||item.cursor_type)&&/^(Bottom|ShowMore|ShowMoreThreads)$/i.test(item.cursorType||item.cursor_type)&&typeof item.value==='string'&&item.value.length<=4096)cursors.add(item.value);
  if(/^(?:tweet|profile-conversation|profile-grid)[-_]/.test(item.entry_id||item.entryId||'')||item.__typename==='Tweet'||item.item_type==='TimelineTweet'||item.itemType==='TimelineTweet')postEntries++;
  const legacy=item.legacy,author=item.core?.user_results?.result;
  if(typeof item.rest_id==='string'&&/^\d{1,25}$/.test(item.rest_id)&&legacy&&typeof author?.rest_id==='string'&&/^\d{1,25}$/.test(author.rest_id)){
   if(legacy.id_str&&legacy.id_str!==item.rest_id||legacy.user_id_str&&legacy.user_id_str!==author.rest_id||author.id_str&&author.id_str!==author.rest_id){posts.set(item.rest_id,{postId:item.rest_id,conflicted:true});continue;}
   const handle=author.core?.screen_name||author.legacy?.screen_name;
   if(/^[A-Za-z0-9_]{1,15}$/.test(handle||'')&&!(author.id_str&&author.id_str!==author.rest_id)){
    const parent=replyDiscoveryParent(item),conversation=legacy.conversation_id_str;
    const row=parent.conflicted?{postId:item.rest_id,conflicted:true}:{postId:item.rest_id,userId:author.rest_id,handle,parent:parent.id,...(typeof conversation==='string'&&/^\d{1,25}$/.test(conversation)?{conversationId:conversation}:{})};
    const merged=replyDiscoveryMergePost(posts.get(row.postId),row);posts.set(row.postId,merged.post);
   }
  }
  for(const [key,value]of Object.entries(item))if(!['quoted_status_result','retweeted_status_result','reply_to_results','reply_to_user_results','promotedMetadata','promoted_metadata'].includes(key)&&value&&typeof value==='object')stack.push(value);
 }
 if(stack.length)throw Error('Discovery response exceeded the inspection limit.');if(postEntries&&!posts.size)throw Error('X returned timeline posts in an unsupported format. Scan paused; no authors were guessed.');return {posts:[...posts.values()],cursors:terminated?[]:[...cursors]};
};

// Confirmed read-only X timeline format; cursor and handle are supplied per task.
globalThis.replyDiscoveryDefaultTimeline=()=>replyDiscoveryRecipe({"operation":"UserOriginalsTimeline","queryId":"BiAc51GbTBse9CTNo59n1w","origin":"https://api.x.com","path":"/graphql/BiAc51GbTBse9CTNo59n1w/UserOriginalsTimeline","variables":{"screenName":"example","count":20,"sortByMostLiked":null,"__relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider":true,"__relay_internal__pv__replydownvoteenabledrelayprovider":false,"__relay_internal__pv__xclientsfeaturestweetcomponentspostctapostctafetchenabledrelayprovider":true,"__relay_internal__pv__xclientsfeaturestweetcomponentsgrokanalyzepostrelayprovider":true,"__relay_internal__pv__xclientsfeaturestranslationgroktranslatedpostenabledrelayprovider":true,"__relay_internal__pv__xclientsfeaturestranslationnoteautotranslationenabledrelayprovider":true,"__relay_internal__pv__composerv2enabledrelayprovider":false,"__relay_internal__pv__xclientsfeaturestweetliveeventpostcontextliveeventpostcontextenabledrelayprovider":true,"__relay_internal__pv__xclientsfeaturestweetsportspostcontextenabledrelayprovider":true,"__relay_internal__pv__timelineuserbioautotranslationrelayprovider":true}});
// Discovery pacing is a configured target, bounded by measured operation quotas.
globalThis.replyDiscoveryPace=function(job,state={},quota,now=Date.now()){
 const trialActive=job?.speedTrialUntil>now;
 const targetMs=trialActive?Math.max(5000,state.delayMs||10000):Math.max(10000,state.delayMs||10000);
 let delayMs=targetMs,source=trialActive?'Temporary adaptive trial':'Configured 10s target';
 if(targetMs>10000)source='Backoff learned after a rate-limit response';
 if(quota&&quota.reset>now&&Number.isInteger(quota.remaining)&&quota.remaining>=0&&quota.limit>0&&quota.remaining<=quota.limit){
  const quotaDelay=quota.remaining===0?quota.reset-now+5000:Math.ceil((quota.reset-now)/quota.remaining);
  if(quotaDelay>delayMs){delayMs=quotaDelay;source='X quota headers (remaining requests / reset time)';}
 }
 return {targetMs,delayMs,source,trialActive};
};
globalThis.replyDiscoveryPacingResult=function(job,state={},rateLimited=false,now=Date.now()){
 let delayMs=Math.max(5000,state.delayMs||10000),successes=(state.successes||0)+1;
 if(rateLimited)return {...state,delayMs:Math.min(120000,Math.max(10000,delayMs)*2),successes:0,rateLimitErrors:(state.rateLimitErrors||0)+1};
 if(job?.speedTrialUntil>now&&successes>=20){delayMs=Math.max(5000,delayMs-2000);successes=0;}
 return {...state,delayMs,successes};
};

globalThis.replyDiscoverySavedTestAuthors=function(data,test){
 if(!test)return [];const model=createLocationModel();model.configure(data);const rows=new Map(),relations=test.relations||{};
 for(const post of Object.values(relations))if(!post.conflicted&&post.postId!==test.postId&&replyDiscoveryBelongs(relations,post,test.postId)){
  const existing=rows.get(post.userId);if(existing){existing.replyCount++;continue;}
  const record=data['accountId:'+post.userId];rows.set(post.userId,{userId:post.userId,handle:post.handle,postId:post.postId,parentId:post.parent||null,conversationId:post.conversationId||null,proof:post.conversationId===test.postId?'Root conversation ID':'Verified parent chain',replyCount:1,cached:!!record,label:record?.label||null,connectedVia:record?.connectedVia||null,assessment:replyDiscoveryAssessment(data,test.viewer,post.userId,model),currentlyMuted:!!replyDiscoveryCurrentMute(data,test.viewer,post.userId)});
 }return [...rows.values()].sort((a,b)=>a.handle.localeCompare(b.handle));
};

// Pause provenance is explicit; never infer a past cause from an empty error.
globalThis.replyDiscoveryPause=function(job,source,message,details={}){
 const pause={at:Date.now(),source,message,...(details.operation?{operation:details.operation}:{}),...(details.id?{id:details.id}:{})};
 return {...job,state:'paused',error:message,pause,pauseHistory:[...(job.pauseHistory||[]),pause].slice(-20)};
};

// QUOTA_BYTES remains a constant even when unlimitedStorage removes that cap.
globalThis.replyDiscoveryStorageStatus=async function(){
 let unlimited=false;
 if(chrome.permissions?.contains){try{unlimited=await chrome.permissions.contains({permissions:['unlimitedStorage']});}catch{}}
 else unlimited=chrome.runtime?.getManifest?.().permissions?.includes('unlimitedStorage')===true;
 const bytes=chrome.storage.local.getBytesInUse?await chrome.storage.local.getBytesInUse(null):null,quota=chrome.storage.local.QUOTA_BYTES||10485760;
 return {bytes,unlimited,limitBytes:unlimited?null:quota,nearLimit:!unlimited&&bytes!==null&&bytes>quota*.9};
};
