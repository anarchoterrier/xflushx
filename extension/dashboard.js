(() => {
 const get=id=>document.getElementById(id),make=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};let sequence=0,viewer='',datePopupCleanup=()=>{},datePopupBusy=()=>false;
 function datePopups(activity,series){
  const popup=make('aside',undefined,'date-mute-popup');popup.hidden=true;popup.id='date-mute-popup';popup.setAttribute('role','tooltip');document.body?.append(popup);
  let timer,anchor,pointerAnchor,focusAnchor,popupHovered=false,disposed=false;
  datePopupBusy=()=>!popup.hidden;
  const hide=()=>{clearTimeout(timer);popup.hidden=true;anchor?.removeAttribute?.('aria-describedby');anchor=null;pointerAnchor=null;focusAnchor=null;popupHovered=false;if(!disposed)scheduleRefresh();};
  const later=()=>{clearTimeout(timer);timer=setTimeout(()=>{if(!pointerAnchor&&!focusAnchor&&!popupHovered)hide();},180);};
  function position(){
   const r=anchor?.getBoundingClientRect?.()||{left:16,right:60,top:100,bottom:280},width=globalThis.innerWidth||1024,height=globalThis.innerHeight||768,gap=12;
   popup.style.maxHeight=Math.max(60,height-gap*2)+'px';const bounds=popup.getBoundingClientRect?.()||{width:360,height:300};
   let x,y;
   // Keep the popup outside the whole date column so it never steals its hover.
   if(width-r.right>=bounds.width+gap*2){x=r.right+gap;y=Math.max(gap,Math.min(r.top,height-bounds.height-gap));}
   else if(r.left>=bounds.width+gap*2){x=r.left-bounds.width-gap;y=Math.max(gap,Math.min(r.top,height-bounds.height-gap));}
   else {const above=Math.max(0,r.top-gap*2),below=Math.max(0,height-r.bottom-gap*2),useAbove=above>below,room=useAbove?above:below;popup.style.maxHeight=room+'px';x=Math.max(gap,Math.min(r.left,width-bounds.width-gap));y=useAbove?r.top-gap-Math.min(bounds.height,room):r.bottom+gap;}
   popup.style.left=x+'px';popup.style.top=y+'px';
  }
  function show(column,day){clearTimeout(timer);if(anchor===column&&!popup.hidden)return;anchor?.removeAttribute?.('aria-describedby');anchor=column;
   popup.replaceChildren(make('h3',day.heading),make('p',format(day.count)+' muted accounts','date-mute-total'));const max=Math.max(1,...day.locations.map(r=>r.count));
   if(!day.locations.length)popup.append(make('p','No recorded mutes for this date.'));
   for(const item of day.locations){const row=make('div',undefined,'date-mute-row'),caption=make('div',undefined,'date-mute-caption'),track=make('div',undefined,'date-mute-track'),fill=make('div');caption.append(make('span',item.label),make('strong',format(item.count)));fill.style.width=item.count/max*100+'%';track.append(fill);row.append(caption,track);popup.append(row);}
   popup.hidden=false;column.setAttribute('aria-describedby',popup.id);position();
  }
  [...activity.children].forEach((column,index)=>{column.onpointerenter=()=>{pointerAnchor=column;show(column,series.buckets[index]);};column.onfocus=()=>{focusAnchor=column;show(column,series.buckets[index]);};column.onpointerleave=()=>{if(pointerAnchor===column)pointerAnchor=null;later();};column.onblur=()=>{if(focusAnchor===column)focusAnchor=null;later();};column.onkeydown=e=>{if(e.key==='Escape')hide();};});
  popup.onpointerenter=()=>{popupHovered=true;clearTimeout(timer);};popup.onpointerleave=()=>{popupHovered=false;later();};const scroll=e=>{if(!popup.contains?.(e.target))hide();};const escape=e=>{if(e.key==='Escape')hide();};document.addEventListener?.('scroll',scroll,true);document.addEventListener?.('keydown',escape);globalThis.addEventListener?.('resize',hide);
  return ()=>{disposed=true;hide();popup.remove?.();datePopupBusy=()=>false;document.removeEventListener?.('scroll',scroll,true);document.removeEventListener?.('keydown',escape);globalThis.removeEventListener?.('resize',hide);};
 }
 const format=n=>n.toLocaleString(),percent=(a,b)=>b?Math.round(a/b*100)+'%':'—';
 function card(label,value,note){const box=make('article',undefined,'dash-kpi');box.append(make('p',label),make('strong',value),make('small',note));return box;}
 function bars(target,items,total,onSelect){const root=get(target);root.replaceChildren();if(!items.length){root.append(make('p','No muted accounts recorded yet.'));return;}
  const shown=items.slice(0,10);if(items.length>10)shown.push({label:'Other locations',count:items.slice(10).reduce((n,r)=>n+r.count,0),labels:items.slice(10).map(r=>r.label)});
  const max=Math.max(...shown.map(r=>r.count),1);
  for(const item of shown){const row=make('div',undefined,'dash-bar-row'),caption=make('div',undefined,'dash-bar-caption');const label=make('button',item.label,'dash-location-link');label.setAttribute('aria-label','View '+item.count+' muted accounts: '+item.label);label.onclick=()=>onSelect?.(item);caption.append(label,make('strong',format(item.count)+' · '+percent(item.count,total)));const track=make('div',undefined,'dash-track'),fill=make('div',undefined,'dash-fill');fill.style.width=item.count/max*100+'%';track.append(fill);row.append(caption,track);root.append(row);}
 }
 async function render(background=false){if(background===true&&datePopupBusy()){refreshPending=true;return;}if(background!==true)datePopupCleanup();const ticket=++sequence,data=await (globalThis.readSettingsViewState?.('dashboard')||chrome.storage.local.get(null));if(ticket!==sequence||get('dashboardPanel').hidden)return;if(background&&datePopupBusy()){refreshPending=true;return;}datePopupCleanup();
  const viewers=new Set();for(const key of Object.keys(data)){const m=key.match(/^(?:muteSnapshot|muteImport|muteEnrichment|mute|pendingAccount|allow|encounter):(\d+)(?::|$)/);if(m)viewers.add(m[1]);}if(data.lastMuteViewer)viewers.add(data.lastMuteViewer);
  viewer=viewer||data.lastMuteViewer||[...viewers][0]||'';const picker=get('dashViewer');picker.replaceChildren();for(const id of viewers)picker.append(new Option('X account …'+id.slice(-6),id));picker.value=viewer;picker.disabled=!viewers.size;
  const stats=dashboardMetrics(data,viewer),cards=get('dashKpis');cards.replaceChildren();
  cards.append(card('Muted accounts',format(stats.total),stats.partial?'Partial import; finish Sync from X.':'Latest snapshot + newer confirmed records'),card('Verified tool mutes',format(stats.origins.verified),percent(stats.origins.verified,stats.total)+' of currently recorded mutes'),card('Lookup success',stats.lookupSuccess===null?'—':Math.round(stats.lookupSuccess*100)+'%','Successful responses ÷ completed cached lookups'),card('Queued accounts',format(stats.pending),'Pending work for the selected X account'));
  get('dashScope').textContent='Local records only · '+(stats.snapshotAt?'Last complete mute sync: '+new Date(stats.snapshotAt).toLocaleString():stats.partial?'Incomplete mute import; totals may grow.':'No complete mute sync. Sync from X in Muted accounts for fuller coverage.')+' · Cache metrics are shared across your local X accounts.';
  const cooling=data.rateLimitUntil>Date.now(),health=get('dashHealth');health.className='dash-health'+(cooling||data.pauseReason?' dash-warning':'');
  health.textContent=!data.enabled?'Automatic muting is off. Queued accounts are retained.':cooling?'Rate-limit cooldown · automatic resume '+new Date(data.rateLimitUntil).toLocaleString():data.pauseReason?'Queue paused · '+data.pauseReason:stats.pending?'Queue active · location lookups use quota-aware pacing; mute operations retain 30-second spacing.':'Queue ready · no pending accounts for this X account.';
  globalThis.renderLocationHeatMap?.(data,viewer,get('dashMapField')?.value||'based');
  bars('dashLocations',get('dashGrouping').value==='regions'?stats.regions:stats.countries,stats.total,item=>openMutedLocationDetails(data,viewer,{labels:item.labels||[item.label],heading:item.label,mode:get('dashGrouping').value==='regions'?'regions':'countries'}));
  const segments=[['Verified tool',stats.origins.verified,'var(--blue)'],['Legacy / outside tool',stats.origins.legacy,'#8895a7'],['Older tool records',stats.origins.older,'#9b7ad4'],['Uncertain origin',stats.origins.uncertain,'#d99542']];
  const origin=get('dashOrigins');origin.replaceChildren();const donut=make('div',undefined,'dash-donut');let offset=0;const stops=segments.map(([,count,color])=>{const start=offset;offset+=stats.total?count/stats.total*100:0;return color+' '+start+'% '+offset+'%';});donut.style.background=stats.total?'conic-gradient('+stops.join(',')+')':'var(--line)';donut.setAttribute('role','img');donut.setAttribute('aria-label',segments.map(([label,count])=>label+': '+count).join(', '));const center=make('div');center.append(make('strong',format(stats.total)),make('small','muted'));donut.append(center);origin.append(donut);const legend=make('div',undefined,'dash-legend');for(const [label,count,color]of segments){const item=make('div'),dot=make('i');dot.style.background=color;item.append(dot,make('span',label),make('strong',format(count)));legend.append(item);}origin.append(legend);
  const activity=get('dashActivity'),series=muteDateActivity(data,viewer,get('dashActivityPeriod')?.value||'14days',get('dashActivityScope')?.value||'verified');activity.replaceChildren();activity.style.gridTemplateColumns='repeat('+series.buckets.length+',minmax(44px,1fr))';
  const max=Math.max(...series.buckets.map(d=>d.count),1);for(const day of series.buckets){const column=make('button',undefined,'dash-day');column.type='button';column.setAttribute('aria-label','View '+day.count+' muted accounts from '+day.heading);column.disabled=!day.count;column.onclick=()=>openMutedLocationDetails(data,viewer,{mode:'dates',heading:day.heading,start:day.start,end:day.end,verifiedOnly:series.verifiedOnly});const track=make('span',undefined,'dash-day-track'),bar=make('span');bar.style.height=day.count/max*100+'%';track.append(bar);column.append(make('strong',String(day.count)),track,make('small',day.label));activity.append(column);}
  datePopupCleanup=datePopups(activity,series);
  if(get('dashActivitySummary'))get('dashActivitySummary').textContent=series.shown.toLocaleString()+' currently muted accounts in this view. Click a date to inspect accounts and filter by country or region.';
  if(get('dashUndated')){const button=get('dashUndated');button.textContent='Date unavailable · '+series.undated.toLocaleString()+' accounts';button.disabled=!series.undated;button.onclick=()=>openMutedLocationDetails(data,viewer,{mode:'dates',heading:'Date unavailable',undated:true,verifiedOnly:series.verifiedOnly});}
  const coverage=get('dashCoverage');coverage.replaceChildren();const cacheParts=[['Location returned',stats.cache.known],['No location supplied by X',stats.cache.missing],['Lookup failed',stats.cache.failed],['Rate-limited / interrupted',stats.cache.waiting]];for(const [label,count]of cacheParts){const row=make('div',undefined,'dash-coverage-row');row.append(make('span',label),make('strong',format(count)));coverage.append(row);}
  const extra=get('dashInsights');extra.replaceChildren();extra.append(card('Mute location coverage',percent(stats.located,stats.total),'Muted accounts with a recorded location label'),card('Country disagreements',format(stats.mismatch),format(stats.comparable)+' muted accounts have two comparable country codes; this does not establish VPN use.'),card('Always allowed',format(stats.exceptions),'Local exceptions for this X account'),card('Cached accounts',format(stats.cacheTotal),'Stored results reused across future encounters'));
 }
 const tabs=[['rules','rulesTab','rulesPanel'],['muted','mutedTab','mutedPanel'],['dashboard','dashTab','dashboardPanel'],['replyDiscovery','replyDiscoveryTab','replyDiscoveryPanel'],['setup','setupTab','setupPanel'],['share','shareTab','sharePanel']];
 function tab(which){++sequence;clearTimeout(refreshTimer);refreshTimer=null;refreshPending=false;datePopupCleanup();for(const [name,button,panel]of tabs){const active=name===which;get(panel).hidden=!active;get(button).setAttribute('aria-selected',String(active));get(button).tabIndex=active?0:-1;}if(which==='dashboard')render();if(which==='share')globalThis.loadActivityShare?.();if(typeof CustomEvent!=='undefined')document.dispatchEvent(new CustomEvent('xflushx-tab-change'));}
 tabs.forEach(([name,button],index)=>{get(button).onclick=()=>tab(name);get(button).onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(index+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tab(tabs[next][0]);get(tabs[next][1]).focus();};});
 for(const id of ['dashActivityPeriod','dashActivityScope'])if(get(id))get(id).onchange=render;
 if(get('dashMapField'))get('dashMapField').onchange=render;
 get('dashGrouping').onchange=render;get('dashViewer').onchange=()=>{viewer=get('dashViewer').value;render();};
 let refreshTimer=null,refreshPending=false;
 function scheduleRefresh(){if(!refreshPending||refreshTimer!==null||get('dashboardPanel').hidden||document.hidden===true||datePopupBusy())return;refreshTimer=setTimeout(()=>{refreshTimer=null;if(get('dashboardPanel').hidden||document.hidden===true||datePopupBusy())return;refreshPending=false;render(true);},15000);}
 document.addEventListener?.('visibilitychange',scheduleRefresh);
 chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local'||get('dashboardPanel').hidden||!Object.keys(changes).some(key=>/^(?:accountId:|accountAvailability:|mute:|muteSnapshot:|muteImport:|muteEnrichment:|pendingAccount:|allow:|encounter:)/.test(key)||['enabled','pauseReason','rateLimitUntil','rules','locationAliases','locationCustom','missingLocationAction','muteLocationWarning','matchConnectedVia','lastMuteViewer'].includes(key)))return;
  refreshPending=true;scheduleRefresh();
 });
 tab(typeof location!=='undefined'&&location.hash==='#setup'?'setup':'rules');
})();
