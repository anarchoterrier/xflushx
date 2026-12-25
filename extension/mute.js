(() => {
 const identities=new Map(),encountered=new Map(),queue=[],queued=new Set(),detections=new Map(),delivery=new Map();let running=false,enabled=false,discoverBrowse=false,hybrid=false;
 let scanScheduled=false,stopped=false,scanTimer,pumpTimer;
 function invalidContext(error){return /Extension context invalidated/i.test(String(error?.message||error));}
 function stopInvalidated(){if(stopped)return;stopped=true;enabled=false;queue.length=0;queued.clear();detections.clear();if(typeof clearInterval==='function'){clearInterval(scanTimer);clearInterval(pumpTimer);}observer.disconnect?.();
  if(typeof document.createElement!=='function'||document.getElementById?.('xflushx-refresh-required'))return;const notice=document.createElement('div'),text=document.createElement('span'),button=document.createElement('button');notice.id='xflushx-refresh-required';notice.setAttribute('role','status');notice.style.cssText='position:fixed;bottom:16px;left:16px;z-index:2147483647;display:flex;align-items:center;gap:12px;max-width:min(520px,calc(100vw - 32px));padding:12px 16px;border:1px solid #6b8f86;border-radius:12px;background:#1c302c;color:#fff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 20px #0004;';text.textContent='xflushx was reloaded. Refresh this X tab to resume account discovery.';button.type='button';button.textContent='Refresh tab';button.style.cssText='flex-shrink:0;padding:7px 10px;border:1px solid #abc8bf;border-radius:7px;color:inherit;background:transparent;font:inherit;cursor:pointer;';button.onclick=()=>location.reload();notice.append(text,button);(document.body||document.documentElement)?.append(notice);
 }
 async function sendBackground(message){try{return await chrome.runtime.sendMessage(message);}catch(error){if(invalidContext(error))stopInvalidated();throw error;}}
 function scheduleScan(){if(stopped)return;if(typeof setTimeout!=='function'){scan();return;}if(scanScheduled)return;scanScheduled=true;setTimeout(()=>{scanScheduled=false;scan();},30);}
 function enqueue(userId,detection){if(stopped)return;if(detection&&(!detections.has(userId)||detection.kind==='detection'))detections.set(userId,detection);if(!queued.has(userId)){queued.add(userId);queue.push(userId);}}
 function detection(source,node){const article=node?.closest?.('article');const post=article?.querySelector?.('a[href*="/status/"]');let postPath;try{postPath=new URL(post.href,location.origin).pathname;}catch{}return {kind:'detection',source,detectedAt:Date.now(),pagePath:location.pathname||'/',...(postPath?{postPath}:{})};}
 window.addEventListener('message',event=>{
  if(stopped)return;
  if(event.source===window&&event.origin===location.origin&&event.data?.source==='xlc-discovery-query-v1'){const recipe=globalThis.replyDiscoveryRecipe?.(event.data.recipe);if(recipe)sendBackground({type:'observe-discovery-query',recipe}).catch(()=>{});return;}

  if(event.source!==window||event.origin!==location.origin||event.data?.source!=='xlc-identity-v1')return;
  const {handle,userId}=event.data;
  if(typeof handle!=='string'||!/^[a-zA-Z0-9_]{1,15}$/.test(handle)||typeof userId!=='string'||!/^\d{1,25}$/.test(userId))return;
  const changed=identities.get(handle.toLowerCase())!==userId;
  identities.set(handle.toLowerCase(),userId);
  // Profile headings are often plain text, without a self-link to observe.
  const profile=location.pathname?.match(/^\/([A-Za-z0-9_]{1,15})(?:\/(?:about|with_replies|media|highlights|articles))?\/?$/)?.[1]?.toLowerCase();
  if(enabled&&profile===handle.toLowerCase()&&!encountered.has(userId)){
   encountered.set(userId,handle.toLowerCase());enqueue(userId,detection('profile-heading'));
  }
  if(changed)scheduleScan();
 });
 const observer=new IntersectionObserver(entries=>{
  if(stopped)return;
  for(const entry of entries){if(!entry.isIntersecting)continue;
   const link=entry.target;if(discoveryOnly.has(link)&&(!discoverBrowse||!discoveryPage())){observer.unobserve(link);watched.delete(link);continue;}const handle=link.dataset.xlcHandle,userId=identities.get(handle);
   if(!userId)continue;
   const first=!encountered.has(userId);encountered.set(userId,handle);
   if(enabled&&first)enqueue(userId,detection(link.dataset.xlcDetectionSource||'profile-link',link));observer.unobserve(link);
  }
 });
 const watched=new WeakMap(),discoveryOnly=new WeakSet();
 function discoveryPage(){return /^\/(?:search\/?|i\/lists\/\d+(?:\/(?:members|followers))?\/?)$/.test(location.pathname||'');}
 function scan(){
  if(document.hidden)return;
  if(!enabled)return;
  const regular=[...document.querySelectorAll('[data-testid="User-Name"] a[href], [data-testid="UserName"] a[href], [data-testid="UserCell"] a[href], article a[href], [data-testid="UserAvatar-Container"] a[href]')],links=new Set(regular);for(const link of regular)discoveryOnly.delete(link);
  if(discoverBrowse&&discoveryPage())for(const link of document.querySelectorAll('main a[href]')){links.add(link);if(!regular.includes(link))discoveryOnly.add(link);}
  for(const link of links){
   let url;try{url=new URL(link.href);}catch{continue;}
   if(url.origin!==location.origin)continue;
   const match=url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/?$/);if(!match)continue;
   const handle=match[1].toLowerCase(),identity=handle+':'+(identities.get(handle)||'');
   if(watched.get(link)===identity)continue;
   watched.set(link,identity);link.dataset.xlcHandle=handle;link.dataset.xlcDetectionSource=discoveryOnly.has(link)?'browse-discovery':link.closest?.('article')?'post-profile-link':link.closest?.('[data-testid="UserCell"]')?'account-card':'profile-link';
   const id=identities.get(handle),receipt=id&&delivery.get(id);if(id)link.dataset.xlcUserId=id;if(receipt){link.dataset.xlcDeliveryStatus=receipt.state;link.dataset.xlcDeliveryError=receipt.error;}
   // observe() alone does not emit again for an already observed element.
   // Re-arm when its handle/ID binding changes after the first intersection.
   observer.unobserve(link);observer.observe(link);
  }
  // Observe the quote card itself when its author header has no profile anchor.
  for(const {node,handle}of globalThis.xflushxQuoteAuthors?.()||[]){
   const binding=handle+':'+(identities.get(handle)||'');if(watched.get(node)===binding)continue;
   watched.set(node,binding);node.dataset.xlcHandle=handle;node.dataset.xlcDetectionSource='quote-author';
   observer.unobserve(node);observer.observe(node);
  }
 }
 function deliveryState(userId,state,error=''){
  delivery.set(userId,{state,error});const handle=encountered.get(userId);
  for(const node of document.querySelectorAll('[data-xlc-handle]'))if(node.dataset?.xlcHandle===handle){node.dataset.xlcUserId=userId;node.dataset.xlcDeliveryStatus=state;node.dataset.xlcDeliveryError=String(error).slice(0,240);}
 }
 async function pump(){
  if(running||!enabled||!queue.length)return;
  running=true;const userId=queue.shift();queued.delete(userId);const detection=detections.get(userId)||{kind:'reprocess',source:'retry'};detections.delete(userId);
  try{
   deliveryState(userId,'sending');
   const result=await sendBackground({type:'encounter',userId,handle:encountered.get(userId),detection});
   const accepted=!result?.disabled&&!result?.skipped&&(result?.queued===true||result?.cached===true||result?.evaluated===true||result?.protected===true);
   if(accepted)deliveryState(userId,result.queued?'queued':'accepted',result.error||'');
   else{deliveryState(userId,'retrying',result?.error||result?.paused||(result?.disabled?'Automatic muting is off':result?.retryAfter?'Waiting for a processing slot':'No durable acknowledgement from background worker'));enqueue(userId,detection);}
  }catch(error){deliveryState(userId,'retrying',error?.message||String(error));enqueue(userId,detection);}finally{running=false;}
 }
 try{chrome.storage.local.get({enabled:false,discoverBrowse:false,executionMode:null},s=>{if(stopped)return;hybrid=s.executionMode?.mode==='hybrid';enabled=hybrid||s.enabled;discoverBrowse=hybrid||s.discoverBrowse===true;scan();});}catch(error){if(invalidContext(error))stopInvalidated();else throw error;}
 try{chrome.storage.onChanged.addListener((changes,area)=>{
  if(stopped||area!=='local')return;
  if(changes.enabled&&!hybrid)enabled=changes.enabled.newValue===true;
  if(changes.discoverBrowse)discoverBrowse=changes.discoverBrowse.newValue===true;
  if(!hybrid&&(changes.rules||changes.enabled||changes.cacheResetAt||changes.locationAliases||changes.locationCustom||changes.muteLocationWarning||changes.missingLocationAction||changes.matchConnectedVia))for(const userId of encountered.keys())enqueue(userId,{kind:'reprocess',source:'settings-change'});
  scan();
 });}catch(error){if(invalidContext(error))stopInvalidated();else throw error;}
 if(!stopped){scanTimer=setInterval(scan,1500);pumpTimer=setInterval(pump,2000);}
})();
