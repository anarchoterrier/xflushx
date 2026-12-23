'use strict';
const $=id=>document.getElementById(id);
const status=text=>{$('status').textContent=text;};
async function init(){
 const data=await chrome.storage.local.get(null),viewers=companionViewers(data);
 for(const id of viewers)$('viewer').append(new Option('X account …'+id.slice(-6),id));
 if(viewers.includes(data.lastMuteViewer))$('viewer').value=data.lastMuteViewer;
 $('publish').disabled=!viewers.length;if(!viewers.length)status('No recorded X account yet.');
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
