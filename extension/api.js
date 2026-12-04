// X's internal web endpoints are undocumented and may change.
globalThis.X_API = (() => {
 // Shared X web-client application token, not a user's login credential.
 const bearer='Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
 const defaultQuery='zUnx-DLN9dkwOkNhTLySjg';
 async function request(origin,path,csrf,body,options={}){
  await checkRateLimit();
  const response=await fetch(origin+path,{method:body?'POST':'GET',credentials:'include',redirect:'error',signal:AbortSignal.timeout(15000),headers:{authorization:bearer,'x-csrf-token':csrf,'x-twitter-auth-type':'OAuth2Session','x-twitter-active-user':'yes',...(body?{'content-type':'application/x-www-form-urlencoded'}:{})},...(body?{body:body.toString()}:{})});
  if(!response.ok){if(response.status===429){await scheduleRateLimit(response);const error=Error('X returned HTTP 429');error.pause=true;error.rateLimited=true;throw error;}const e=new Error(`X returned HTTP ${response.status}`);e.pause=[429,401,403,404].includes(response.status);throw e;}
  if(options.followerProfile&&response.ok){
   const remaining=Number(response.headers?.get?.('x-rate-limit-remaining')),limit=Number(response.headers?.get?.('x-rate-limit-limit')),reset=Number(response.headers?.get?.('x-rate-limit-reset'))*1000;
   if(Number.isFinite(reset)&&reset>Date.now()&&limit>0&&Number.isInteger(remaining)&&remaining>=0&&remaining<=Math.max(2,Math.ceil(limit*.2))){const settings=await chrome.storage.local.get({nextRequestAt:0});await chrome.storage.local.set({nextRequestAt:Math.max(settings.nextRequestAt||0,reset+5000)});}
  }
  const data=await response.json();
  if(data.errors?.length){
   const first=data.errors[0],rawCode=String(first.code??first.extensions?.code??'unknown'),code=/^[A-Za-z0-9_.-]{1,60}$/.test(rawCode)?rawCode:'unknown';
   let detail=typeof first.message==='string'?first.message.replace(/[\x00-\x1F\x7F]/g,' ').replace(/\s+/g,' ').trim():'';
   if(csrf?.length>=8)detail=detail.split(csrf).join('[redacted]');
   detail=detail.split(bearer).join('[redacted]').replace(/Bearer\s+[^\s]+/gi,'Bearer [redacted]').slice(0,240);
   const e=new Error('X returned an API error ('+code+')'+(detail?': '+detail:'.'));e.pause=true;throw e;
  }
  return data;
 }
 async function lookup(origin,handle,csrf,queryId,expectedId){
  const params=new URLSearchParams({variables:JSON.stringify({screenName:handle})});
  const data=await request(origin,`/i/api/graphql/${queryId||defaultQuery}/AboutAccountQuery?${params}`,csrf);
  const user=data?.data?.user_result_by_screen_name?.result;
  if(!user)throw new Error('Unexpected AboutAccount response; no user result.');
  if(typeof user.rest_id!=='string'||user.rest_id!==expectedId)throw new Error('Account ID missing or changed: location rejected.');
  const followers=user.public_metrics?.followers_count??user.legacy?.followers_count??user.followers_count??user.relationship_counts?.followers_count??user.relationship_counts?.followers;
  if(typeof followers==='number'&&Number.isSafeInteger(followers)&&followers>=0&&globalThis.queueFollowerObservations){try{await queueFollowerObservations([{userId:user.rest_id,followersCount:followers}]);}catch{}}
  const label=user.about_profile?.account_based_in;
  if(label!=null&&typeof label!=='string')throw Error('Unexpected location value; lookup rejected.');
  const source=user.about_profile?.source;
  if(source!=null&&typeof source!=='string')throw Error('Unexpected Connected via value; lookup rejected.');
  return {status:typeof label==='string'&&label.trim()?'known':'missing',label:typeof label==='string'?label.trim():'',connectedVia:typeof source==='string'?source.trim():'',locationDataVersion:2,userId:/^\d+$/.test(user.rest_id||'')?user.rest_id:null};
 }
 async function mute(origin,userId,csrf){
  const relationship=await request(origin,'/i/api/1.1/friendships/show.json?'+new URLSearchParams({target_id:userId}),csrf);
  const already=relationship?.relationship?.source?.muting;
  if(typeof already!=='boolean')throw new Error('X did not confirm the existing mute state.');
  if(already)return {source:'legacy'};
  const data=await request(origin,'/i/api/1.1/mutes/users/create.json',csrf,new URLSearchParams({user_id:userId}));
  const responseId=typeof data.id_str==='string'?data.id_str:typeof data.id==='string'?data.id:'';
  if(responseId&&responseId!==userId)throw Error('X returned a different account ID in the mute response.');
  if(responseId===userId&&data.muting===true)return {source:'tool',verification:'mute-response'};
  // Some successful write responses omit user fields. Verify the requested
  // target's state independently instead of trusting HTTP 200 or guessing.
  const verified=await request(origin,'/i/api/1.1/friendships/show.json?'+new URLSearchParams({target_id:userId}),csrf);
  const state=verified?.relationship?.source?.muting;
  if(state===true)return {source:'tool',verification:'follow-up-state'};
  throw Error('X accepted the mute request, but follow-up verification reports muting='+String(state)+'. Resume queue to check again; the location lookup is still cached.');
 }
 async function unmute(origin,userId,csrf){
  const data=await request(origin,'/i/api/1.1/mutes/users/destroy.json',csrf,new URLSearchParams({user_id:userId}));
  if(data.id_str&&data.id_str!==userId)throw Error('X returned a different account ID.');
  const verified=await request(origin,'/i/api/1.1/friendships/show.json?'+new URLSearchParams({target_id:userId}),csrf);
  if(verified?.relationship?.source?.muting!==false)throw Error('X did not confirm the unmute. Your local exception is saved; try Unmute again.');
  return {ok:true};
 }
 async function muteState(origin,userId,csrf){
  const data=await request(origin,'/i/api/1.1/friendships/show.json?'+new URLSearchParams({target_id:userId}),csrf);
  const state=data?.relationship?.source?.muting;if(typeof state!=='boolean')throw Error('X did not confirm the current mute state.');return state;
 }
 async function listMutes(origin,csrf,cursor='-1'){
  const data=await request(origin,'/i/api/1.1/mutes/users/list.json?'+new URLSearchParams({cursor,count:'200',skip_status:'true',include_user_entities:'false'}),csrf);
  if(!Array.isArray(data.users)||typeof data.next_cursor_str!=='string')throw Error('Unexpected muted-account list response.');
  const users=data.users.map(u=>{
   if(typeof u.id_str!=='string'||!/^\d+$/.test(u.id_str))throw Error('Muted account has no safe numeric ID.');
   return {userId:u.id_str,handle:typeof u.screen_name==='string'?u.screen_name:'',name:typeof u.name==='string'?u.name:''};
  });
  const metrics=data.users.filter(u=>typeof u.followers_count==='number'&&Number.isSafeInteger(u.followers_count)&&u.followers_count>=0).map(u=>({userId:u.id_str,followersCount:u.followers_count}));
  if(metrics.length&&globalThis.queueFollowerObservations){try{await queueFollowerObservations(metrics);}catch{}}
  return {users,cursor:data.next_cursor_str};
 }
 async function followerProfile(handle,csrf,expectedId){
  if(typeof expectedId!=='string'||!/^\d{1,25}$/.test(expectedId)||typeof handle!=='string'||!/^[A-Za-z0-9_]{1,15}$/.test(handle))throw Error('A valid account ID and handle are required.');
  const variables={screenName:handle,withIdentity:true,__relay_internal__pv__xclientsfeaturesappviewercansendmoneyrelayprovider:false,__relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider:true};
  const data=await request('https://api.x.com','/graphql/Vs4wvILQLHuuofaxvQV6cA/UserByScreenName?'+new URLSearchParams({variables:JSON.stringify(variables)}),csrf,undefined,{followerProfile:true});
  const stack=[data],seen=new Set(),counts=new Set();let matched=false,budget=10000;
  while(stack.length&&budget-->0){const item=stack.pop();if(!item||typeof item!=='object'||seen.has(item))continue;seen.add(item);
   if(item.rest_id===expectedId){if(item.id_str&&item.id_str!==expectedId)throw Error('Profile contains conflicting account IDs.');matched=true;const n=item.relationship_counts?.followers??item.legacy?.followers_count??item.public_metrics?.followers_count??item.followers_count;if(typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)counts.add(n);}
   for(const value of Object.values(item))if(value&&typeof value==='object')stack.push(value);
  }
  if(stack.length||!matched)throw Error('Could not verify this profile against the account ID. Its handle may have changed or the account may be unavailable.');
  if(counts.size!==1)throw Error('X did not return a usable, unambiguous follower count.');
  return {userId:expectedId,followersCount:[...counts][0]};
 }
 return {lookup,mute,unmute,muteState,listMutes,followerProfile,defaultQuery};
})();
