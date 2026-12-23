'use strict';
const $=id=>document.getElementById(id);
let token='';
const status=t=>{$('status').textContent=t;};
async function api(path,body){
 const res=await fetch(path,{headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{}),cache:'no-store',redirect:'error'});
 const data=await res.json();if(!res.ok)throw Error(data.error||'Request failed');return data;
}
function el(tag,text){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;}
async function refresh(){
 const {snapshot:s,receivedAt,inbox}=await api('/api/status');$('content').hidden=false;
 $('inbox').replaceChildren();for(const item of inbox){const row=el('div');row.className='entry';const info=el('div'),link=el('a',item.url);link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';info.append(link,el('p',item.reviewed?'Reviewed':item.kind+' · awaiting review'));row.append(info);if(!item.reviewed){const b=el('button','Mark reviewed');b.onclick=()=>run(async()=>{await api('/api/review',{id:item.id});await refresh();});row.append(b);} $('inbox').append(row);}
 for(const id of ['metrics','locations','rules','share'])$(id).replaceChildren();$('download').hidden=true;$('caption').value='';
 if(!s){$('freshness').textContent='No extension snapshot received.';$('ruleMode').textContent='No rules received.';return;}
 $('freshness').textContent='Published '+new Date(s.capturedAt).toLocaleString()+' · received '+new Date(receivedAt).toLocaleString()+' · v'+s.version+(Date.now()-receivedAt>600000?' · snapshot may be stale':'');
 const d=s.dashboard;for(const [label,value] of [['Recorded mutes',d.total],['Verified tool mutes',d.verified],['Cached accounts',d.cacheTotal],['Pending lookups',d.pending],['Always allowed',d.exceptions]]){const box=el('div',label);box.className='metric';box.append(el('strong',value));$('metrics').append(box);}
 for(const [name,rows] of [['By location',d.countries],['By region',d.regions]]){const list=el('ul');for(const r of rows.slice(0,12))list.append(el('li',r.label+' · '+r.count));$('locations').append(el('h3',name),list);}
 $('ruleMode').textContent=(s.rules.enabled?'Automatic muting enabled':'Automatic muting disabled')+' · Connected via '+(s.rules.matchConnectedVia?'included':'excluded')+' · Missing location: '+s.rules.missingLocationAction;
 for(const rule of s.rules.labels)$('rules').append(el('li',rule));
 const c=renderActivityShareCanvas(s.share);$('share').append(c);$('caption').value=activityShareText(s.share);$('download').href=c.toDataURL('image/png');$('download').hidden=false;
}
async function run(fn){try{const message=await fn();status(message||'Connected.');}catch(e){status(e.message);}}
$('login').onsubmit=e=>{e.preventDefault();token=$('token').value;$('token').value='';$('content').hidden=true;run(refresh);};
$('submit').onsubmit=e=>{e.preventDefault();run(async()=>{const r=await api('/api/inbox',{url:$('url').value});$('url').value='';await refresh();return r.added?'Added to inbox.':'Already submitted.';});};
$('purge').onclick=()=>{if(confirm('Delete all reviewed submissions?'))run(async()=>{await api('/api/delete-reviewed',{});await refresh();});};
setInterval(()=>{if(token)run(refresh);},60000);

$('import').onsubmit=e=>{e.preventDefault();run(async()=>{const file=$('snapshotFile').files[0];if(!file||file.size>512*1024)throw Error('Choose a snapshot JSON file under 512 KB.');const snapshot=JSON.parse(await file.text());await api('/api/snapshot',snapshot);$('snapshotFile').value='';await refresh();return 'Snapshot imported.';});};
