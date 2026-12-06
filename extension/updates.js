const status=document.getElementById('updateStatus'),button=document.getElementById('checkUpdate'),installed=chrome.runtime.getManifest().version;
function newer(a,b){const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<4;i++)if((x[i]||0)!==(y[i]||0))return (x[i]||0)>(y[i]||0);return false;}
function render(data={}){document.getElementById('versions').textContent='Installed: '+installed+(data.version?' · GitHub: '+data.version:'');status.textContent=data.error?'Update check failed: '+data.error+(data.checkedAt?' Last successful check: '+new Date(data.checkedAt).toLocaleString()+'.':''):data.version?(newer(data.version,installed)?'A newer version is available. Follow the steps below.':'You’re up to date with GitHub.')+' Checked '+new Date(data.checkedAt).toLocaleString()+'.':'No update check completed yet.';}
button.onclick=async()=>{button.disabled=true;status.textContent='Checking GitHub…';try{render(await chrome.runtime.sendMessage({type:'check-extension-update'}));}catch(e){status.textContent='Could not check for updates: '+e.message;}finally{button.disabled=false;}};

button.click();
