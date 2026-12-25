const defaults={stripTrackingLinks:true,restoreImageMenu:false,preventVideoAutoplay:true,hideAdvertisements:true,discoverBrowse:false,enabled:false};
chrome.storage.local.get(defaults,settings=>{
 for(const key of Object.keys(defaults)){
  const input=document.getElementById(key);input.checked=settings[key];
  input.onchange=async()=>{try{await chrome.storage.local.set({[key]:input.checked});document.getElementById('status').textContent='Saved. Changes apply to open X tabs.';}catch{document.getElementById('status').textContent='Could not save. Please try again.';}};
 }
});
document.getElementById('open').onclick=()=>chrome.runtime.openOptionsPage();
chrome.action.getBadgeText({}).then(text=>{
 const notice=document.getElementById('reviewNotice');notice.hidden=!text;
 notice.textContent=text?`${text} location label${text==='1'?'':'s'} need review. Open Manage mute rules below.`:'';
});

document.getElementById('updates').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('updates.html')});
chrome.storage.local.get('extensionUpdate').then(d=>{const v=d.extensionUpdate?.version,own=chrome.runtime.getManifest().version;if(!v)return;const x=v.split('.').map(Number),y=own.split('.').map(Number);for(let i=0;i<4;i++){if((x[i]||0)===(y[i]||0))continue;if((x[i]||0)>(y[i]||0))document.getElementById('updateHint').textContent='New: '+v;break;}});

chrome.storage.local.get('setupGuideDismissed').then(d=>{document.getElementById('setupPrompt').hidden=!!d.setupGuideDismissed;});
document.getElementById('dismissSetup').onclick=async()=>{try{await chrome.storage.local.set({setupGuideDismissed:true});document.getElementById('setupPrompt').hidden=true;}catch{document.getElementById('status').textContent='Could not dismiss. Please try again.';}};

chrome.storage.local.get('executionMode').then(data=>{const state=data.executionMode;if(state?.mode!=='hybrid')return;for(const label of document.querySelectorAll('.feature'))label.hidden=true;const note=document.getElementById('status');note.textContent='Pi companion mode - '+(state.error?'Waiting to reconnect':'Automatic synchronization enabled');document.getElementById('open').textContent='Open Pi dashboard';document.getElementById('open').onclick=()=>chrome.tabs.create({url:state.origin});const link=document.createElement('a');link.textContent='Execution mode & sync status';link.href='companion.html';link.target='_blank';note.after(link);});
