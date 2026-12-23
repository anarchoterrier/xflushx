// SPDX-License-Identifier: GPL-3.0-only
(() => {
 const openGroups=new Set();
 const make=(tag,text,className)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(className)e.className=className;return e;};
 globalThis.renderCacheGroups=data=>{
  const container=document.getElementById('cacheGroups');if(!container)return;
  const picker=document.getElementById('muteViewer');
  const viewers=new Set(Object.keys(data).map(k=>k.match(/^mute:(\d+):/ )?.[1]).filter(Boolean));
  const viewer=picker?.value||data.lastMuteViewer||(viewers.size===1?[...viewers][0]:'');
  const snapshot=data['muteSnapshot:'+viewer],listed=new Set((snapshot?.users||[]).map(u=>u.userId));
  function isMuted(r){
   const log=data[`mute:${viewer}:${r.userId}`];
   if(snapshot&&snapshot.completedAt>=(log?.time||0))return listed.has(r.userId);
   return log?.status==='muted'&&!(log.lastSeenUnmutedAt>log.time);
  }
  const model=createLocationModel();model.configure(data);
  const attentionResults=new Map();
  function computeAttentionRule(r){
   if(data['accountAvailability:'+r.userId]||!viewer||r.userId===viewer||isMuted(r)||data['allow:'+viewer+':'+r.userId])return null;
   if(data.muteLocationWarning===true&&r.locationAccurate===false&&['known','missing'].includes(r.status))return 'Location accuracy warning';
   if(r.status==='missing'&&data.missingLocationAction==='mute')return 'No location returned';
   for(const field of recordLocations(r)){
    if(field.field==='Connected via'&&data.matchConnectedVia===false)continue;
    const actual=model.resolve(field.label);if(!actual)continue;
    for(const rule of data.rules||[]){const target=model.resolve(rule.label);if(target&&(actual.id===target.id||rule.includeCountries&&model.descendants(target.id).some(n=>n.id===actual.id)))return target.label;}
   }
   return null;
  }
  function attentionRule(r){if(!attentionResults.has(r.userId))attentionResults.set(r.userId,computeAttentionRule(r));return attentionResults.get(r.userId);}
  const query=document.getElementById('cacheSearch')?.value||'';
  const search=globalThis.searchCachedAccounts?.(data,query),allowed=search?new Set(search.matches.map(r=>r.userId)):null;
  const groups=new Map();
  for(const [key,r]of Object.entries(data)){
   if(!key.startsWith('accountId:')||(allowed&&!allowed.has(r.userId)))continue;
   const type=data['accountType:'+r.userId];const label=(r.status==='missing'&&type?.userId===r.userId&&type.government===true?'No location returned · government / gray check':r.label)||(['failed','interrupted'].includes(r.status)?'Lookup failed / incomplete':'No location returned');
   if(!groups.has(label))groups.set(label,[]);groups.get(label).push(r);
  }
  document.getElementById('cacheScope').textContent='Account based in → Connected via → Accounts · red, struck-through handles are muted per the latest record or sync'+(viewer?' for account '+viewer:'. No signed-in-account mute records selected.')+(viewer?'.':'')+' Amber rows match current rules but have no confirmed mute or explicit allow exception.';
  container.replaceChildren();
  const attentionTotal=[...groups.values()].flat().filter(attentionRule).length;
  const attentionSummary=document.getElementById('cacheAttentionSummary');if(attentionSummary){attentionSummary.hidden=!attentionTotal;attentionSummary.textContent=attentionTotal+' account'+(attentionTotal===1?'':'s')+' need attention: current rules match, no mute is confirmed, and no Always allowed exception exists.'+(!data.enabled?' Automatic muting is currently off.':' Use Re-check rules to queue another evaluation.');}
  for(const [label,records]of [...groups].sort(([a],[b])=>a.localeCompare(b))){
   const details=make('details',undefined,'cache-group');details.open=!!query||openGroups.has(label);
   details.ontoggle=()=>{if(query)return;const changed=details.open!==openGroups.has(label);details.open?openGroups.add(label):openGroups.delete(label);if(changed)renderCacheGroups(data);};
   const count=records.filter(isMuted).length,summary=make('summary');summary.append(make('span',label),make('span',`${records.length} account${records.length===1?'':'s'}${count?' · '+count+' muted':''}`,'cache-count'));const attention=records.filter(attentionRule).length;if(attention)summary.append(make('span',attention+' need attention','cache-attention-count'));details.append(summary);
   if(!details.open){container.append(details);continue;}
   const connections=new Map();
   for(const r of records){const via=r.connectedVia||(r.locationDataVersion===2?'Not provided by X':'Not yet checked');if(!connections.has(via))connections.set(via,[]);connections.get(via).push(r);}
   for(const [connection,users]of [...connections].sort(([a],[b])=>a.localeCompare(b))){
    const key=JSON.stringify([label,connection]),branch=make('details',undefined,'cache-connection');branch.open=!!query||openGroups.has(key);
    branch.ontoggle=()=>{if(query)return;const changed=branch.open!==openGroups.has(key);branch.open?openGroups.add(key):openGroups.delete(key);if(changed)renderCacheGroups(data);};
    const mutedCount=users.filter(isMuted).length,heading=make('summary');heading.append(make('span','Connected via: '+connection),make('span',users.length+' accounts'+(mutedCount?' · '+mutedCount+' muted':''),'cache-count'));const attention=users.filter(attentionRule).length;if(attention)heading.append(make('span',attention+' need attention','cache-attention-count'));branch.append(heading);
   if(!branch.open){details.append(branch);continue;}
   const list=make('div',undefined,'cache-users');
   for(const r of users.sort((a,b)=>(a.handle||a.userId).localeCompare(b.handle||b.userId))){
    const attention=attentionRule(r);
    const muted=isMuted(r),log=data[`mute:${viewer}:${r.userId}`],row=make('div',undefined,'cache-row'+(muted?' cache-muted':attention?' cache-attention':''));
    const name=make('button',r.handle?'@'+r.handle:r.userId,'cache-handle');name.setAttribute('aria-label','Inspect '+(r.handle||r.userId));name.onclick=()=>{const search=document.getElementById('cacheSearch');search.value=r.userId;search.oninput?.();};
    const exception=data[`allow:${viewer}:${r.userId}`],unmuted=log?.status==='unmuted'||log?.lastSeenUnmutedAt>log?.time;
    const availability=data['accountAvailability:'+r.userId];const status=availability?availability.label+(muted?' · last known muted':' · mute not confirmed'):muted?'Muted':exception?.status==='unmuted'?'Unmuted · always allowed':exception?'Always allowed · unmute not confirmed':unmuted?'Unmuted':log?.status==='failed'?'Mute failed':log?.status==='interrupted'?'Mute interrupted':r.status==='failed'?'Lookup failed':r.status==='interrupted'?'Lookup interrupted':'No confirmed mute';
    const pending=data['pendingAccount:'+viewer+':'+r.userId],rechecking=!!(pending?.recheckAt||pending?.retryLookupAt);
    row.append(name,make('span',attention?'Needs attention · '+(pending?'queued':'mute not confirmed'):rechecking?(pending?.retryLookupAt?'Location retry queued':'Queued for rule re-check'):status,'cache-state'));
    if(attention)row.setAttribute('aria-label','Needs attention: matches '+attention+'; mute not confirmed');
    const recheck=make('button',rechecking?'Queued':r.status==='failed'?'Retry lookup':'Re-check rules','cache-recheck');recheck.disabled=!viewer||rechecking;recheck.setAttribute('aria-label',(r.status==='failed'?'Retry location lookup for ':'Re-check mute rules for ')+(r.handle||r.userId));
    recheck.onclick=async()=>{recheck.disabled=true;const note=make('small','Checking rules…','cache-recheck-note');row.append(note);try{const result=await chrome.runtime.sendMessage(r.status==='failed'?{type:'retry-failed-lookups',viewer,userIds:[r.userId]}:{type:'recheck-cached-account',viewer,userId:r.userId});if(!result||result.error)throw Error(result?.error||'No response from the extension.');note.textContent=result.message;if(result.queued){recheck.textContent='Queued';}else recheck.disabled=false;}catch(error){note.textContent=error.message;recheck.disabled=false;}};row.append(recheck);
    const error=availability?availability.reason:exception?(exception.status==='failed'?exception.error:''):unmuted?r.error:log?.error||r.error;
    if(!muted&&error)row.append(make('small',error,'cache-error'));
    list.append(row);
   }
   branch.append(list);details.append(branch);
   }
   container.append(details);
  }
  if(!groups.size)container.append(make('p',query?'No cached accounts match this search.':'No accounts cached yet.'));
 };
 chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&Object.keys(changes).some(k=>k.startsWith('accountType:')||k.startsWith('accountAvailability:')||k.startsWith('pendingAccount:')||k.startsWith('allow:')||k.startsWith('mute:')||k.startsWith('muteSnapshot:')||['lastMuteViewer','rules','enabled','locationAliases','locationCustom','missingLocationAction','muteLocationWarning','matchConnectedVia'].includes(k)))globalThis.scheduleCacheRefresh?.();});
 document.getElementById('muteViewer')?.addEventListener('change',()=>globalThis.scheduleCacheRefresh?.());
})();
