'use strict';
const $=id=>document.getElementById(id);
let connection=null,busy=false;
const status=text=>{$('status').textContent=text;};
async function init(){
 const data=await chrome.storage.local.get(null),viewers=companionViewers(data);
 for(const id of viewers)$('viewer').append(new Option('X account …'+id.slice(-6),id));
 if(viewers.includes(data.lastMuteViewer))$('viewer').value=data.lastMuteViewer;
 $('publish').disabled=!viewers.length;if(!viewers.length)status('No recorded X account yet.');
}
async function send(){
 if(!connection||busy)return;busy=true;$('publish').disabled=true;
 try{
  const {origin,token,viewer}=connection;
  const data=await chrome.storage.local.get(null),snapshot=companionSnapshot(data,viewer,chrome.runtime.getManifest().version);
  const response=await fetch(origin+'/api/snapshot',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(snapshot),credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Server returned HTTP '+response.status);
  const result=await response.json();status('Snapshot published '+new Date(result.receivedAt).toLocaleString());
  $('automatic').disabled=false;$('open').href=origin;$('open').hidden=false;
 }catch(e){status('Publish failed: '+e.message);$('automatic').checked=false;}finally{busy=false;$('publish').disabled=false;}
}
$('publish').onclick=async()=>{
 try{
  const origin=companionOrigin($('origin').value),token=$('token').value;
  if(token.length<32)throw Error('Enter the companion access token.');
  // Chrome grants only the chosen host; optional wildcard declaration is not an installation grant.
  const allowed=await chrome.permissions.request({origins:[origin.replace(/:\d+$/,'')+'/*']});
  if(!allowed)throw Error('Host permission not granted.');
  connection={origin,token,viewer:$('viewer').value};await send();
 }catch(e){status(e.message);}
};
for(const id of ['origin','token','viewer'])$(id).oninput=()=>{connection=null;$('automatic').checked=false;$('automatic').disabled=true;$('open').hidden=true;};
setInterval(()=>{if($('automatic').checked)send();},300000);
init().catch(e=>status(e.message));
