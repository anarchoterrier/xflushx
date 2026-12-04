// Read-only chart drill-down. Uses the same local mute state as the dashboard.
globalThis.mutedLocationAccounts=function(data,viewer,selection){
 const {users,logs}=dashboardMuteState(data,viewer),model=createLocationModel();model.configure(data);const labels=new Set(selection.labels),rows=[],nodes=new Map(model.nodes().map(n=>[n.id,n]));
 const anySeen=new Set();if(selection.encounteredOnly)for(const key of Object.keys(data)){const m=key.match(/^encounter:\d+:(\d+)$/);if(m)anySeen.add(m[1]);}
 for(const [id,user]of users){
  const log=logs.get(id),cache=data['accountId:'+id];
  if(selection.encounteredOnly&&(id===viewer||!cache||!data['encounter:'+viewer+':'+id]&&(cache.source==='bundled'||anySeen.has(id))))continue;
  const raw=selection.mode==='via'?connectedLocation(cache?.connectedVia||log?.connectedVia):cache?.status==='known'?cache.label:log?.label||'',node=model.resolve(raw),location=node?.label||raw||'Location unavailable';
  const group=selection.mode==='regions'?(node?.type==='country'?nodes.get(node.parent)?.label:node?.label)||(raw?'Unmapped location':'Location unavailable'):location;
  if(!labels.has(group))continue;
  let origin='Legacy / outside tool';if(!(log?.lastSeenUnmutedAt>log?.time)){if(log?.status==='muted'&&log.source==='tool')origin='Tool';else if(log?.status==='muted'&&!log.source)origin='Older tool record';else if(log?.source==='uncertain'||log&&log.status!=='muted')origin='Origin uncertain';}
  const basedRaw=cache?.status==='known'?cache.label:log?.label||'',basedLabel=model.resolve(basedRaw)?.label||basedRaw||'Location unavailable';
  rows.push({...accountFollowerStats(data,id),userId:id,handle:cache?.handle||user.handle||log?.handle||'',location:basedLabel,connectedVia:cache?.connectedVia||log?.connectedVia||'Not provided',origin,time:log?.status==='muted'&&Number.isFinite(log.time)?log.time:null});
 }
 return rows.sort((a,b)=>(a.handle||a.userId).localeCompare(b.handle||b.userId)||a.userId.localeCompare(b.userId));
};
(() => {
 let active=null;
 globalThis.openMutedLocationDetails=function(data,viewer,selection){
  active?.close?.();const rows=mutedLocationAccounts(data,viewer,selection),make=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
  const previous=document.activeElement,dialog=make('dialog',undefined,'location-dialog');active=dialog;dialog.setAttribute('aria-labelledby','location-dialog-title');
  const header=make('div',undefined,'location-dialog-head'),title=make('h2',selection.heading+' · muted accounts');title.id='location-dialog-title';const close=make('button','Close');close.onclick=()=>dialog.close();header.append(title,close);dialog.append(header);
  const description=make('p',rows.length.toLocaleString()+' muted account'+(rows.length===1?'':'s')+' for the selected X account. '+(selection.mode==='regions'?'Uses the chart’s geographic region rollup.':selection.encounteredOnly?'Encountered accounts matching this map label.':'Uses the chart’s exact country / X label grouping.'),'footnote');dialog.append(description);
  const searchLabel=make('label','Search these accounts','location-dialog-search'),search=make('input');search.type='search';search.placeholder='@handle, account ID, location or origin';searchLabel.append(search);dialog.append(searchLabel);
  const controls=make('div',undefined,'follower-review'),sortLabel=make('label','Sort accounts '),sort=make('select'),minLabel=make('label','Minimum followers '),minimum=make('select');
  for(const [value,text]of [['followers-desc','Followers: highest first'],['followers-asc','Followers: lowest first'],['name','Account name']]){const option=make('option',text);option.value=value;sort.append(option);}sort.value='followers-desc';
  for(const [value,text]of [['0','All accounts'],['1000','1,000+'],['10000','10,000+'],['100000','100,000+'],['1000000','1,000,000+']]){const option=make('option',text);option.value=value;minimum.append(option);}minimum.value='0';sortLabel.append(sort);minLabel.append(minimum);controls.append(sortLabel,minLabel);dialog.append(controls);
  dialog.append(make('p','Counts are last observed. Unknown counts sort last; a minimum filter excludes unknowns.','footnote'));
  const actionStatus=make('p',undefined,'location-dialog-action-status');actionStatus.setAttribute('role','status');dialog.append(actionStatus);
  const wrap=make('div',undefined,'tablewrap location-dialog-table'),table=make('table'),thead=make('thead'),heading=make('tr');for(const text of ['Account','Followers','Account based in','Connected via','Origin','Muted on','Actions'])heading.append(make('th',text));thead.append(heading);const body=make('tbody');table.append(thead,body);wrap.append(table);dialog.append(wrap);
  const pager=make('div',undefined,'location-dialog-pager'),caption=make('span'),back=make('button','Previous'),next=make('button','Next');pager.append(caption,back,next);dialog.append(pager);let page=0;
  function render(){
   const query=search.value.trim().toLowerCase(),filtered=reviewFollowerRows(rows,sort.value,minimum.value).filter(r=>!query||['@'+r.handle,r.userId,r.location,r.connectedVia,r.origin].some(value=>value.toLowerCase().includes(query))),pages=Math.max(1,Math.ceil(filtered.length/50));page=Math.min(page,pages-1);body.replaceChildren();
   for(const row of filtered.slice(page*50,page*50+50)){
    const tr=make('tr'),account=make('td'),link=make('a',row.handle?'@'+row.handle:row.userId);link.href=/^[A-Za-z0-9_]{1,15}$/.test(row.handle)?'https://x.com/'+row.handle:'https://x.com/i/user/'+row.userId;link.target='_blank';link.rel='noopener noreferrer';account.append(link,make('small','ID '+row.userId));
    const date=row.time===null?'Date unavailable':new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric'}).format(new Date(row.time));const followers=make('td');renderFollowerCell(followers,row,{viewer,userId:row.userId,handle:row.handle});const actions=make('td'),unmute=make('button','Unmute & keep allowed');unmute.onclick=async()=>{unmute.disabled=true;actionStatus.textContent='Unmuting…';try{const result=await chrome.runtime.sendMessage({type:'protect-unmute',viewer,userId:row.userId,handle:row.handle});if(!result||result.error)throw Error(result?.error||'No response from the extension.');const index=rows.indexOf(row);if(index>=0)rows.splice(index,1);description.textContent=rows.length.toLocaleString()+' muted accounts remaining in this list.';actionStatus.textContent=(row.handle?'@'+row.handle:row.userId)+' unmuted and kept allowed.';render();}catch(error){actionStatus.textContent=error.message;unmute.disabled=false;}};actions.append(unmute);tr.append(account,followers,make('td',row.location),make('td',row.connectedVia),make('td',row.origin),make('td',date),actions);body.append(tr);
   }
   if(!filtered.length){const tr=make('tr'),td=make('td',query||Number(minimum.value)>0?'No accounts match your search or follower filter.':'No muted accounts recorded for this label.');td.colSpan=7;tr.append(td);body.append(tr);}
   caption.textContent=filtered.length?(page*50+1)+'–'+Math.min(filtered.length,page*50+50)+' of '+filtered.length.toLocaleString()+' accounts':'0 accounts';back.disabled=page===0;next.disabled=page>=pages-1;
  }
  sort.onchange=minimum.onchange=()=>{page=0;render();};
  search.oninput=()=>{page=0;render();};back.onclick=()=>{page--;render();};next.onclick=()=>{page++;render();};
  const updateMetrics=(changes,area)=>{if(area!=='local')return;let updated=false;for(const row of rows){const key='profileStats:'+row.userId;if(changes[key]){Object.assign(row,accountFollowerStats({[key]:changes[key].newValue},row.userId));updated=true;}}if(updated)render();};globalThis.chrome?.storage?.onChanged?.addListener(updateMetrics);
  dialog.addEventListener('close',()=>{globalThis.chrome?.storage?.onChanged?.removeListener?.(updateMetrics);dialog.remove();if(active===dialog)active=null;previous?.focus?.();});document.body.append(dialog);render();if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');search.focus();
  if(globalThis.chrome?.storage?.local?.get)chrome.storage.local.get(rows.map(row=>'profileStats:'+row.userId)).then(latest=>{if(active!==dialog)return;for(const row of rows)Object.assign(row,accountFollowerStats(latest,row.userId));render();}).catch(()=>{});
 };
})();
