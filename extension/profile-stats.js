// Public account metrics, keyed only by permanent numeric account ID.
globalThis.followerCount=value=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null;
globalThis.accountFollowerStats=function(data,userId){const stats=data['profileStats:'+userId],count=stats?.userId===userId?followerCount(stats.followersCount):null;return {followersCount:count,followersObservedAt:count!==null&&Number.isFinite(stats.observedAt)&&stats.observedAt>0?stats.observedAt:null};};
globalThis.reviewFollowerRows=function(rows,sort='name',minimum=0){
 const floor=Number(minimum)||0,filtered=rows.filter(r=>floor<=0||r.followersCount!==null&&r.followersCount>=floor);
 return filtered.slice().sort((a,b)=>{if(sort!=='name'){const x=a.followersCount,y=b.followersCount;if(x===null&&y!==null)return 1;if(y===null&&x!==null)return -1;if(x!==null&&y!==null&&x!==y)return sort==='followers-asc'?x-y:y-x;}return (a.handle||a.userId).localeCompare(b.handle||b.userId)||a.userId.localeCompare(b.userId);});
};
(() => {
 let writes=Promise.resolve();
 globalThis.queueFollowerObservations=function(accounts,options={}){
  if(!Array.isArray(accounts)||accounts.length>200||accounts.some(r=>!r||typeof r!=='object'||typeof r.userId!=='string'||!/^\d{1,25}$/.test(r.userId)||followerCount(r.followersCount)===null))return Promise.reject(Error('Invalid follower observations.'));
  const rows=accounts.map(r=>({userId:r.userId,followersCount:r.followersCount}));
  writes=writes.catch(()=>{}).then(async()=>{const keys=rows.map(r=>'profileStats:'+r.userId),previous=await chrome.storage.local.get(keys),updates={},now=Date.now();for(const row of rows){const key='profileStats:'+row.userId,old=previous[key];if(!options.force&&old?.followersCount===row.followersCount&&old.observedAt<=now&&now-old.observedAt<3600000)continue;updates[key]={userId:row.userId,followersCount:row.followersCount,observedAt:now};}if(Object.keys(updates).length)await chrome.storage.local.set(updates);return {stored:Object.keys(updates).length};});return writes;
 };
})();

globalThis.renderFollowerCell=function(cell,stats,context){
 cell.replaceChildren?.();cell.className='follower-cell';cell.textContent=stats.followersCount===null?'Unknown':stats.followersCount.toLocaleString();
 if(stats.followersObservedAt){const note=document.createElement('small');note.textContent='Observed '+new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric'}).format(new Date(stats.followersObservedAt));cell.append(note);}
 if(context?.userId&&context.viewer){const button=document.createElement('button'),status=document.createElement('small');button.type='button';button.className='follower-refresh';button.textContent='Refresh count';button.setAttribute('aria-label','Refresh follower count for '+(context.handle?'@'+context.handle:context.userId));status.setAttribute('role','status');
 button.onclick=async()=>{if(button.disabled)return;button.disabled=true;status.textContent='Checking…';try{const result=await chrome.runtime.sendMessage({type:'refresh-follower-count',viewer:context.viewer,userId:context.userId,handle:context.handle});if(!result||result.error)throw Error(result?.error||'No response from the extension.');renderFollowerCell(cell,result,context);}catch(error){status.textContent=error.message;button.disabled=false;}};cell.append(button,status);}
};

// Only explicit verification types establish government status; absent data is unknown.
globalThis.governmentAccountType=item=>{const types=[item.verification?.verified_type,item.legacy?.verified_type,item.verified_type].filter(v=>typeof v==='string').map(v=>v.trim().toLowerCase());if(!types.length||types.some(v=>!['government','business','blue','none'].includes(v)))return null;const flags=types.map(v=>v==='government');return new Set(flags).size===1?flags[0]:null;};
(()=>{let writes=Promise.resolve();globalThis.queueAccountTypeObservations=rows=>{if(!Array.isArray(rows)||rows.length>200||rows.some(r=>!r||typeof r.userId!=='string'||!/^\d{1,25}$/.test(r.userId)||typeof r.government!=='boolean'))return Promise.reject(Error('Invalid account types.'));const copy=rows.map(({userId,government})=>({userId,government}));return writes=writes.catch(()=>{}).then(async()=>{const old=await chrome.storage.local.get(copy.map(r=>'accountType:'+r.userId)),updates={},now=Date.now();for(const r of copy){const key='accountType:'+r.userId;if(old[key]?.government===r.government)continue;updates[key]={...r,observedAt:now};}if(Object.keys(updates).length)await chrome.storage.local.set(updates);return {stored:Object.keys(updates).length};});};})();

// Confirmed tool credit is distinct from older and uncertain records.
globalThis.matchesMuteOrigin=(origin,filter)=>!filter||filter==='all'||filter==='tool'&&(origin==='Tool'||origin==='Tool — verified')||filter==='older'&&(origin==='Older tool record'||origin==='Tool — older record')||filter==='other'&&!['Tool','Tool — verified','Older tool record','Tool — older record'].includes(origin);
