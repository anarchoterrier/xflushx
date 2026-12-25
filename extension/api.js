// X's internal web endpoints are undocumented and may change.
globalThis.X_API = (() => {
 // Shared X web-client application token, not a user's login credential.
 const bearer='Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
 const defaultQuery='zUnx-DLN9dkwOkNhTLySjg';
 async function request(origin,path,csrf,body,options={}){
  const execution=await globalThis.chrome?.storage?.local?.get?.('executionMode');
  if(execution?.executionMode?.mode==='hybrid')throw Error('Processing belongs to your Pi companion. Use its dashboard for account actions.');
  await checkRateLimit();
  const response=await fetch(origin+path,{method:body?'POST':'GET',credentials:'include',redirect:'error',signal:AbortSignal.timeout(15000),headers:{authorization:bearer,'x-csrf-token':csrf,'x-twitter-auth-type':'OAuth2Session','x-twitter-active-user':'yes',...(body?{'content-type':'application/x-www-form-urlencoded'}:{})},...(body?{body:body.toString()}:{})});
  if(!response.ok){if(response.status===503){await scheduleServerBusy(response);const error=Error('X temporarily over capacity (HTTP 503); automatic retry scheduled.');error.serverBusy=true;throw error;}if(response.status===429){await scheduleRateLimit(response);if(options.locationLookup)await recordLocationRateLimit(response);const error=Error('X returned HTTP 429');error.pause=true;error.rateLimited=true;throw error;}const route=path.split('?')[0],operation=route.includes('/graphql/')?route.split('/').filter(Boolean).pop():route.replace(/^\/i\/api\/1\.1\//,'');const e=new Error(`X returned HTTP ${response.status} · ${operation}`);e.status=response.status;e.pause=[429,401,403,404].includes(response.status);throw e;}
  if(options.followerProfile&&typeof applyFollowerLookupPacing==='function')await applyFollowerLookupPacing(response);
  if(options.locationLookup&&typeof applyLocationLookupPacing==='function')await applyLocationLookupPacing(response);
  const data=await response.json();
  if(data.errors?.length){
   const first=data.errors[0],rawCode=String(first.code??first.extensions?.code??'unknown'),code=/^[A-Za-z0-9_.-]{1,60}$/.test(rawCode)?rawCode:'unknown';
   let detail=typeof first.message==='string'?first.message.replace(/[\x00-\x1F\x7F]/g,' ').replace(/\s+/g,' ').trim():'';
   if(csrf?.length>=8)detail=detail.split(csrf).join('[redacted]');
   detail=detail.split(bearer).join('[redacted]').replace(/Bearer\s+[^\s]+/gi,'Bearer [redacted]').slice(0,240);
   const e=new Error('X returned an API error ('+code+')'+(detail?': '+detail:'.'));if(/\bOverCapacity\b/i.test(detail)){await scheduleServerBusy(response);e.serverBusy=true;throw e;}e.accountUnavailable=options.replyDiscovery&&['50','63','144','179'].includes(code);e.pause=!e.accountUnavailable;if(options.replyDiscovery&&['88','RateLimitExceeded','RATE_LIMIT_EXCEEDED'].includes(code)){await scheduleRateLimit(response);e.rateLimited=true;}throw e;
  }
  if(options.replyDiscovery){const get=name=>response.headers?.get?.(name),remaining=get('x-rate-limit-remaining'),limit=get('x-rate-limit-limit'),reset=get('x-rate-limit-reset');const quota=[remaining,limit,reset].every(value=>value!==null&&value!==undefined&&/^\d+$/.test(String(value)))&&Number.isSafeInteger(Number(remaining))&&Number(limit)>0&&Number(remaining)<=Number(limit)&&Number.isSafeInteger(Number(reset)*1000)?{remaining:Number(remaining),limit:Number(limit),reset:Number(reset)*1000}:null;return {data,quota};}
  return data;
 }
 async function observeResponseFollowers(data,expectedIds){
  if(!globalThis.queueFollowerObservations&&!globalThis.queueAccountTypeObservations)return;
  const expected=new Set(Array.isArray(expectedIds)?expectedIds:[expectedIds]),stack=[data],seen=new Set(),counts=new Map(),types=new Map(),invalid=new Set();let budget=10000;
  while(stack.length&&budget-->0){const item=stack.pop();if(!item||typeof item!=='object'||seen.has(item))continue;seen.add(item);
   const id=item.rest_id||item.id_str;if(typeof id==='string'&&expected.has(id)){
    const government=globalThis.governmentAccountType?.(item);if(typeof government==='boolean'){if(types.has(id)&&types.get(id)!==government)invalid.add(id);types.set(id,government);}
    const values=[item.public_metrics?.followers_count,item.legacy?.followers_count,item.followers_count,item.relationship_counts?.followers_count,item.relationship_counts?.followers].filter(v=>v!==undefined&&v!==null);
    if(item.rest_id&&item.id_str&&item.rest_id!==item.id_str)invalid.add(id);
    if(values.length){if(values.some(n=>typeof n!=='number'||!Number.isSafeInteger(n)||n<0)||new Set(values).size!==1)invalid.add(id);else {if(counts.has(id)&&counts.get(id)!==values[0])invalid.add(id);counts.set(id,values[0]);}}
   }
   for(const value of Object.values(item))if(value&&typeof value==='object')stack.push(value);
  }
  if(stack.length)return;const rows=[...expected].filter(id=>counts.has(id)&&!invalid.has(id)).map(userId=>({userId,followersCount:counts.get(userId)}));
  if(rows.length){try{await queueFollowerObservations(rows);}catch{}}
  const typeRows=[...types].filter(([id])=>!invalid.has(id)).map(([userId,government])=>({userId,government}));if(typeRows.length)try{await queueAccountTypeObservations(typeRows);}catch{}
 }
 async function lookup(origin,handle,csrf,queryId,expectedId){
  const params=new URLSearchParams({variables:JSON.stringify({screenName:handle})});
  const data=await request(origin,`/i/api/graphql/${queryId||defaultQuery}/AboutAccountQuery?${params}`,csrf,undefined,{locationLookup:true});
  const user=data?.data?.user_result_by_screen_name?.result;
  if(!user)throw new Error('Unexpected AboutAccount response; no user result.');
  if(typeof user.rest_id!=='string'||user.rest_id!==expectedId)throw new Error('Account ID missing or changed: location rejected.');
  await observeResponseFollowers(user,expectedId);
  const label=user.about_profile?.account_based_in;
  if(label!=null&&typeof label!=='string')throw Error('Unexpected location value; lookup rejected.');
  const source=user.about_profile?.source;
  if(source!=null&&typeof source!=='string')throw Error('Unexpected Connected via value; lookup rejected.');
  const accuracy=user.about_profile?.location_accurate;
  return {...(typeof accuracy==='boolean'?{locationAccurate:accuracy}:{}),status:typeof label==='string'&&label.trim()?'known':'missing',label:typeof label==='string'?label.trim():'',connectedVia:typeof source==='string'?source.trim():'',locationDataVersion:2,userId:/^\d+$/.test(user.rest_id||'')?user.rest_id:null};
 }
 async function mute(origin,userId,csrf,handle){
  const already=await muteState(origin,userId,csrf,handle);
  if(already)return {source:'legacy'};
  let data;try{data=await request(origin,'/i/api/1.1/mutes/users/create.json',csrf,new URLSearchParams({user_id:userId}));}
  catch(error){if(error.status!==404)throw error;try{await profileMuteState(userId,csrf,handle);}catch(check){if(check.accountUnavailable||check.pause||check.rateLimited)throw check;}throw error;}
  const responseId=typeof data.id_str==='string'?data.id_str:typeof data.id==='string'?data.id:'';
  if(responseId&&responseId!==userId)throw Error('X returned a different account ID in the mute response.');
  await observeResponseFollowers(data,userId);
  if(responseId===userId&&data.muting===true)return {source:'tool',verification:'mute-response'};
  const state=await muteState(origin,userId,csrf,handle);
  if(state===true)return {source:'tool',verification:'follow-up-state'};
  throw Error('X accepted the mute request, but follow-up verification reports muting='+String(state)+'. Resume queue to check again; the location lookup is still cached.');
 }
 async function unmute(origin,userId,csrf,handle){
  let data;try{data=await request(origin,'/i/api/1.1/mutes/users/destroy.json',csrf,new URLSearchParams({user_id:userId}));}
  catch(error){if(error.status!==404)throw error;try{const state=await profileMuteState(userId,csrf,handle);if(state===false)return {ok:true,verification:'already-unmuted-profile'};}catch(check){if(check.accountUnavailable||check.pause||check.rateLimited)throw check;}throw error;}
  if(data.id_str&&data.id_str!==userId)throw Error('X returned a different account ID.');
  await observeResponseFollowers(data,userId);
  if(await muteState(origin,userId,csrf,handle)!==false)throw Error('X did not confirm the unmute. Your local exception is saved; try Unmute again.');
  return {ok:true};
 }
 async function profileMuteState(userId,csrf,handle){
  if(!/^[A-Za-z0-9_]{1,15}$/.test(handle||'')){const stored=await globalThis.chrome?.storage?.local?.get?.('accountId:'+userId);handle=stored?.['accountId:'+userId]?.handle;}
  if(!/^[A-Za-z0-9_]{1,15}$/.test(handle||''))throw Error('Mute-state endpoint unavailable and no current handle is cached. Visit this account on X first.');
  const data=await profileResponse(handle,csrf,userId),stack=[data],seen=new Set(),states=new Set();let matched=false,budget=10000;
  while(stack.length&&budget-->0){const item=stack.pop();if(!item||typeof item!=='object'||seen.has(item))continue;seen.add(item);
   if(item.rest_id===userId){if(item.id_str&&item.id_str!==userId)throw Error('Profile contains conflicting account IDs.');matched=true;for(const value of [item.relationship_perspectives?.muting,item.muting])if(value!==undefined){if(typeof value!=='boolean')throw Error('X returned an invalid mute state.');states.add(value);}}
   for(const value of Object.values(item))if(value&&typeof value==='object')stack.push(value);
  }
  if(stack.length||!matched)throw Error('Could not verify the mute-state profile against the requested numeric account ID.');
  if(states.size!==1)throw Error('X did not return an unambiguous current mute state.');
  await observeResponseFollowers(data,userId);return [...states][0];
 }
 async function muteState(origin,userId,csrf,handle){
  if(typeof userId!=='string'||!/^\d{1,25}$/.test(userId))throw Error('Invalid mute-state account ID.');
  const setting=await globalThis.chrome?.storage?.local?.get?.({muteStateTransport:'legacy'});
  if(setting?.muteStateTransport==='profile')return profileMuteState(userId,csrf,handle);
  try{const data=await request(origin,'/i/api/1.1/friendships/show.json?'+new URLSearchParams({target_id:userId}),csrf);const state=data?.relationship?.source?.muting;if(typeof state!=='boolean')throw Error('X did not confirm the current mute state.');await observeResponseFollowers(data,userId);return state;}
  catch(error){if(error.status!==404)throw error;const state=await profileMuteState(userId,csrf,handle);await globalThis.chrome?.storage?.local?.set?.({muteStateTransport:'profile'});return state;}
 }
 async function listMutes(origin,csrf,cursor='-1'){
  const data=await request(origin,'/i/api/1.1/mutes/users/list.json?'+new URLSearchParams({cursor,count:'200',skip_status:'true',include_user_entities:'false'}),csrf);
  if(!Array.isArray(data.users)||typeof data.next_cursor_str!=='string')throw Error('Unexpected muted-account list response.');
  const users=data.users.map(u=>{
   if(typeof u.id_str!=='string'||!/^\d+$/.test(u.id_str))throw Error('Muted account has no safe numeric ID.');
   return {userId:u.id_str,handle:typeof u.screen_name==='string'?u.screen_name:'',name:typeof u.name==='string'?u.name:''};
  });
  await observeResponseFollowers(data.users,users.map(user=>user.userId));
  return {users,cursor:data.next_cursor_str};
 }
 function verifyProfileIdentity(data,expectedId){
  const stack=[data],seen=new Set();let matched=false,budget=10000;
  while(stack.length&&budget-->0){const item=stack.pop();if(!item||typeof item!=='object'||seen.has(item))continue;seen.add(item);if(item.rest_id===expectedId&&(!item.id_str||item.id_str===expectedId))matched=true;for(const value of Object.values(item))if(value&&typeof value==='object')stack.push(value);}
  if(stack.length)throw Error('Profile response exceeded the inspection limit.');if(matched)return;
  const user=data?.data?.user_result_by_screen_name?.result||data?.data?.user?.result||data?.data?.user;
  const reported=['UserUnavailable','UserTombstone'].includes(user?.__typename),reason=typeof user?.reason==='string'?user.reason.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,160):'';
  const error=Error('Could not verify this profile against the requested numeric account ID. The cached handle may have changed or the account may be unavailable.');error.accountUnavailable=true;error.availability={kind:reported?'reported-unavailable':'unverified',label:reported?'Profile unavailable'+(reason?' (X: '+reason+')':''):'Profile unavailable / handle changed',reason:reported?'X reports the cached-handle profile unavailable'+(reason?': '+reason:'')+'. This does not independently establish deletion of the cached numeric account.':error.message};throw error;
 }
 async function profileResponse(handle,csrf,expectedId){
  if(typeof expectedId!=='string'||!/^\d{1,25}$/.test(expectedId)||typeof handle!=='string'||!/^[A-Za-z0-9_]{1,15}$/.test(handle))throw Error('A valid account ID and handle are required.');
  const variables={screenName:handle,withIdentity:true,__relay_internal__pv__xclientsfeaturesappviewercansendmoneyrelayprovider:false,__relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider:true};
  const data=await request('https://api.x.com','/graphql/Vs4wvILQLHuuofaxvQV6cA/UserByScreenName?'+new URLSearchParams({variables:JSON.stringify(variables)}),csrf,undefined,{followerProfile:true});
  verifyProfileIdentity(data,expectedId);if(typeof clearAccountUnavailable==='function')await clearAccountUnavailable(expectedId);return data;
 }
 async function followerProfile(handle,csrf,expectedId){
  const data=await profileResponse(handle,csrf,expectedId);
  const stack=[data],seen=new Set(),counts=new Set();let matched=false,budget=10000;
  while(stack.length&&budget-->0){const item=stack.pop();if(!item||typeof item!=='object'||seen.has(item))continue;seen.add(item);
   if(item.rest_id===expectedId){if(item.id_str&&item.id_str!==expectedId)throw Error('Profile contains conflicting account IDs.');matched=true;const n=item.relationship_counts?.followers??item.legacy?.followers_count??item.public_metrics?.followers_count??item.followers_count;if(typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)counts.add(n);}
   for(const value of Object.values(item))if(value&&typeof value==='object')stack.push(value);
  }
  if(stack.length||!matched)throw Error('Could not verify this profile against the account ID. Its handle may have changed or the account may be unavailable.');
  if(counts.size!==1)throw Error('X did not return a usable, unambiguous follower count.');
  return {userId:expectedId,followersCount:[...counts][0]};
 }
 async function discoveryPage(recipe,variables,csrf){const safe=replyDiscoveryRecipe(recipe);if(!safe)throw Error('Invalid discovery request template.');const params=new URLSearchParams({variables:JSON.stringify(variables)});if(Object.keys(safe.features).length)params.set('features',JSON.stringify(safe.features));if(Object.keys(safe.fieldToggles).length)params.set('fieldToggles',JSON.stringify(safe.fieldToggles));return request(safe.origin,safe.path+'?'+params,csrf,undefined,{replyDiscovery:true});}
 return {lookup,mute,unmute,muteState,listMutes,followerProfile,defaultQuery,discoveryPage};
})();
