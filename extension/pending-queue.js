// Queue entries are separate from cached lookup results; identity remains ID-based.
globalThis.pendingAccountRows=function(data,query=''){
 const q=query.trim().replace(/^@/,'').toLowerCase();
 return Object.entries(data).filter(([key])=>key.startsWith('pendingAccount:')).map(([,job])=>{
  const cache=data['accountId:'+job.userId];
  let status=cache?.status==='server-busy'?'X temporarily over capacity; automatic retry scheduled':!cache?'Waiting for first lookup':cache.status==='rate-limited'?'Lookup rate-limited; will retry':cache.status==='known'||cache.status==='missing'?'Location cached; waiting for processing slot':'Waiting to process';
  if(job.retryLookupAt&&cache?.status==='failed')status='Failed lookup queued for retry';
  if(!data.enabled)status+=' · automatic muting off';
  else if(data.rateLimitUntil>Date.now())status+=' · cooldown';
  else if(data.pauseReason)status+=' · queue paused';
  const reasons={'new-detection':'New account detected','rules-changed':'Rules changed','manual-recheck':'Manual re-check','failed-lookup-retry':'Retrying failed lookup','preloaded-list':'Preloaded account list','reprocessing':'Account reprocessing','reply-discovery':'Reply discovery'};
  const reason=job.recheckAt?'Manual re-check':job.retryLookupAt?'Retrying failed lookup':reasons[job.queueReason]||(job.source==='bundled'?'Preloaded account list':'Reason not recorded');
  const detection=job.detection||data['encounter:'+job.viewer+':'+job.userId]?.lastDetection;
  const sources={'profile-heading':'Profile page','profile-link':'Profile link','post-profile-link':'Post','account-card':'Account card','browse-discovery':'Search / list page','quote-author':'Quoted post','reply-discovery':'Replies to post'};
  const detectedIn=sources[detection?.source]||'Not recorded';
  let detectedUrl;try{const u=new URL(detection?.postPath||detection?.pagePath,job.origin||'https://x.com');if(detection&&(detection.postPath||detection.pagePath)&&['https://x.com','https://twitter.com'].includes(u.origin))detectedUrl=u.origin+u.pathname;}catch{}
  return {...job,status,reason,detectedIn,detectedUrl};
 }).filter(job=>!q||(job.handle||'').toLowerCase().includes(q)||job.userId.includes(q));
};
globalThis.renderPendingAccounts=function(data,query=''){
 const body=document.getElementById('pendingAccounts'),summary=document.getElementById('pendingSummary');if(!body||!summary)return;
 const all=pendingAccountRows(data),rows=pendingAccountRows(data,query);summary.textContent='Queued accounts · '+all.length+(query?' · '+rows.length+' matching':'');body.replaceChildren();
 for(const job of rows){
  const tr=document.createElement('tr'),account=document.createElement('td'),link=document.createElement('a');link.textContent=job.handle?'@'+job.handle:job.userId;link.href='https://x.com/i/user/'+job.userId;link.target='_blank';link.rel='noopener';account.append(link);
  const id=document.createElement('small');id.textContent='ID '+job.userId;account.append(id);
  const state=document.createElement('td');state.textContent=job.status;
  const reason=document.createElement('td');reason.textContent=job.reason;
  const detected=document.createElement('td');if(job.detectedUrl){const source=document.createElement('a');source.textContent=job.detectedIn;source.href=job.detectedUrl;source.target='_blank';source.rel='noopener';detected.append(source);}else detected.textContent=job.detectedIn;
  tr.append(account,state,reason,detected);body.append(tr);
 }
 if(!rows.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=4;td.textContent=query?'No queued accounts match this search.':'No accounts waiting.';tr.append(td);body.append(tr);}
};
