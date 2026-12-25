// Read identities from the user objects attached to rendered X components.
// Never infer a numeric user ID from a tweet ID or a profile URL.
(() => {
 const learned=new Map(),sentMetrics=new Map(),sentTypes=new Map(),metricAttempts=new Map();let metricCandidates=new Map();let searchCache=new WeakMap(),discoverBrowse=false;
 window.addEventListener?.('message',event=>{if(event.source===window&&event.origin===location.origin&&event.data?.source==='xlc-followers-request'){for(const [userId,government]of sentTypes)window.postMessage({source:'xlc-account-type-v1',userId,government},location.origin);for(const [userId,followersCount]of sentMetrics)window.postMessage({source:'xlc-account-metrics-v1',userId,followersCount},location.origin);return;}if(event.source===window&&event.origin===location.origin&&event.data?.source==='xlc-feature-settings'&&typeof event.data.discoverBrowse==='boolean'){if(discoverBrowse===event.data.discoverBrowse)return;discoverBrowse=event.data.discoverBrowse;try{scan();}catch{}}});
 // Relay fragment references encode a typed object ID, not a tweet ID.
 function referenceUserId(value){
  if(typeof value!=='string'||value.length>80||!/^[A-Za-z0-9+/]+={0,2}$/.test(value)||typeof atob!=='function')return;
  try{return atob(value).match(/^User:(\d{1,25})$/)?.[1];}catch{return;}
 }
 function userIdentity(item){
  const handle=item.core?.screen_name||item.legacy?.screen_name||item.legacy?.core?.screen_name||item.screen_name;
  const referenceId=referenceUserId(item.__id);
  const userId=item.rest_id||item.id_str||referenceId;
  if(typeof handle!=='string'||!/^[A-Za-z0-9_]{1,15}$/.test(handle)||typeof userId!=='string'||!/^\d{1,25}$/.test(userId))return;
  if(item.rest_id&&item.id_str&&item.rest_id!==item.id_str)return;
  if(referenceId&&referenceId!==userId)return;
  return {handle:handle.toLowerCase(),userId};
 }
 function collectMetrics(item,bucket){
  if(globalThis.xflushxLightweight)return;
  const identity=userIdentity(item),reference=referenceUserId(item.__id);
  const userId=identity?.userId||reference||(item.__typename==='User'&&typeof item.rest_id==='string'&&/^\d{1,25}$/.test(item.rest_id)?item.rest_id:null);
  if(!userId||item.rest_id&&item.rest_id!==userId||item.id_str&&item.id_str!==userId)return;
  const rawTypes=[item.verification?.verified_type,item.legacy?.verified_type,item.verified_type].filter(v=>typeof v==='string').map(v=>v.trim().toLowerCase());
  if(rawTypes.length&&rawTypes.every(v=>['government','business','blue','none'].includes(v))){bucket.types??=new Map();if(!bucket.types.has(userId))bucket.types.set(userId,new Set());for(const type of rawTypes)bucket.types.get(userId).add(type==='government');}
  const values=[item.public_metrics?.followers_count,item.legacy?.followers_count,item.followers_count,item.relationship_counts?.followers_count,item.relationship_counts?.followers].filter(v=>v!==undefined&&v!==null);
  if(!values.length||values.some(v=>typeof v!=='number'||!Number.isSafeInteger(v)||v<0)||new Set(values).size!==1)return;
  if(!bucket.has(userId))bucket.set(userId,new Set());bucket.get(userId).add(values[0]);
 }
 function publishMetrics(bucket){for(const [userId,flags]of bucket.types||[]){if(flags.size!==1)continue;const government=[...flags][0];if(sentTypes.get(userId)===government)continue;sentTypes.set(userId,government);window.postMessage({source:'xlc-account-type-v1',userId,government},location.origin);}for(const [userId,counts]of bucket){if(counts.size!==1)continue;const followersCount=[...counts][0];if(sentMetrics.get(userId)===followersCount)continue;sentMetrics.set(userId,followersCount);window.postMessage({source:'xlc-account-metrics-v1',userId,followersCount},location.origin);}}
 function publish(handle,userId){window.postMessage({source:'xlc-identity-v1',handle,userId},location.origin);}
 function learnResponse(data){
  const stack=[data],seen=new Set(),bindings=new Map(),metrics=new Map();let budget=100000;
  while(stack.length&&budget-->0){
   const item=stack.pop();if(!item||typeof item!=='object'||seen.has(item))continue;seen.add(item);
   collectMetrics(item,metrics);const identity=userIdentity(item);
   if(identity){const {handle:name,userId}=identity;if(!bindings.has(name))bindings.set(name,new Set());bindings.get(name).add(userId);}
   for(const child of Object.values(item))if(child&&typeof child==='object')stack.push(child);
  }
  publishMetrics(metrics);
  for(const [handle,ids]of bindings)if(ids.size===1){const id=[...ids][0];learned.set(handle,id);publish(handle,id);}
 }
 function discoveryRecipe(value){try{const u=new URL(value,location.href),m=u.pathname.match(/^(?:\/i\/api)?\/graphql\/([-_A-Za-z0-9]{5,100})\/(UserTweets|UserOriginalsTimeline|TweetDetail)$/);if(!m)return;const recipe={origin:u.origin,path:u.pathname,queryId:m[1],operation:m[2],variables:JSON.parse(u.searchParams.get('variables')||'null'),features:JSON.parse(u.searchParams.get('features')||'{}'),fieldToggles:JSON.parse(u.searchParams.get('fieldToggles')||'{}')};window.postMessage({source:'xlc-discovery-query-v1',recipe},location.origin);}catch{}}
 function graphRequest(value){try{const u=new URL(value,location.href);return (u.origin===location.origin&&u.pathname.startsWith('/i/api/graphql/')||u.origin==='https://api.x.com'&&u.pathname.startsWith('/graphql/'));}catch{return false;}}
 // Observe only responses X already requested. No extra identity lookup,
 // request/header modification, credential capture, or stored response bodies.
 if(typeof window.fetch==='function'){
  const original=window.fetch;
  window.fetch=function(...args){
   discoveryRecipe(typeof args[0]==='string'?args[0]:args[0] instanceof URL?args[0].href:args[0]?.url);
   const pending=Reflect.apply(original,this,args);
   if(graphRequest(typeof args[0]==='string'?args[0]:args[0] instanceof URL?args[0].href:args[0]?.url))pending.then(response=>{
    if(response.ok)response.clone().json().then(learnResponse).catch(()=>{});
   }).catch(()=>{});
   return pending;
  };
 }
 if(typeof XMLHttpRequest!=='undefined'){
  const open=XMLHttpRequest.prototype.open,send=XMLHttpRequest.prototype.send,urls=new WeakMap();
  XMLHttpRequest.prototype.open=function(method,url,...rest){urls.set(this,url);discoveryRecipe(url);return Reflect.apply(open,this,[method,url,...rest]);};
  XMLHttpRequest.prototype.send=function(...args){
   if(graphRequest(urls.get(this)))this.addEventListener('load',()=>{try{if(this.status>=200&&this.status<300)learnResponse(this.responseType==='json'?this.response:JSON.parse(this.responseText));}catch{}},{once:true});
   return Reflect.apply(send,this,args);
  };
 }
 function findIds(value,handle){
  const cacheable=value&&typeof value==='object',cached=cacheable&&searchCache.get(value)?.get(handle);if(cached)return cached;
  const ids=new Set(),seen=new Set(),stack=[value];let budget=1200;
  while(stack.length&&budget-->0){
   const item=stack.pop();if(!item||typeof item!=='object'||seen.has(item))continue;seen.add(item);
   collectMetrics(item,metricCandidates);const identity=userIdentity(item);
   if(identity?.handle===handle)ids.add(identity.userId);
   for(const [key,child]of Object.entries(item))if(!['_owner','__fragmentOwner','return','child','sibling','stateNode'].includes(key)&&child&&typeof child==='object')stack.push(child);
  }
  if(cacheable){if(!searchCache.has(value))searchCache.set(value,new Map());searchCache.get(value).set(handle,ids);}
  return ids;
 }
 function elementIds(element,handle){
  const ids=new Set();
  const key=Object.keys(element).find(k=>k.startsWith('__reactFiber$'));
  let fiber=key&&element[key];
  for(let depth=0;fiber&&depth<30;depth++,fiber=fiber.return)for(const id of findIds(fiber.memoizedProps,handle))ids.add(id);
  for(let node=element,depth=0;node&&depth<12;node=node.parentElement,depth++){
   const props=Object.keys(node).find(k=>k.startsWith('__reactProps$'));
   if(props)for(const id of findIds(node[props],handle))ids.add(id);
   if(node.matches?.('article,[data-testid="UserCell"]'))break;
  }
  return ids;
 }
 function scan(){
  if(document.hidden)return;
  searchCache=new WeakMap();metricCandidates=new Map();const scannedHandles=new Set();
  const profile=location.pathname?.match(/^\/([A-Za-z0-9_]{1,15})(?:\/(?:about|with_replies|media|highlights|articles))?\/?$/)?.[1]?.toLowerCase();
  if(profile&&learned.has(profile))publish(profile,learned.get(profile));
  else if(profile){
   const ids=new Set();
   // A profile heading is often plain text. Inspect its already-loaded user
   // props even if no self-profile anchor or observable fetch exists.
   for(const node of document.querySelectorAll('[data-testid="UserName"],[data-testid="User-Name"]')){
    if(node.getClientRects&&!node.getClientRects().length)continue;
    for(const id of elementIds(node,profile))ids.add(id);
   }
   if(ids.size===1){const id=[...ids][0];learned.set(profile,id);publish(profile,id);}
  }
  const selector='[data-testid="User-Name"] a[href], [data-testid="UserName"] a[href], [data-testid="UserCell"] a[href], article a[href], [data-testid="UserAvatar-Container"] a[href]'+(discoverBrowse&&/^\/(?:search\/?|i\/lists\/\d+(?:\/(?:members|followers))?\/?)$/.test(location.pathname||'')?', main a[href]':'');
  for(const link of document.querySelectorAll(selector)){
   const url=new URL(link.href,location.href),match=url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/?$/);
   if(url.origin!==location.origin||!match||!link.getClientRects().length)continue;
   const handle=match[1].toLowerCase();if(scannedHandles.has(handle))continue;let node=link;const ids=new Set();
   if(learned.has(handle)){scannedHandles.add(handle);const id=learned.get(handle);publish(handle,id);if(!sentMetrics.has(id)&&link.textContent?.trim()&&Date.now()-(metricAttempts.get(handle)||0)>30000){metricAttempts.set(handle,Date.now());elementIds(link,handle);}continue;}
   const initialFiberKey=Object.keys(link).find(k=>k.startsWith('__reactFiber$'));
   let fiber=initialFiberKey&&link[initialFiberKey];
   for(let depth=0;fiber&&depth<25;depth++,fiber=fiber.return){
    for(const id of findIds(fiber.memoizedProps,handle))ids.add(id);
   }
   for(let depth=0;node&&depth<12;depth++,node=node.parentElement){
    const propsKey=Object.keys(node).find(k=>k.startsWith('__reactProps$'));
    const fiberKey=Object.keys(node).find(k=>k.startsWith('__reactFiber$'));
    for(const props of [propsKey&&node[propsKey],fiberKey&&node[fiberKey]?.memoizedProps])for(const id of findIds(props,handle))ids.add(id);
    if(node.matches('article,[data-testid="UserCell"]'))break;
   }
   if(ids.size===1){scannedHandles.add(handle);publish(handle,[...ids][0]);}
  }
  for(const row of globalThis.xflushxPlainQuoteHeaders?.()||[]){const {handle,handleNode}=row;if(scannedHandles.has(handle))continue;if(handleNode.getClientRects&&!handleNode.getClientRects().length)continue;const ids=learned.has(handle)?new Set([learned.get(handle)]):elementIds(handleNode,handle);if(ids.size===1){const id=[...ids][0];scannedHandles.add(handle);publish(handle,id);}}
  publishMetrics(metricCandidates);
 }
 document.addEventListener?.('visibilitychange',()=>{if(!document.hidden){try{scan();}catch{}}});
 setInterval(()=>{try{scan();}catch{}},1500);
})();
