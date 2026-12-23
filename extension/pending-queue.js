// Queue entries are separate from cached lookup results; identity remains ID-based.
function* matchingPendingJobs(data,query=''){
 const q=query.trim().replace(/^@/,'').toLowerCase();
 for(const key in data){if(!key.startsWith('pendingAccount:'))continue;const job=data[key];if(job&&(!q||(job.handle||'').toLowerCase().includes(q)||String(job.userId||'').includes(q)))yield job;}
}
globalThis.pendingAccountRows=function(data,query='',offset=0,limit=Infinity){
 const jobs=[];let index=0;
 for(const job of matchingPendingJobs(data,query)){if(index++<offset)continue;if(jobs.length>=limit)break;jobs.push(job);}
 return jobs.map(job=>{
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
 });
};
let pendingPage=0,pendingQuery='';
const PENDING_PAGE_SIZE=200;
globalThis.renderPendingAccounts=function(data,query=''){
 const body=document.getElementById('pendingAccounts'),summary=document.getElementById('pendingSummary');if(!body||!summary)return;
 const panel=document.getElementById('pendingQueue'),nav=document.getElementById('pendingPagination');
 let total=0;for(const key in data)if(key.startsWith('pendingAccount:'))total++;
 let matched=total;if(query){matched=0;for(const job of matchingPendingJobs(data,query))matched++;}
 const fmt=n=>n.toLocaleString('en-US');
 summary.textContent='Queued accounts · '+fmt(total)+(query?' · '+fmt(matched)+' matching':'');
 if(query!==pendingQuery){pendingQuery=query;pendingPage=0;}
 body.replaceChildren();
 if(panel?.open===false){if(nav){nav.replaceChildren();nav.hidden=true;}return;}
 const pages=Math.max(1,Math.ceil(matched/PENDING_PAGE_SIZE));
 pendingPage=Math.max(0,Math.min(pages-1,pendingPage));
 const offset=pendingPage*PENDING_PAGE_SIZE,rows=pendingAccountRows(data,query,offset,PENDING_PAGE_SIZE);
 if(nav){nav.replaceChildren();nav.hidden=pages<=1;const prev=document.createElement('button'),next=document.createElement('button'),label=document.createElement('span');
  prev.textContent='Previous';next.textContent='Next';prev.disabled=pendingPage===0;next.disabled=pendingPage>=pages-1;
  label.textContent=matched?fmt(offset+1)+'–'+fmt(Math.min(matched,offset+PENDING_PAGE_SIZE))+' of '+fmt(matched):'0 accounts';
  prev.onclick=()=>{pendingPage=Math.max(0,pendingPage-1);(globalThis.refreshCacheView||globalThis.scheduleCacheRefresh)?.();};
  next.onclick=()=>{pendingPage++;(globalThis.refreshCacheView||globalThis.scheduleCacheRefresh)?.();};nav.append(prev,label,next);
 }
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
