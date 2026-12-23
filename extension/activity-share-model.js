// Completed outcomes among unique accounts recently encountered or evaluated.
globalThis.activityInvestigationMetrics=function(data,viewer,now=Date.now()){
 const times=new Map(),add=(id,t)=>{if(id===viewer||!Number.isFinite(t)||t<=now-86400000||t>now)return;times.set(id,Math.max(times.get(id)||0,t));};
 for(const [key,value]of Object.entries(data)){const m=key.match(/^(encounter|ruleEvaluation|pendingAccount):(\d+):(\d+)$/);if(!m||m[2]!==viewer)continue;for(const t of m[1]==='encounter'?[value.lastSeenAt,value.firstSeen]:m[1]==='ruleEvaluation'?[value.evaluatedAt]:[value.enqueuedAt])add(m[3],t);}
 const model=createLocationModel();model.configure(data);const snapshot=data['muteSnapshot:'+viewer],listed=new Set((snapshot?.users||[]).map(u=>u.userId));let muted=0,notMuted=0,pending=0,failed=0;
 for(const id of times.keys()){const log=data['mute:'+viewer+':'+id],r=data['accountId:'+id],stamp=data['ruleEvaluation:'+viewer+':'+id];const isMuted=snapshot&&snapshot.completedAt>=Math.max(log?.time||0,log?.lastSeenUnmutedAt||0)?listed.has(id):log?.status==='muted'&&!(log.lastSeenUnmutedAt>log.time);
  if(isMuted){muted++;continue;}if(data['allow:'+viewer+':'+id]){notMuted++;continue;}if(data['pendingAccount:'+viewer+':'+id]){pending++;continue;}if(data['accountAvailability:'+id]){failed++;continue;}const failure=['failed','interrupted','unavailable'].includes(log?.status)||['failed','interrupted'].includes(r?.status);
  if(['known','missing'].includes(r?.status)){const matches=data.muteLocationWarning===true&&r.locationAccurate===false||r.status==='missing'&&data.missingLocationAction==='mute'||recordLocations(r).some(f=>(f.field!=='Connected via'||data.matchConnectedVia!==false)&&(data.rules||[]).some(rule=>{const a=model.resolve(f.label),target=model.resolve(rule.label);return a&&target&&(a.id===target.id||rule.includeCountries&&model.descendants(target.id).some(c=>c.id===a.id));}));if(!matches)notMuted++;else if(failure)failed++;else pending++;}
  else if(['Always allowed','No rule matches'].includes(stamp?.outcome))notMuted++;else if(failure)failed++;else pending++;
 }
 const resolved=muted+notMuted;return {total:resolved,encountered:times.size,muted,notMuted,pending,failed,resolved,mutedPercent:resolved?muted/resolved*100:0,notMutedPercent:resolved?notMuted/resolved*100:0};
};
// Public aggregate-only sharing. No handles, viewer IDs or private settings.
globalThis.activityShareMetrics=function(data,viewer,now=Date.now()){
 const model=createLocationModel();model.configure(data);const snapshot=data['muteSnapshot:'+viewer],listed=new Set((snapshot?.users||[]).map(u=>u.userId));const recent=new Map(),lifetime=new Map(),countries=new Map(),regions=new Map();let total=0,allTimeTotal=0,unlocated=0;
 function add(map,label,kind){const key=kind+':'+label,row=map.get(key)||{label,kind,count:0};row.count++;map.set(key,row);}
 for(const [key,log]of Object.entries(data)){const match=key.match(/^mute:(\d+):(\d+)$/);if(!match||match[1]!==viewer||log.source!=='tool'||log.status!=='muted'||log.lastSeenUnmutedAt>log.time||Number.isFinite(log.time)&&log.time>now)continue;
  if(snapshot&&snapshot.completedAt>=Math.max(log.time||0,log.lastSeenUnmutedAt||0)&&!listed.has(match[2]))continue;
  const cache=data['accountId:'+match[2]],raw=log.label||(['known','missing'].includes(cache?.status)?cache.label:'')||'',node=model.resolve(raw),kind=node?.type==='country'?'country':node?'region':'unknown',label=node?(kind==='region'?'Region: ':'')+node.label:'Unmapped / not provided';
  allTimeTotal++;add(lifetime,label,kind);
  if(!Number.isFinite(log.time)||log.time<=now-86400000)continue;
  total++;add(recent,label,kind);if(!node){unlocated++;continue;}const map=kind==='country'?countries:regions;map.set(node.label,(map.get(node.label)||0)+1);
 }
 const rank=map=>[...map.values()].sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label)),legacy=map=>[...map].map(([label,count])=>({label,count})).sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label));const countryRows=legacy(countries),regionRows=legacy(regions);
 return {investigated:activityInvestigationMetrics(data,viewer,now),now,start:now-86400000,total,allTimeTotal,locations:rank(recent),allTimeLocations:rank(lifetime),countryTotal:countryRows.reduce((n,r)=>n+r.count,0),regionTotal:regionRows.reduce((n,r)=>n+r.count,0),unlocated,countries:countryRows,regions:regionRows};
};
globalThis.activityShareTable=(rows,total)=>{const shown=rows.slice(0,8).map(r=>({...r,share:total?r.count/total*100:0})),shownCount=shown.reduce((n,r)=>n+r.count,0);return {rows:shown,total,shownCount,otherCount:Math.max(0,total-shownCount)};};
globalThis.activitySharePercent=n=>n>0&&n<.1?'<0.1%':new Intl.NumberFormat('en-US',{maximumFractionDigits:1}).format(n)+'%';
globalThis.activityShareText=stats=>'Have you cleaned your X feed today? 🧹\n\nxflushx recorded '+stats.total.toLocaleString('en-US')+' tool mute'+(stats.total===1?'':'s')+' for my account in the last 24 hours, using the location preferences I chose.\n\nA messy feed is optional.\nhttps://github.com/anarchoterrier/xflushx';
globalThis.activityShareRows=(rows,limit=5)=>rows.length<=limit?rows:[...rows.slice(0,limit),{label:'Other locations',count:rows.slice(limit).reduce((n,r)=>n+r.count,0)}];
