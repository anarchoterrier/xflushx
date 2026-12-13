// SPDX-License-Identifier: GPL-3.0-only
(() => {
 const identities=new Map();let active=null,scheduled=false;
 window.addEventListener('message',event=>{
  if(event.source!==window||event.origin!==location.origin||event.data?.source!=='xlc-identity-v1')return;
  const {handle,userId}=event.data;if(typeof handle==='string'&&/^[A-Za-z0-9_]{1,15}$/.test(handle)&&typeof userId==='string'&&/^\d{1,25}$/.test(userId))identities.set(handle.toLowerCase(),userId);
 });
 function profile(link){try{const u=new URL(link.href,location.href);return u.origin===location.origin&&/^\/[A-Za-z0-9_]{1,15}\/?$/.test(u.pathname)?u.pathname.split('/')[1]:null;}catch{return null;}}
 async function request(message){
  if(!chrome.runtime?.id)throw Error('Refresh this X tab after reloading the extension.');
  const result=await chrome.runtime.sendMessage(message);if(!result||result.error)throw Error(result?.error||'No response from the extension.');return result;
 }
 function textOf(node){
  if(node.nodeType===3)return node.nodeValue;
  if(node.nodeType!==1)return '';
  if(node.hasAttribute('data-xflushx-location')||node.hasAttribute('data-xflushx-hover-details'))return '';
  if(node.tagName==='IMG')return node.alt||'';if(node.tagName==='BR')return '\n';
  return [...node.childNodes].map(textOf).join('');
 }
 function extract(article){
  const links=[...article.querySelectorAll('a[href]')].filter(a=>a.closest('article')===article);
  let status;
  for(const a of links){try{const u=new URL(a.href,location.href),m=u.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,25})\/?$/);if(u.origin===location.origin&&m){status={link:a,handle:m[1],postId:m[2]};break;}}catch{}}
  if(!status)throw Error('Could not identify this post. Open the individual post and try again.');
  const handle=status.handle,author=links.find(a=>profile(a)?.toLowerCase()===handle.toLowerCase()&&a.textContent.trim()&&!a.textContent.trim().startsWith('@')&&a.textContent.trim()!=='Ad');
  if(!author)throw Error('Could not read the post author.');
  let header=author;while(header.parentElement&&header!==article&&!header.contains(status.link))header=header.parentElement;
  if(header===article)header=author.parentElement;
  const original=article.querySelector('[data-testid="tweetText"]');
  const candidates=original?[original]:[...article.querySelectorAll('[dir="auto"]')].filter(node=>{
   if(header.contains(node)||node.contains(header)||node.closest('button,[role="button"],[role="group"],a,[data-xflushx-hover-details]'))return false;
   if(node.querySelector('button,[role="button"],video'))return false;
   return node.textContent.trim();
  });
  const body=candidates.filter(node=>!candidates.some(other=>other!==node&&other.contains(node))).map(textOf).map(t=>t.trim()).filter(Boolean).join('\n\n');
  if(body.length>20000)throw Error('This post is too long to export as one PNG.');
  const avatar=[...article.querySelectorAll('img')].find(img=>/\/(?:profile_images|default_profile_images)\//.test(img.currentSrc||img.src));
  const media=[],seen=new Set();
  function add(url,video=false){try{const u=new URL(url,location.href);if(u.protocol!=='https:'||u.hostname!=='pbs.twimg.com'||!/^\/(media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(u.pathname))return;const key=u.origin+u.pathname;if(!seen.has(key)){seen.add(key);media.push({url:u.href,video});}}catch{}}
  for(const img of article.querySelectorAll('img'))add(img.currentSrc||img.src,/video_thumb\//.test(img.src));
  for(const video of article.querySelectorAll('video'))if(video.poster)add(video.poster,true);
  if(!body&&!media.length)throw Error('Could not read the visible post text or images. Expand the post and try again.');
  const nativeTime=status.link.querySelector('time')||article.querySelector('time');
  return {handle,postId:status.postId,name:textOf(author).trim(),text:body,avatar:avatar?.currentSrc||avatar?.src||'',media,time:globalThis.xflushxPostDate(status.postId,nativeTime?.getAttribute('datetime'))};
 }
 async function screenshot(post){
  const id=identities.get(post.handle.toLowerCase());
  const data=id?await chrome.storage.local.get(['accountId:'+id,'locationAliases','locationCustom']):{};
  const record=id&&data['accountId:'+id];post.country='Location not cached';
  if(record&&record.userId===id&&['known','missing'].includes(record.status)){
   const model=createLocationModel();model.configure({locationAliases:data.locationAliases||{},locationCustom:data.locationCustom||[]});
   post.country=locationTagPair(record,model).text+' · '+(record.label||'Location not provided');
  }
  const base64=await xflushxRenderPostScreenshot(post,async url=>{
   const result=await request({type:'post-screenshot-asset',url});const bytes=Uint8Array.from(atob(result.base64),c=>c.charCodeAt(0));return createImageBitmap(new Blob([bytes],{type:result.mime}));
  });
  await request({type:'post-screenshot-save',base64,handle:post.handle,postId:post.postId});
 }
 function augment(){
  if(!active||Date.now()-active.at>15000)return;
  const menus=[...document.querySelectorAll('[role="menu"],[data-base-ui-focusable][data-open][data-side]')];
  for(const menu of menus.filter(m=>!menus.some(other=>other!==m&&m.contains(other)))){
   const enclosing=menu.closest('article');
   if(enclosing&&enclosing!==active.article||menu.querySelector('[data-xflushx-screenshot]'))continue;
   // Adjacent menu items have no separator in textContent. Match an
   // individual item/label rather than word boundaries across the menu.
   const labels=[menu,...menu.querySelectorAll('[role="menuitem"],button,a,div,span')];
   const copyLabel=labels.slice().reverse().find(item=>/^copy\s+(?:post\s+)?link(?:\s+to\s+(?:this\s+)?post)?$/i.test(item.textContent.replace(/[\u200B-\u200D\uFEFF]/g,'').trim()));
   if(!copyLabel)continue;
   let nativeItem=copyLabel.closest('[role="menuitem"],button,a');
   if(!nativeItem||!menu.contains(nativeItem)){
    nativeItem=copyLabel;
    for(let node=copyLabel.parentElement;node&&node!==menu;node=node.parentElement){if(node.querySelector('svg')){nativeItem=node;break;}}
   }
   const insertionTarget=nativeItem.parentElement&&menu.contains(nativeItem.parentElement)?nativeItem.parentElement:menu;
   const nativeStyle=typeof getComputedStyle==='function'?getComputedStyle(nativeItem):null;
   const textStyle=typeof getComputedStyle==='function'?getComputedStyle(copyLabel):null;
   const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.setAttribute('data-xflushx-screenshot','');
   if(typeof nativeItem.className==='string')button.className=nativeItem.className;
   const family=textStyle?.fontFamily||'"TwitterChirp",-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif';
   button.style.cssText='display:flex;align-items:center;box-sizing:border-box;width:100%;margin:0;border:0;background:transparent;color:inherit;text-align:left;cursor:pointer;white-space:nowrap;flex-shrink:0;';
   const nativePadding=nativeStyle?.padding;
   button.style.padding=nativePadding&&nativePadding.split(/\s+/).some(value=>parseFloat(value)>0)?nativePadding:'12px 16px';button.style.gap=nativeStyle?.columnGap&&nativeStyle.columnGap!=='normal'?nativeStyle.columnGap:'12px';
   button.style.fontFamily=family;button.style.fontSize=textStyle?.fontSize||'15px';button.style.fontWeight=textStyle?.fontWeight||'700';button.style.lineHeight=textStyle?.lineHeight||'20px';button.style.fontStyle='normal';
   if(textStyle?.color)button.style.color=textStyle.color;
   const icon=xflushxMenuIcon('camera');
   const sampleIcon=nativeItem.querySelector('svg'),iconStyle=sampleIcon&&typeof getComputedStyle==='function'?getComputedStyle(sampleIcon):null;
   icon.style.width=iconStyle?.width||'20px';icon.style.height=iconStyle?.height||'20px';
   const label=document.createElement('span');label.textContent='Screenshot this post';label.style.cssText='font:inherit;color:inherit;';button.append(icon,label);
   button.onmouseenter=()=>button.style.background='color-mix(in srgb,currentColor 7%,transparent)';button.onmouseleave=()=>button.style.background='transparent';
   const post=active.post,extractionError=active.error;
   button.onclick=async event=>{event.preventDefault();event.stopPropagation();button.disabled=true;label.textContent='Creating PNG…';try{if(!post)throw Error(extractionError||'Could not read this post.');await screenshot({...post});label.textContent='PNG ready to save';}catch(error){label.textContent='Try screenshot again';button.disabled=false;button.title=error.message;const status=document.createElement('div');status.setAttribute('role','status');status.textContent=error.message;status.style.cssText='padding:8px 16px;max-width:280px;font-size:12px;color:inherit;';status.style.fontFamily=family;insertionTarget.append(status);}};
   insertionTarget.append(button);
   if(globalThis.xflushxScanPostReplies){const scan=document.createElement('button'),scanLabel=document.createElement('span');scan.type='button';scan.className=button.className;scan.setAttribute('role','menuitem');scan.setAttribute('data-xflushx-reply-scan','');scan.style.cssText=button.style.cssText;for(const key of ['padding','gap','fontFamily','fontSize','fontWeight','lineHeight','fontStyle','color'])scan.style[key]=button.style[key];const scanIcon=xflushxMenuIcon('scan');scanIcon.style.width=icon.style.width;scanIcon.style.height=icon.style.height;scanLabel.textContent='Scan reply accounts';scanLabel.style.cssText='font:inherit;color:inherit;';scan.append(scanIcon,scanLabel);scan.onmouseenter=()=>scan.style.background='color-mix(in srgb,currentColor 7%,transparent)';scan.onmouseleave=()=>scan.style.background='transparent';const article=active.article;scan.onclick=async event=>{event.preventDefault();event.stopPropagation();scan.disabled=true;scanLabel.textContent='Starting background scan…';try{const result=await xflushxScanPostReplies(post||article);scanLabel.textContent=result.state==='paused'?'Added · discovery is paused':'Scanning · see Reply discovery';}catch(error){scan.disabled=false;scanLabel.textContent='Try reply scan again';scan.title=error.message;}};insertionTarget.append(scan);}

  }
 }
 function schedule(){if(scheduled)return;scheduled=true;setTimeout(()=>{scheduled=false;augment();},40);}
 function remember(event){
  if(event.type==='keydown'&&!['Enter',' '].includes(event.key))return;
  const button=event.target.closest?.('button,[role="button"]'),article=button?.closest('article');if(!article)return;
  try{active={article,post:extract(article),at:Date.now()};schedule();}catch(error){active={article,post:null,error:error.message,at:Date.now()};schedule();}
 }
 document.addEventListener('click',remember,true);document.addEventListener('keydown',remember,true);
 const observer=new MutationObserver(()=>{if(active&&Date.now()-active.at<15000)schedule();});
 function start(){observer.observe(document.documentElement,{childList:true,subtree:true});}
 if(document.documentElement)start();else document.addEventListener('DOMContentLoaded',start,{once:true});
})();
