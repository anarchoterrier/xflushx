'use strict';
const $=id=>document.getElementById(id);
const status=text=>{$('status').textContent=text;};
async function init(){
 const data=await (globalThis.readSettingsViewState?.('companion')||chrome.storage.local.get(null)),viewers=companionViewers(data);
 for(const id of viewers)$('viewer').append(new Option('X account …'+id.slice(-6),id));
 if(viewers.includes(data.lastMuteViewer))$('viewer').value=data.lastMuteViewer;
 $('publish').disabled=!viewers.length;$('executionConnect').disabled=!viewers.length;$('startSync').disabled=!endpoint||!viewers.length;if(!viewers.length)status('No recorded X account yet.');
 await executionStatus();
}
$('publish').onclick=async()=>{
 $('publish').disabled=true;
 try{
  const data=await (globalThis.readSettingsViewState?.('companion')||chrome.storage.local.get(null)),snapshot=companionSnapshot(data,$('viewer').value,chrome.runtime.getManifest().version);
  const objectUrl=URL.createObjectURL(new Blob([JSON.stringify(snapshot)],{type:'application/json'}));
  const a=document.createElement('a');a.href=objectUrl;a.download='xflushx-companion-snapshot.json';a.click();setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);
  status('Snapshot prepared. Import the file in your companion dashboard.');
 }catch(e){status(e.message);}finally{$('publish').disabled=false;}
};
init().catch(e=>status(e.message));

const endpoint=companionConfiguredEndpoint(chrome.runtime.getManifest());
let session=null, timer=null, activeRequest=null, starting=false;
const syncStatus=text=>{$('syncStatus').textContent=text;};
function stop(message='Sync stopped. Token cleared.'){
 session=null;clearInterval(timer);timer=null;
 activeRequest?.abort();activeRequest=null;
 $('syncToken').value='';$('syncToken').disabled=false;
 $('viewer').disabled=false;$('startSync').disabled=!endpoint||!$('viewer').value;
 $('stopSync').disabled=true;$('syncNow').disabled=true;
 syncStatus(message);
}
async function publishSnapshot(){
 const current=session;if(!current||activeRequest)return;
 const controller=new AbortController();activeRequest=controller;
 $('syncNow').disabled=true;
 const timeout=setTimeout(()=>controller.abort(),10000);
 try{
  const data=await (globalThis.readSettingsViewState?.('companion')||chrome.storage.local.get(null));
  if(session!==current)return;
  const snapshot=companionSnapshot(data,current.viewer,chrome.runtime.getManifest().version);
  const response=await fetch(endpoint.origin+'/api/snapshot',{
   method:'POST',headers:{Authorization:'Bearer '+current.token,'Content-Type':'application/json'},
   body:JSON.stringify(snapshot),credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal
  });
  if(!response.ok)throw Error('HTTP '+response.status);
  const result=await response.json();
  if(session===current)syncStatus('Last successful publication: '+new Date(result.receivedAt).toLocaleString());
 }catch(e){
  if(session===current)stop('Sync paused: '+e.message+'. Check the Pi and enter the token again.');
 }finally{clearTimeout(timeout);if(activeRequest===controller)activeRequest=null;if(session===current)$('syncNow').disabled=false;}
}
if(endpoint){
 $('syncPanel').hidden=false;$('syncUnavailable').hidden=true;
 $('syncOrigin').textContent='Configured server: '+endpoint.origin;
 $('startSync').onclick=async()=>{
  if(starting||session)return;
  const viewer=$('viewer').value,token=$('syncToken').value;
  if(!viewer||token.length<32){syncStatus('Select an account and enter the access token.');return;}
  starting=true;$('startSync').disabled=true;
  try{
   // Request the exact optional host permission from the explicit button click.
   const permitted=await chrome.permissions.request({origins:[endpoint.permission]});
   if(!permitted)throw Error('Host permission declined.');
   session={viewer,token};$('syncToken').value='';$('syncToken').disabled=true;$('viewer').disabled=true;
   $('stopSync').disabled=false;$('syncNow').disabled=false;
   syncStatus('Connecting…');
   timer=setInterval(publishSnapshot,300000);
   await publishSnapshot();
  }catch(e){stop(e.message);}finally{starting=false;}
 };
 $('stopSync').onclick=()=>stop();
 $('syncNow').onclick=publishSnapshot;
}

// Explicit file handoff: only the serialized background writer changes ownership.
async function piCall(type,extra={}){const reply=await chrome.runtime.sendMessage({type,...extra});if(!reply)throw Error('The extension background did not respond. Reload xflushx at chrome://extensions, then refresh this setup page.');if(reply.error)throw Error(reply.error);return reply;}
async function piStatus(){try{const state=await piCall('pi-location-status');$('piStatus').textContent=state.active?'Pi owns location lookups · '+state.total.toLocaleString()+' accounts in the exported batch'+(state.lastImport?' · Last import: '+state.lastImport.imported+' added, '+state.lastImport.preserved+' preserved, '+state.lastImport.review+' needing review':''):'Chrome owns location lookups. No active Pi handoff.';$('piRelease').disabled=!state.active;}catch(error){$('piStatus').textContent=error.message;}}
$('piExport').onclick=async()=>{const button=$('piExport');button.disabled=true;try{const {batch}=await piCall('pi-location-export',{viewer:$('viewer').value}),url=URL.createObjectURL(new Blob([JSON.stringify(batch)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='xflushx-pi-location-queue.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);await piStatus();}catch(error){$('piStatus').textContent=error.message;}finally{button.disabled=false;}};
$('piResults').onchange=async()=>{const input=$('piResults'),file=input.files?.[0];if(!file)return;input.disabled=true;try{if(file.size>32*1024*1024)throw Error('Result file exceeds 32 MiB.');const results=JSON.parse(await file.text());await piCall('pi-location-import',{results});await piStatus();}catch(error){$('piStatus').textContent=error.message;}finally{input.value='';input.disabled=false;}};
$('piRelease').onclick=async()=>{if(!confirm('Stop the Pi worker first (Ctrl+C and wait for it to finish). Is it stopped? Returning ownership lets Chrome resume pending location requests.'))return;try{await piCall('pi-location-release');await piStatus();}catch(error){$('piStatus').textContent=error.message;}};
piStatus();

$('piProcessingExport').onclick=async()=>{try{const {pack}=await piCall('pi-processing-export',{viewer:$('viewer').value}),url=URL.createObjectURL(new Blob([JSON.stringify(pack)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='xflushx-pi-processing-setup.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);$('piProcessingStatus').textContent='Setup exported · '+pack.mutes.filter(row=>row.priority===1).length+' explicitly blocked sources · '+pack.locationPriorities.length+' queued reply authors marked for priority. Import this setup on the Pi. Chrome discovery and automatic follower requests are held; saved queues remain intact.';}catch(error){$('piProcessingStatus').textContent=error.message;}};
$('piProcessingResults').onchange=async()=>{const input=$('piProcessingResults'),file=input.files?.[0];if(!file)return;try{if(file.size>32*1024*1024)throw Error('File exceeds 32 MiB.');const result=await piCall('pi-processing-import',{results:JSON.parse(await file.text())});$('piProcessingStatus').textContent=result.located+' discovered locations merged · '+result.stored+' follower counts merged · '+result.queued+' discovered accounts queued · '+result.reused+' existing decisions retained.';}catch(error){$('piProcessingStatus').textContent=error.message;}finally{input.value='';}};
$('piProcessingRelease').onclick=async()=>{if(!confirm('Pause or stop Pi discovery and follower processing first. Return this work to Chrome?'))return;await piCall('pi-processing-release');$('piProcessingStatus').textContent='Chrome can resume its saved discovery and follower work.';};

let executionBusy=false,executionLocalError='',executionErrorAt=0,executionFieldsDirty=false,executionFieldsLoaded=false,executionEditingToken=false,executionSavedState=null;
function renderRememberedConnection(state){
 executionSavedState=state;
 if(!executionFieldsLoaded){if(state.savedOrigin&&!executionFieldsDirty)$('executionOrigin').value=state.savedOrigin;executionFieldsLoaded=true;}
 if(state.mode==='hybrid'&&state.savedViewer){const select=$('viewer');if(!select.options||[...select.options].some(option=>option.value===state.savedViewer))select.value=state.savedViewer;}
 $('executionOrigin').readOnly=state.mode==='hybrid';$('viewer').disabled=state.mode==='hybrid'||(typeof session!=='undefined'&&!!session);
 let origin='';try{origin=companionOrigin($('executionOrigin').value);}catch{}
 const remembered=state.hasSavedToken&&state.savedOrigin===origin&&state.savedViewer===$('viewer').value;
 $('executionTokenRow').hidden=!!remembered&&!executionEditingToken;$('executionToken').required=!remembered||executionEditingToken;
 $('executionRemembered').hidden=!state.hasSavedToken;$('executionRemembered').textContent=state.hasSavedToken?'Saved connection: '+state.savedOrigin+' · X account …'+state.savedViewer.slice(-6)+'. Your token is remembered on this device.':'';
 $('executionChangeToken').hidden=!remembered;$('executionChangeToken').textContent=executionEditingToken?'Keep saved token':'Change access token';$('executionForget').hidden=!state.hasSavedToken||state.mode==='hybrid';
}
function showExecutionError(value){const box=$('executionError'),secret=$('executionToken').value;let text=String(value||'');if(secret?.length>=8)text=text.split(secret).join('[redacted]');if(/manifest|not declared|user gesture/i.test(text))text+=' Reload xflushx at chrome://extensions, then refresh this setup page and retry.';box.textContent=text;box.hidden=!text;}
async function executionStatus(){const state=await piCall('execution-status');renderRememberedConnection(state);$('executionStatus').textContent=state.mode==='hybrid'?'Pi companion mode · '+state.stage+(state.catchingUp?' (catching up)':'')+' · '+state.outbox+' saved submissions'+(state.lastSyncAt?' · Synced '+new Date(state.lastSyncAt).toLocaleTimeString():'')+(state.importProgress?' · '+state.importProgress:''):'Full Chrome mode · Processing runs locally.';if(state.lastSyncAt>executionErrorAt&&!state.error)executionLocalError='';showExecutionError(executionLocalError||state.error||'');return state;}
async function executionAction(fn,label){if(executionBusy)return;executionBusy=true;executionLocalError='';showExecutionError('');$('executionStatus').textContent=label||'Working…';const buttons=['executionConnect','executionSync','executionChrome'];for(const id of buttons)$(id).disabled=true;try{await fn();await executionStatus();}catch(error){executionLocalError=error.message;executionErrorAt=Date.now();$('executionStatus').textContent='The action did not finish. Checking the saved mode…';try{await executionStatus();}catch{$('executionStatus').textContent='Could not confirm the saved processing mode. Reload xflushx and refresh this setup page.';}showExecutionError(executionLocalError);}finally{executionBusy=false;for(const id of buttons)$(id).disabled=false;}}
$('executionConnectionForm').onsubmit=event=>{event.preventDefault();return executionAction(async()=>{const origin=companionOrigin($('executionOrigin').value),viewer=$('viewer').value,secret=$('executionToken').value,u=new URL(origin),permission=u.protocol+'//'+u.hostname+'/*',reuse=!secret&&!executionEditingToken&&executionSavedState?.hasSavedToken&&executionSavedState.savedOrigin===origin&&executionSavedState.savedViewer===viewer;
 if(!/^\d{1,25}$/.test(viewer||''))throw Error('Select your X account in the X account selector above the Pi address.');
 if(!reuse&&secret.length<32)throw Error('The companion access token must be at least 32 characters. Use your Pi dashboard access token, not your Pi SSH password or X password.');
 if(/[\r\n]/.test(secret))throw Error('Paste the companion access token on a single line, without line breaks.');
 if(!await chrome.permissions.request({origins:[permission]}))throw Error('Access to the Pi address was declined. Click Use Pi companion mode again and allow this Pi address.');
 await piCall('execution-connect',{origin,viewer,...(reuse?{reuseSavedToken:true}:{token:secret})});$('executionToken').value='';executionEditingToken=false;
 },'Connecting to your Pi…');};
$('executionChangeToken').onclick=()=>{executionEditingToken=!executionEditingToken;if(!executionEditingToken)$('executionToken').value='';if(executionSavedState)renderRememberedConnection(executionSavedState);if(executionEditingToken)$('executionToken').focus();};
$('executionForget').onclick=()=>executionAction(async()=>{await piCall('execution-forget');$('executionToken').value='';executionEditingToken=false;},'Forgetting the saved connection…');
for(const id of ['executionOrigin','viewer'])$(id).addEventListener('input',()=>{executionFieldsDirty=true;if(executionSavedState)renderRememberedConnection(executionSavedState);});
$('executionSync').onclick=()=>executionAction(()=>piCall('execution-sync'),'Synchronizing with your Pi…');
$('executionChrome').onclick=()=>executionAction(()=>piCall('execution-return'),'Returning processing to Chrome…');
executionStatus().catch(error=>{executionLocalError=error.message;showExecutionError(executionLocalError);});
setInterval(()=>{if(!executionBusy)executionStatus().catch(error=>showExecutionError(error.message));},3000);
