'use strict';
const $=id=>document.getElementById(id);
const status=text=>{$('status').textContent=text;};
async function init(){
 const data=await chrome.storage.local.get(null),viewers=companionViewers(data);
 for(const id of viewers)$('viewer').append(new Option('X account …'+id.slice(-6),id));
 if(viewers.includes(data.lastMuteViewer))$('viewer').value=data.lastMuteViewer;
 $('publish').disabled=!viewers.length;$('startSync').disabled=!endpoint||!viewers.length;if(!viewers.length)status('No recorded X account yet.');
}
$('publish').onclick=async()=>{
 $('publish').disabled=true;
 try{
  const data=await chrome.storage.local.get(null),snapshot=companionSnapshot(data,$('viewer').value,chrome.runtime.getManifest().version);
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
  const data=await chrome.storage.local.get(null);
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
