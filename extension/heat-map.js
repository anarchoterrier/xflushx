// Keep Africa on the eastern side; order Europe callouts without crossing.
globalThis.layoutRegionCallouts=function(rows){const africa=new Set(['r002','r015','r011','r017','r014','r018','r142','r034','r030','r035','r143','r145','r009','r053','r054','r057','r061','x-australasia']),sorted=rows.slice().sort((a,b)=>a.point[0]-b.point[0]),western=new Set(['r019','r021','r013','r029','r005','x-north-america','r150','r151','r154','r155','r039']),left=[],right=[];sorted.forEach(row=>(western.has(row.id)?left:africa.has(row.id)||row.point[0]>=420?right:left).push(row));for(const side of [left,right]){side.sort((a,b)=>a.point[1]-b.point[1]||a.point[0]-b.point[0]||a.id.localeCompare(b.id));const europe=side.findIndex(r=>r.id==='r150'),east=side.findIndex(r=>r.id==='r151');if(europe>=0&&east>europe)[side[europe],side[east]]=[side[east],side[europe]];}const west=right.findIndex(r=>r.id==='r145'),east=right.findIndex(r=>r.id==='r030');if(west>=0&&east>=0&&west>east)[right[west],right[east]]=[right[east],right[west]];for(const id of ['r015','r002']){const i=right.findIndex(r=>r.id===id);if(i>=0)right.push(...right.splice(i,1));}return {left,right};};
// Read-only local encounter metrics. Broad regions never affect country colors.
globalThis.locationHeatMetrics=function(data,viewer,field='based'){
 const model=createLocationModel();model.configure(data);const countries=new Map(),regions=new Map(),anySeen=new Set();
 for(const key of Object.keys(data)){const m=key.match(/^encounter:\d+:(\d+)$/);if(m)anySeen.add(m[1]);}
 const ruleTargets=(data.rules||[]).map(rule=>{const target=model.resolve(rule.label);return target?new Set([target.id,...(rule.includeCountries?model.descendants(target.id).map(n=>n.id):[])]):new Set();});
 function matches(record){if(data.muteLocationWarning===true&&record.locationAccurate===false&&['known','missing'].includes(record.status))return true;if(record.status==='missing'&&data.missingLocationAction==='mute')return true;return recordLocations(record).some(value=>(value.field!=='Connected via'||data.matchConnectedVia!==false)&&ruleTargets.some(ids=>ids.has(model.resolve(value.label)?.id)));}
 const snapshot=data['muteSnapshot:'+viewer],listed=new Set((snapshot?.users||[]).map(u=>u.userId));let unlocated=0,excludedBundled=0,total=0;
 function muted(id){const log=data['mute:'+viewer+':'+id];if(snapshot&&snapshot.completedAt>=Math.max(log?.time||0,log?.lastSeenUnmutedAt||0))return listed.has(id);return log?.status==='muted'&&!(log.lastSeenUnmutedAt>log.time);}
 for(const [key,r]of Object.entries(data)){
  if(!key.startsWith('accountId:'))continue;const id=key.slice(10);if(id===viewer||!/^\d{1,25}$/.test(id)||r.userId&&r.userId!==id)continue;
  const seen=!!data['encounter:'+viewer+':'+id];if(!seen&&(r.source==='bundled'||anySeen.has(id))){if(r.source==='bundled')excludedBundled++;continue;}
  total++;if(r.status!=='known'&&r.status!=='missing'){unlocated++;continue;}
  const value=field==='via'?connectedLocation(r.connectedVia):r.label,node=model.resolve(value);if(!node){unlocated++;continue;}
  const groups=node.type==='country'?countries:regions;let row=groups.get(node.id);if(!row){row={id:node.id,label:node.label,total:0,muted:0,allowed:0,attention:0,queued:0,failed:0,toolMuted:0,muteDates:[],undatedMutes:0};groups.set(node.id,row);}row.total++;const isMuted=muted(id),exception=!!data['allow:'+viewer+':'+id],log=data['mute:'+viewer+':'+id];if(isMuted){row.muted++;if(log?.status==='muted'&&log.source==='tool')row.toolMuted++;const date=log?.status==='muted'&&!(log.lastSeenUnmutedAt>log.time)&&Number.isFinite(log.time)&&log.time>0&&log.time<=Date.now()?log.time:null;if(date)row.muteDates.push(date);else row.undatedMutes++;}if(exception)row.allowed++;if(!isMuted&&!exception&&!data['accountAvailability:'+id]&&matches(r))row.attention++;if(data['pendingAccount:'+viewer+':'+id])row.queued++;if(!isMuted&&['failed','interrupted'].includes(log?.status))row.failed++;
 }
 const rows=map=>[...map.values()].map(r=>({...r,percent:r.muted/r.total*100})).sort((a,b)=>b.total-a.total||a.label.localeCompare(b.label));
 return {countries:rows(countries),regions:rows(regions),total,unlocated,excludedBundled};
};
globalThis.heatMapMuteTimeline=function(row,period='month',now=Date.now()){
 const monthly=period==='year',length=monthly?12:period==='week'?7:30,today=new Date(now),buckets=[];today.setHours(0,0,0,0);
 for(let offset=length-1;offset>=0;offset--){const start=new Date(today);if(monthly){start.setDate(1);start.setMonth(start.getMonth()-offset);}else start.setDate(start.getDate()-offset);const end=new Date(start);if(monthly)end.setMonth(end.getMonth()+1);else end.setDate(end.getDate()+1);buckets.push({start:start.getTime(),end:Math.min(end.getTime(),now+1),count:0,label:start.toLocaleDateString('en-US',monthly?{month:'short',year:'numeric'}:{month:'short',day:'numeric'}),heading:start.toLocaleDateString('en-US',monthly?{month:'long',year:'numeric'}:{month:'short',day:'numeric',year:'numeric'})});}
 for(const time of row.muteDates||[]){const bucket=buckets.find(bucket=>time>=bucket.start&&time<bucket.end);if(bucket)bucket.count++;}
 return {buckets,shown:buckets.reduce((n,b)=>n+b.count,0),undated:row.undatedMutes||0,total:row.muted};
};
globalThis.heatMapPercent=value=>value==null?'—':value>0&&value<.1?'<0.1%':new Intl.NumberFormat('en-US',{maximumFractionDigits:1}).format(value)+'%';
globalThis.renderLocationHeatMap=function(data,viewer,field='based',options={}){
 const root=document.getElementById('dashMap');if(!root)return;
 const stats=options.metrics||locationHeatMetrics(data,viewer,field),model=createLocationModel();model.configure(data);
 const shapes=globalThis.XFLUSHX_MAP_SHAPES||[],shapeById=new Map(shapes.map(s=>[s.id,s])),countryById=new Map(stats.countries.map(r=>[r.id,r])),ns='http://www.w3.org/2000/svg';
 const make=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
 const svgNode=(tag,attrs={})=>{const e=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))e.setAttribute(k,String(v));return e;};
 root.mapTooltipCleanup?.();root.replaceChildren();const info=make('p','Point to a country or region callout to see its figures.','map-detail');info.setAttribute('aria-live','polite');
 const caption=row=>row.label+': '+row.muted.toLocaleString()+' of '+row.total.toLocaleString()+' encountered accounts muted ('+heatMapPercent(row.percent)+').' ;
 const tooltip=make('div',undefined,'map-tooltip');tooltip.hidden=true;tooltip.setAttribute('id','xflushx-map-tooltip');tooltip.setAttribute('role','dialog');tooltip.setAttribute('aria-modal','false');root.append(tooltip);
 let hideTimer=null,activeTarget=null;
 function cancelHide(){if(hideTimer!==null){clearTimeout(hideTimer);hideTimer=null;}}
 function hide(){cancelHide();tooltip.hidden=true;activeTarget?.removeAttribute?.('aria-describedby');activeTarget=null;}
 function position(target,event){
  const anchor=target.getBoundingClientRect?.()||{left:100,right:140,top:100,bottom:120},box=tooltip.getBoundingClientRect?.()||{width:330,height:400},width=globalThis.innerWidth||1200,height=globalThis.innerHeight||800;
  let x=Number.isFinite(event?.clientX)?event.clientX+16:anchor.right+12,y=Number.isFinite(event?.clientY)?event.clientY+16:anchor.top;
  if(x+box.width>width-12)x=(Number.isFinite(event?.clientX)?event.clientX:anchor.left)-box.width-16;
  tooltip.style.left=Math.max(12,Math.min(x,width-box.width-12))+'px';tooltip.style.top=Math.max(12,Math.min(y,height-box.height-12))+'px';
 }
 function show(row,target,event,region=false){
  cancelHide();activeTarget?.removeAttribute?.('aria-describedby');activeTarget=target;target.setAttribute('aria-describedby','xflushx-map-tooltip');tooltip.replaceChildren();tooltip.setAttribute('aria-label',row.label+' mute status');
  const heading=make('div',undefined,'map-tooltip-heading');heading.append(make('strong',row.label),make('span',heatMapPercent(row.total?row.percent:null),'map-tooltip-rate'));tooltip.append(heading);
  tooltip.append(make('p',(field==='via'?'Connected via':'Account based in')+(region?' · region label only':' · country'),'map-tooltip-sub'));
  const metrics=make('div',undefined,'map-tooltip-kpis');for(const [label,value]of [['Encountered',row.total],['Muted',row.muted],['Not muted',row.total-row.muted]]){const box=make('div');box.append(make('strong',value.toLocaleString()),make('span',label));metrics.append(box);}tooltip.append(metrics);
  const track=make('div',undefined,'map-tooltip-track'),fill=make('div');fill.style.width=(row.percent||0)+'%';track.append(fill);tooltip.append(track);
  const details=make('div',undefined,'map-tooltip-rows');for(const [label,value,warn]of [['Always allowed',row.allowed],['Needs attention',row.attention,true],['Queued',row.queued],['Failed / interrupted mutes',row.failed,true],['Tool mutes',row.toolMuted],['Legacy / other mutes',row.muted-row.toolMuted]]){const line=make('div',undefined,warn&&value?'map-tooltip-alert':'');line.append(make('span',label),make('strong',value.toLocaleString()));details.append(line);}tooltip.append(details);
  if(row.muted){const panel=make('section',undefined,'map-mute-timeline'),header=make('div',undefined,'map-mute-timeline-head'),period=make('select'),chart=make('div'),caption=make('p',undefined,'map-mute-timeline-caption');period.setAttribute('aria-label','Mute timeline period');for(const [value,text]of [['week','7 days'],['month','30 days'],['year','12 months']]){const option=make('option',text);option.value=value;period.append(option);}period.value='month';header.append(make('strong','Muted by date'),period);panel.append(header,chart,caption);tooltip.append(panel);
   function draw(){const result=heatMapMuteTimeline(row,period.value),max=Math.max(1,...result.buckets.map(bucket=>bucket.count)),summary=result.shown+' currently muted in this period'+(result.undated?' · '+result.undated+' dates unavailable':'');chart.replaceChildren();caption.textContent=summary;const graphic=svgNode('svg',{viewBox:'0 0 296 100',role:'group','aria-label':row.label+' currently muted accounts by recorded mute date'}),width=276/result.buckets.length;
    graphic.append(svgNode('line',{x1:10,x2:286,y1:84,y2:84,stroke:'var(--line)','stroke-width':1}));for(const [i,bucket]of result.buckets.entries()){const height=bucket.count?Math.max(3,bucket.count/max*66):1,bar=svgNode('rect',{x:10+i*width+1,y:84-height,width:Math.max(2,width-2),height,rx:1,fill:bucket.count?'var(--red)':'var(--line)',tabindex:bucket.count?'0':'-1',role:'img','aria-label':bucket.heading+': '+bucket.count+' muted accounts'});const detail=()=>caption.textContent=bucket.heading+' · '+bucket.count+' muted';bar.addEventListener('pointerenter',detail);bar.addEventListener('focus',detail);bar.addEventListener('pointerleave',()=>caption.textContent=summary);bar.addEventListener('blur',()=>caption.textContent=summary);graphic.append(bar);}const labels=make('div',undefined,'map-mute-timeline-labels');labels.append(make('span',result.buckets[0].label),make('span',result.buckets.at(-1).label));chart.append(graphic,labels);}
   period.onchange=draw;draw();
  }
  const note=!row.total?'No encountered accounts recorded.':region?'Region-only accounts; countries are counted separately.':'Needs attention means a current rule matches, no mute is confirmed, and no Always allowed exception exists.';
  tooltip.append(make('p',note,'map-tooltip-note'));
  if(row.total&&!data.enabled)tooltip.append(make('p','Automatic muting is off.','map-tooltip-note'));
  else if(data.rateLimitUntil>Date.now())tooltip.append(make('p','Queue cooling down; pending work resumes automatically.','map-tooltip-note'));
  else if(data.pauseReason)tooltip.append(make('p','Queue paused: '+data.pauseReason,'map-tooltip-note'));
  if(row.muted&&globalThis.openMutedLocationDetails){const button=make('button','View muted accounts','map-tooltip-open');button.onclick=()=>{hide();openMutedLocationDetails(data,viewer,{labels:[row.label],mode:field==='via'?'via':'countries',heading:row.label,encounteredOnly:true});};tooltip.append(button);}
  tooltip.hidden=false;info.textContent=caption(row)+(region?' Region label only; countries are counted separately.':'');position(target,event);
 }
 function bind(target,row,region=false){
  target.addEventListener('pointerenter',event=>show(row,target,event,region));target.addEventListener('pointermove',event=>{if(tooltip.hidden)show(row,target,event,region);else position(target,event);});
  target.addEventListener('pointerleave',event=>{if(tooltip.contains?.(event.relatedTarget))return;cancelHide();hideTimer=setTimeout(hide,100);});
  target.addEventListener('focus',event=>show(row,target,event,region));target.addEventListener('blur',event=>{if(!tooltip.contains?.(event.relatedTarget))hide();});
  target.addEventListener('keydown',event=>{if(event.key==='Escape')hide();if(['Enter',' '].includes(event.key)&&row.muted&&globalThis.openMutedLocationDetails){event.preventDefault();hide();openMutedLocationDetails(data,viewer,{labels:[row.label],mode:field==='via'?'via':'countries',heading:row.label,encounteredOnly:true});}});
  target.addEventListener('click',event=>{if(row.muted&&globalThis.openMutedLocationDetails){hide();openMutedLocationDetails(data,viewer,{labels:[row.label],mode:field==='via'?'via':'countries',heading:row.label});}else show(row,target,event,region);});
 }
 tooltip.addEventListener('pointerenter',cancelHide);tooltip.addEventListener('pointerleave',hide);tooltip.addEventListener('keydown',event=>{if(event.key==='Escape')hide();});
 const onScroll=event=>{if(!tooltip.contains?.(event.target))hide();};globalThis.addEventListener?.('scroll',onScroll,true);globalThis.addEventListener?.('resize',hide);root.mapTooltipCleanup=()=>{hide();globalThis.removeEventListener?.('scroll',onScroll,true);globalThis.removeEventListener?.('resize',hide);};
 const anchors={r002:[20,0],r015:[15,25],r011:[0,10],r017:[20,0],r014:[38,-2],r018:[24,-25],r019:[-80,15],r021:[-110,45],r013:[-90,15],r029:[-75,20],r142:[85,35],r034:[78,22],r030:[110,35],r035:[108,5],r143:[65,42],r145:[45,30],r150:[20,55],r151:[40,54],r154:[18,65],r155:[8,49],r039:[15,40],r009:[145,-25],r053:[140,-27],r054:[160,-10],r057:[150,7],r061:[-150,-15],'x-north-america':[-105,40],'x-australasia':[140,-27]};
 function anchor(id){if(anchors[id])return [(anchors[id][0]+180)/360*840,(85-anchors[id][1])/145*420];const children=model.descendants(id).map(n=>shapeById.get(n.id)).filter(Boolean);return children.length?[children.reduce((n,s)=>n+s.x,0)/children.length,children.reduce((n,s)=>n+s.y,0)/children.length]:[420,210];}
 const callouts=stats.regions.map(r=>({...r,point:anchor(r.id)}));
 const {left,right}=layoutRegionCallouts(callouts);
 const H=Math.max(540,Math.max(left.length,right.length)*76+60),mapY=(H-420)/2;
 const svg=svgNode('svg',{viewBox:'0 0 1200 '+H,role:'group','aria-label':'Percentage of encountered accounts muted by country, with separate region-only callouts'}),map=svgNode('g',{transform:'translate(180 '+mapY+')'});
 const palette=['#dbe9f5','#efb7c3','#e47b93','#ce4469','#a51e47'];
 for(const shape of shapes){
  const row=countryById.get(shape.id),known=model.nodes().find(n=>n.id===shape.id),label=known?.label||shape.name;
  const path=svgNode('path',{d:shape.d,fill:row?palette[Math.min(4,Math.floor(row.percent/25))]:'var(--map-empty)','fill-rule':'evenodd',class:'map-country',stroke:'var(--surface)','stroke-width':.55,'aria-label':row?caption(row):label+': no encountered accounts'});
  if(row)path.setAttribute('tabindex','0');
  bind(path,row||{id:shape.id,label,total:0,muted:0,percent:null,allowed:0,attention:0,queued:0,failed:0,toolMuted:0});map.append(path);
 }
 svg.append(map);
 for(const [rows,isRight]of [[left,false],[right,true]])rows.forEach((row,index)=>{
  const x=isRight?1028:10,y=30+index*76,anchorX=180+row.point[0],anchorY=mapY+row.point[1],edgeX=isRight?1015:174;
  let leader='M'+anchorX+','+anchorY+'L'+edgeX+','+(y+22)+'L'+(isRight?1023:168)+','+(y+22);
  if(isRight&&row.id==='r015'){const lane=anchorX+85;leader='M'+anchorX+','+anchorY+'L'+lane+','+(anchorY+110)+'L'+lane+','+(y+22)+'L1023,'+(y+22);}
  if(isRight&&row.id==='r002')leader='M'+anchorX+','+anchorY+'L'+anchorX+','+(y+22)+'L1023,'+(y+22);
  const group=svgNode('g',{class:'map-callout',tabindex:'0','aria-label':caption(row)}),line=svgNode('path',{'data-region-id':row.id,d:leader,fill:'none',stroke:'var(--sub)','stroke-width':1.2});
  svg.append(line,svgNode('circle',{cx:anchorX,cy:anchorY,r:3,fill:'var(--blue)'}));
  const words=row.label.split(' ');let first='',second='';for(const word of words){if(!second&&(first+' '+word).trim().length<=23)first=(first+' '+word).trim();else second=(second+' '+word).trim();}
  const label=svgNode('text',{x,y:y+8,fill:'var(--text)','font-size':13,'font-weight':650});label.textContent=first;group.append(label);
  if(second){const sub=svgNode('text',{x,y:y+24,fill:'var(--text)','font-size':13,'font-weight':650});sub.textContent=second;group.append(sub);}
  const value=svgNode('text',{x,y:y+(second?43:29),fill:'var(--sub)','font-size':12});value.textContent=row.muted+' / '+row.total+' muted · '+heatMapPercent(row.percent);group.append(value);
  bind(group,row,true);svg.append(group);
 });
 const stage=make('div',undefined,'map-stage');stage.append(svg);root.append(stage);
 const legend=make('div',undefined,'map-legend');legend.append(make('span','0% muted'),make('i',undefined,'map-scale'),make('span','100% muted'),make('span','No encounters','map-empty-label'));root.append(legend,info);
 root.append(make('p',stats.total.toLocaleString()+' encountered or historically looked-up accounts · '+stats.unlocated.toLocaleString()+' without a usable '+(field==='via'?'Connected via':'Account based in')+' location. Untouched bundled entries are excluded.','footnote'));
 const small=stats.countries.filter(r=>!shapeById.has(r.id));if(small.length){const details=make('details'),summary=make('summary','Small countries / areas not visible at this map scale · '+small.length);details.append(summary);for(const row of small)details.append(make('p',caption(row)));root.append(details);}
};
