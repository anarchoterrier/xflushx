// SPDX-License-Identifier: GPL-3.0-only
// Display cached facts only. This module never requests account information.
(() => {
 const identities=new Map(),records=new Map(),model=createLocationModel(),lightweight=globalThis.xflushxContentMode==='hybrid';
 let renderScheduled=false;
 function scheduleRender(){if(typeof setTimeout!=='function'){render();return;}if(renderScheduled)return;renderScheduled=true;setTimeout(()=>{renderScheduled=false;render();},30);}
 let config={locationAliases:{},locationCustom:[]};
 const labelFor=record=>locationTagPair(record,model);
 const hoverSelector='[data-testid="HoverCard"],[data-testid="UserHoverCard"],[data-testid="profile-hover-card"],#layers [role="tooltip"],[data-base-ui-focusable][data-open][data-side]';
 function renderHoverCards(){
  for(const card of document.querySelectorAll(hoverSelector)){
   const kind=card.getAttribute?.('data-testid');
   const basePopup=typeof card.getAttribute==='function'&&card.getAttribute('data-base-ui-focusable')!==null&&card.getAttribute?.('data-open')!==null&&card.getAttribute?.('data-side')!==null;
   if(basePopup&&card.closest?.('article'))continue;
   if(!['HoverCard','UserHoverCard','profile-hover-card'].includes(kind)&&card.getAttribute?.('role')!=='tooltip'&&!basePopup)continue;
   // Generic Base UI popups also serve other menus: require a visible
   // @handle and a matching profile link before treating one as a card.
   const popupHandles=basePopup?new Set([...card.querySelectorAll('span')].map(e=>e.textContent.trim().match(/^@([A-Za-z0-9_]{1,15})$/)?.[1]?.toLowerCase()).filter(Boolean)):null;
   let handle;
   for(const link of card.querySelectorAll('a[href]')){
    try{const url=new URL(link.href,location.href),match=url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/?$/);if(url.origin===location.origin&&match&&(!popupHandles||popupHandles.has(match[1].toLowerCase()))){handle=match[1].toLowerCase();break;}}catch{}
   }
   const id=handle&&identities.get(handle),record=id&&records.get(id);
   let footer=card.querySelector('[data-xflushx-hover-details]');
   if(!record){footer?.remove();continue;}
   const sample=card.querySelector('[data-testid="UserDescription"]')||[...card.querySelectorAll('span')].find(e=>/^@[A-Za-z0-9_]{1,15}$/.test(e.textContent.trim()))||card.querySelector('a[href]');
   const nativeStyle=sample&&typeof getComputedStyle==='function'?getComputedStyle(sample):null;
   const family=nativeStyle?.fontFamily||'"TwitterChirp",-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif';
   const size=nativeStyle?.fontSize||'15px',lineHeight=nativeStyle?.lineHeight||'1.4';
   const pair=labelFor(record),signature=JSON.stringify([id,record.label,record.connectedVia,record.locationDataVersion,record.status,pair.text,pair.red,family,size,lineHeight]);
   if(footer?.getAttribute('data-xflushx-hover-details')===signature)continue;
   if(!footer){footer=document.createElement('section');card.append(footer);}
   footer.setAttribute('data-xflushx-hover-details',signature);footer.setAttribute('aria-label','Cached account location details');
   footer.style.cssText='padding:12px 16px;box-sizing:border-box;min-width:0;border-top:1px solid color-mix(in srgb,currentColor 16%,transparent);color:inherit;font-family:'+family+';font-size:'+size+';line-height:'+lineHeight+';font-weight:400;';
   footer.replaceChildren();
   const heading=document.createElement('div');heading.textContent='Location details · '+pair.text;heading.style.cssText='font-size:.9em;font-weight:650;line-height:1.35;margin-bottom:10px;'+(pair.red?'color:light-dark(#a92342,#ff9bab);':'');footer.append(heading);
   for(const [label,value]of [['Account based in',record.label||'Not provided'],['Connected via',record.connectedVia||(record.locationDataVersion===2?'Not provided':'Not yet checked')]]){
    const row=document.createElement('div');row.style.cssText='display:grid;grid-template-columns:max-content minmax(0,1fr);align-items:baseline;column-gap:12px;margin-top:6px;font-size:.85em;line-height:1.4;min-width:0;';
    const name=document.createElement('span');name.textContent=label;name.style.cssText='opacity:.65;white-space:nowrap;';
    const text=document.createElement('strong');text.textContent=value;text.setAttribute('title',value);text.style.cssText='min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:500;';row.append(name,text);footer.append(row);
   }
   const note=document.createElement('p');note.textContent='2 letters: country · 3 letters: region · WEB: Web interface. -- means not provided; XX means unrecognized or lookup unsuccessful.';note.style.cssText='margin:10px 0 0;opacity:.55;font-family:inherit;font-size:.72em;line-height:1.4;';footer.append(note);
  }
 }
 function placeRepostBadge(link,badge){
  const social=link.closest?.('[data-testid="socialContext"]')||link.querySelector('[data-testid="socialContext"]');
  if(!social||typeof document.createTreeWalker!=='function')return false;
  const walker=document.createTreeWalker(link,4);let text;
  while(text=walker.nextNode()){
   const match=text.nodeValue?.match(/\s+reposted$/i);if(!match)continue;
   // Keep X's name and suffix text; place our badge between them.
   const suffix=match.index===0?text:text.splitText(match.index);
   if(badge.nextSibling!==suffix)suffix.parentNode.insertBefore(badge,suffix);
   suffix.parentElement.style.display='inline';suffix.parentElement.style.whiteSpace='nowrap';
   link.style.display='inline-flex';link.style.flexDirection='row';link.style.alignItems='center';link.style.whiteSpace='nowrap';
   return true;
  }
  return false;
 }
 function render(){
  if(document.hidden)return;
  const quotes=globalThis.xflushxQuoteAuthors?.()||[],handled=new Set();
  // New X headers lack User-Name markers; an article can contain several
  // independent authors. Inspect their display-name anchors individually.
  const names=[...document.querySelectorAll('article a[href]')].filter(link=>link.href&&link.querySelector('[dir="auto"]')&&!link.closest?.('[data-testid="tweetText"],[contenteditable="true"]'));
  const targets=[...names.map(link=>({block:link,direct:link})),...[...document.querySelectorAll('[data-testid="User-Name"],[data-testid="UserName"],[data-testid="UserCell"],article'),...quotes.map(q=>q.node)].map(block=>({block}))];
  for(const {block,direct}of targets){
   const quote=direct?null:quotes.find(q=>q.node===block);
   let link=quote?.name,handle=quote?.handle;
   for(const candidate of direct?[direct]:quote?[]:block.querySelectorAll('a[href]')){
    let url;try{url=new URL(candidate.href,location.href);}catch{continue;}
    const match=url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/?$/);
    if(url.origin===location.origin&&match&&candidate.textContent.trim()){
     link=candidate;handle=match[1].toLowerCase();break;
    }
   }
   if(!link||handled.has(link))continue;handled.add(link);
   const id=identities.get(handle),record=id&&records.get(id);
   let badge=link.querySelector('[data-xflushx-location]');
   if(!record){badge?.remove();continue;}
   const display=labelFor(record);
   if(!badge){
    badge=document.createElement('span');badge.setAttribute('data-xflushx-location','');
    // First name span contains the display name (including its emoji), while
    // verification and the @handle are later siblings in X's header layout.
    let name=quote?null:link.querySelector('span');
    // X can nest the name inside block/flex-column wrappers. Keep the
    // badge beside that wrapper, rather than adding a second line inside it.
    while(name?.parentElement&&name.parentElement!==link)name=name.parentElement;
    if(name)name.after(badge);else link.append(badge);
   }
   link.style.display='inline-flex';link.style.flexDirection='row';
   link.style.alignItems='center';link.style.flexWrap='nowrap';link.style.verticalAlign='middle';
   placeRepostBadge(link,badge);
   if(badge.textContent!==display.text)badge.textContent=display.text;
   const nameNodes=[...link.querySelectorAll('[dir="auto"],span')];
   const nativeName=quote?.name||nameNodes.find(node=>node.getAttribute?.('dir')==='auto')||nameNodes.find(node=>!node.hasAttribute?.('data-xflushx-location')&&node.textContent.trim());
   const nameStyle=nativeName&&typeof getComputedStyle==='function'?getComputedStyle(nativeName):null;
   const badgeFamily=nameStyle?.fontFamily||'"TwitterChirp",-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif';
   const palette=display.red?'color:light-dark(#a92342,#ff9bab);background:rgba(231,68,85,.12);border:1px solid rgba(231,68,85,.22);':'color:inherit;background:color-mix(in srgb,currentColor 7%,transparent);border:1px solid color-mix(in srgb,currentColor 14%,transparent);';
   badge.style.cssText='display:inline-flex;flex-shrink:0;align-items:center;vertical-align:middle;font-weight:700;font-size:11px;line-height:16px;letter-spacing:.35px;padding:0 6px;border-radius:6px;margin-inline:5px 2px;white-space:nowrap;font-variant-numeric:tabular-nums;font-style:normal;font-family:'+badgeFamily+';'+palette;
   const explanation='Account based in: '+(record.label||'not provided')+'; Connected via: '+(record.connectedVia||(record.locationDataVersion===2?'not provided':'not yet checked'))+'. Two letters identify a country; three letters identify a region. WEB means Web interface; -- means not provided; XX means unrecognized or lookup unsuccessful.';
   badge.removeAttribute?.('title');badge.setAttribute('aria-label',display.text+'. '+explanation);
  }
  renderHoverCards();
 }
 window.addEventListener('message',event=>{
  if(event.source!==window||event.origin!==location.origin||event.data?.source!=='xlc-identity-v1')return;
  const {handle,userId}=event.data;if(typeof handle!=='string'||!/^[A-Za-z0-9_]{1,15}$/.test(handle)||typeof userId!=='string'||!/^\d{1,25}$/.test(userId))return;
  const name=handle.toLowerCase();if(identities.get(name)===userId)return;
  identities.set(name,userId);
  if(lightweight&&!records.has(userId))chrome.storage.local.get('accountId:'+userId,data=>{if(data['accountId:'+userId])records.set(userId,data['accountId:'+userId]);scheduleRender();});
  scheduleRender();
 });
 chrome.storage.local.get(lightweight?{locationAliases:{},locationCustom:[]}:null,data=>{
  config={locationAliases:data.locationAliases||{},locationCustom:data.locationCustom||[]};model.configure(config);
  if(!lightweight)for(const [key,value]of Object.entries(data))if(key.startsWith('accountId:'))records.set(key.slice(10),value);
  render();
 });
 chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=='local')return;
  if(!Object.keys(changes).some(key=>key.startsWith('accountId:')||key==='locationAliases'||key==='locationCustom'))return;
  for(const [key,change]of Object.entries(changes)){
   if(key.startsWith('accountId:')){const id=key.slice(10);if(!lightweight||[...identities.values()].includes(id)||records.has(id))change.newValue?records.set(id,change.newValue):records.delete(id);}
   else if(key==='locationAliases'||key==='locationCustom')config[key]=change.newValue||(key==='locationCustom'?[]:{});
  }
  model.configure(config);scheduleRender();
 });
 document.addEventListener?.('visibilitychange',()=>{if(!document.hidden)scheduleRender();});
 setInterval(render,1500);
 // Native hover cards are short-lived: update on insertion, not just the poll.
 if(typeof MutationObserver!=='undefined'){
  let scheduled=false;
  const observer=new MutationObserver(()=>{if(scheduled)return;scheduled=true;setTimeout(()=>{scheduled=false;renderHoverCards();},50);});
  const start=()=>{if(document.documentElement)observer.observe(document.documentElement,{childList:true,subtree:true});};
  if(document.documentElement)start();else document.addEventListener('DOMContentLoaded',start,{once:true});
 }
})();
