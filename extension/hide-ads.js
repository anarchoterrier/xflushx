// SPDX-License-Identifier: GPL-3.0-only
(() => {
 let enabled=true,scheduled=false;const pending=new Set(),hidden=new Set();
 const style=document.createElement('style');style.textContent='article[data-xflushx-ad-hidden]{display:none!important}';
 function profile(link){try{const u=new URL(link.href,location.href);return u.origin===location.origin&&/^\/[A-Za-z0-9_]{1,15}\/?$/.test(u.pathname)?u.pathname.replace(/\/$/,'').toLowerCase():null;}catch{return null;}}
 function sameRow(a,b){const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return x.width>0&&x.height>0&&y.width>0&&y.height>0&&Math.abs((x.top+x.height/2)-(y.top+y.height/2))<=12;}
 function isAd(article){
  const links=[...article.querySelectorAll('a[href]')].filter(a=>a.closest('article')===article);
  for(const marker of links){
   if(marker.textContent.trim()!=='Ad'||!marker.classList.contains('text-secondary')||marker.closest('[data-testid="tweetText"],[data-testid="quoteTweet"],[data-testid="quotedTweet"]'))continue;
   const account=profile(marker);if(!account)continue;
   const author=links.find(a=>a!==marker&&profile(a)===account&&a.textContent.trim()&&a.textContent.trim()!=='Ad'&&sameRow(marker,a));
   if(!author)continue;
   const timestamp=links.find(a=>{try{const u=new URL(a.href,location.href);return u.origin===location.origin&&u.pathname.toLowerCase().startsWith(account+'/status/')&&/^\d+\/?$/.test(u.pathname.slice((account+'/status/').length))&&sameRow(marker,a);}catch{return false;}});
   // Some ads omit a timestamp. The independently matching @handle still
   // identifies the header; body links are below it and fail sameRow.
   const handle=links.find(a=>a!==marker&&profile(a)===account&&/^@[A-Za-z0-9_]{1,15}$/.test(a.textContent.trim())&&sameRow(marker,a));
   if(timestamp||handle)return true;
  }
  return false;
 }
 function check(article){
  if(!article.isConnected){hidden.delete(article);return;}
  // Temporarily reveal our own hidden post to measure its current header.
  // This also avoids hiding an organic post when X recycles the same node.
  article.removeAttribute('data-xflushx-ad-hidden');
  if(enabled&&isAd(article)){
   article.setAttribute('data-xflushx-ad-hidden','');hidden.add(article);
   for(const video of article.querySelectorAll('video'))if(!video.paused)video.pause();
  }else hidden.delete(article);
 }
 function queue(node){
  if(node.nodeType!==1)return;
  const article=node.closest('article');if(article)pending.add(article);
  for(const item of node.querySelectorAll('article'))pending.add(item);
 }
 function schedule(){if(scheduled)return;scheduled=true;setTimeout(()=>{scheduled=false;for(const article of pending)check(article);pending.clear();for(const article of hidden)if(!article.isConnected)hidden.delete(article);},50);}
 function apply(){
  if(enabled){if(!style.isConnected)(document.head||document.documentElement).append(style);for(const article of document.querySelectorAll('article'))pending.add(article);schedule();}
  else{for(const article of hidden)article.removeAttribute('data-xflushx-ad-hidden');hidden.clear();style.remove();}
 }
 const observer=new MutationObserver(changes=>{
  if(!enabled)return;
  for(const change of changes){queue(change.target.nodeType===3?change.target.parentElement:change.target);for(const node of change.addedNodes||[])queue(node);}
  if(pending.size)schedule();
 });
 function start(){observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['href','class']});apply();}
 chrome.storage.local.get({hideAdvertisements:true},settings=>{enabled=settings.hideAdvertisements===true;if(document.documentElement)start();else document.addEventListener('DOMContentLoaded',start,{once:true});});
 chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.hideAdvertisements){enabled=changes.hideAdvertisements.newValue!==false;if(document.documentElement)apply();}});
})();
