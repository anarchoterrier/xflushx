// Loads only packaged JSON; no remote directory, telemetry, or extra location lookup.
async function loadSharedBaseline(){
 if(!chrome.runtime.getURL||!chrome.runtime.getManifest)return;
 const version=chrome.runtime.getManifest().version,state=await chrome.storage.local.get({baselineLoadedVersion:''});
 if(state.baselineLoadedVersion===version)return;
 const response=await fetch(chrome.runtime.getURL('shared-baseline.json'));if(!response.ok)throw Error('Could not load bundled location baseline.');
 const document=await response.json();let baseline=document;
 if(document?.schemaVersion===1&&Array.isArray(document.parts)){
  if(document.parts.length>100||new Set(document.parts).size!==document.parts.length)throw Error('Invalid baseline parts.');
  const rows=[];
  for(const part of document.parts){
   if(typeof part!=='string'||!/^baseline\/part-\d{3}\.json$/.test(part))throw Error('Invalid baseline part path.');
   const result=await fetch(chrome.runtime.getURL(part));if(!result.ok)throw Error('Could not load bundled baseline part.');
   rows.push(...parseLocationBaseline(await result.json()));
   if(rows.length>50000)throw Error('Oversized location baseline.');
  }
  baseline={schemaVersion:1,accounts:rows};
 }
 const accounts=parseLocationBaseline(baseline),data=await chrome.storage.local.get(null),updates={};
 for(const row of accounts){const key='accountId:'+row.userId;if(!data[key]||data[key].source==='bundled')updates[key]={...row,status:'known',locationDataVersion:2,source:'bundled',baselineVersion:version,checkedAt:0,error:''};}
 await chrome.storage.local.set({...updates,baselineLoadedVersion:version,baselineBundledCount:accounts.length,baselineError:''});
 if(accounts.length)await chrome.alarms?.create('xflushx-baseline',{periodInMinutes:1});
}
async function queueSharedBaseline(){
 const settings=await chrome.storage.local.get({enabled:false,useSharedBaseline:true,baselineBundledCount:0,baselineLoadedVersion:'',rules:[],locationAliases:{},locationCustom:[],matchConnectedVia:true,missingLocationAction:'allow',cacheResetAt:0});
 if(!settings.useSharedBaseline){const data=await chrome.storage.local.get(null),remove=Object.entries(data).filter(([key,job])=>key.startsWith('pendingAccount:')&&job.source==='bundled'&&!job.recheckAt||key.startsWith('baselineApplied:')).map(([key])=>key);if(remove.length)await chrome.storage.local.remove(remove);return {queued:0};}
 if(!settings.enabled||!settings.baselineBundledCount)return {queued:0};
 let session;try{session=await historySession();}catch{return {waitingForSignIn:true};}
 const {viewer,origin}=session,marker='baselineApplied:'+viewer;
 const signature=JSON.stringify([settings.baselineLoadedVersion,settings.rules,settings.locationAliases,settings.locationCustom,settings.matchConnectedVia,settings.cacheResetAt]);
 if((await chrome.storage.local.get(marker))[marker]===signature)return {queued:0};
 const data=await chrome.storage.local.get(null),updates={};LOCATIONS.configure(settings);let count=0;
 for(const [key,record]of Object.entries(data)){
  if(!key.startsWith('accountId:')||record.source!=='bundled'||data['accountAvailability:'+record.userId]||record.userId!==key.slice(10)||record.userId===viewer||data['allow:'+viewer+':'+record.userId])continue;
  if(!matchRecord(record,settings.rules,settings.matchConnectedVia))continue;
  const previous=data['mute:'+viewer+':'+record.userId];if(previous?.status==='muted'||previous&&!previous.rateLimited)continue;
  const queueKey='pendingAccount:'+viewer+':'+record.userId;if(data[queueKey])continue;
  updates[queueKey]={viewer,origin,userId:record.userId,handle:record.handle,enqueuedAt:Date.now(),source:'bundled',queueReason:'preloaded-list'};count++;
 }
 await chrome.storage.local.set({...updates,[marker]:signature});if(count)await ensureAccountQueueAlarm();return {queued:count};
}
function scheduleSharedBaseline(){
 if(!chrome.runtime.getURL||!chrome.runtime.getManifest)return;
 tail=tail.catch(()=>{}).then(async()=>{if((await chrome.storage.local.get('executionMode')).executionMode?.mode==='hybrid')return;try{await loadSharedBaseline();await queueSharedBaseline();}catch(error){await chrome.storage.local.set({baselineError:error.message});}});
}
chrome.storage.onChanged?.addListener((changes,area)=>{if(area==='local'&&Object.keys(changes).some(k=>['rules','enabled','useSharedBaseline','locationAliases','locationCustom','matchConnectedVia','cacheResetAt'].includes(k)))scheduleSharedBaseline();});
chrome.alarms?.onAlarm.addListener(alarm=>{if(alarm.name==='xflushx-baseline')scheduleSharedBaseline();});
chrome.runtime.onStartup?.addListener(scheduleSharedBaseline);
chrome.runtime.onInstalled?.addListener(scheduleSharedBaseline);
Promise.resolve().then(scheduleSharedBaseline);
