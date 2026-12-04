// SPDX-License-Identifier: GPL-3.0-only
(() => {
 let enabled=true,scheduled=false;const pending=new Set(),hidden=new Set(),rows=new Map(),promotions=new Map(),promoPending=new Set(),emptyRows=new Map();
 const style=document.createElement('style');style.textContent='article[data-xflushx-ad-hidden],[data-xflushx-premium-hidden]{display:none!important}[data-xflushx-ad-row],[data-xflushx-ad-wrapper],[data-xflushx-empty-row],[data-xflushx-empty-wrapper]{height:1px!important;min-height:1px!important;max-height:1px!important;margin-block:0!important;padding-block:0!important;border-block-width:0!important;overflow:hidden!important}';
 // Collapse both the timeline cell and its measured inner wrappers.
 // Keep a 1px measurement: virtualizers may ignore zero-height entries.
 // Never change shared list containers or manually rewrite row positions.
 function restoreRow(article){for(const node of rows.get(article)||[]){node.removeAttribute('data-xflushx-ad-row');node.removeAttribute('data-xflushx-ad-wrapper');}rows.delete(article);}
 function collapseRow(article){const row=article.parentElement?.closest('li[data-index],[data-testid="cellInnerDiv"]');if(!row)return;const posts=[...row.querySelectorAll('article')];if(posts.length!==1||posts[0]!==article)return;const targets=[row];for(let node=article.parentElement;node&&node!==row;node=node.parentElement){node.setAttribute('data-xflushx-ad-wrapper','');targets.push(node);}row.setAttribute('data-xflushx-ad-row','');rows.set(article,targets);}
 function restorePromotion(card){for(const node of promotions.get(card)||[])node.removeAttribute('data-xflushx-premium-hidden');promotions.delete(card);}
 function checkPromotion(link){
  if(!link?.isConnected||link.closest('article,[role="dialog"]')||/^\/i\/premium(?:_|\/|$)/.test(location.pathname||''))return;
  let url;try{url=new URL(link.href,location.href);}catch{return;}if(url.origin!==location.origin||url.pathname!=='/i/premium_sign_up')return;
  const card=link.parentElement;if(!card||card.querySelectorAll('article').length)return;
  const headings=[...card.querySelectorAll('h2')];if(headings.length!==1||headings[0].textContent.trim()!=='Subscribe to Premium')return;
  const targets=[card];let node=card;
  // Only collapse wrappers dedicated to this card, never a shared sidebar/list.
  for(let depth=0;depth<3;depth++){const parent=node.parentElement;if(!parent||!['DIV','SECTION','LI'].includes(parent.tagName)||parent.children.length!==1||parent.children[0]!==node)break;targets.push(parent);node=parent;}
  for(const target of targets)target.setAttribute('data-xflushx-premium-hidden','');promotions.set(card,targets);
 }
 function scanPromotions(root){if(!root)return;if(root.nodeType===1&&root.tagName==='A')checkPromotion(root);for(const link of root.querySelectorAll?.('a[href*="/i/premium_sign_up"]')||[])checkPromotion(link);}
 function restoreEmpty(row){const record=emptyRows.get(row);row.removeAttribute('data-xflushx-empty-row');record?.child.removeAttribute('data-xflushx-empty-wrapper');emptyRows.delete(row);}
 function emptyChild(row){
  if(!row.isConnected||row.children.length!==1||row.getAttribute?.('aria-busy')==='true')return null;
  const child=row.children[0];return child.tagName==='DIV'&&child.children.length===0&&!child.textContent.trim()&&child.classList.contains('flex')&&child.classList.contains('flex-col')&&!child.getAttribute?.('role')&&child.getAttribute?.('aria-busy')!=='true'?child:null;
 }
 function checkEmpty(row){
  const child=emptyChild(row),previous=emptyRows.get(row);
  if(previous&&(previous.child!==child||!child))restoreEmpty(row);
  if(!child||emptyRows.has(row))return;
  const record={child};emptyRows.set(row,record);
  setTimeout(()=>{if(!enabled||emptyRows.get(row)!==record)return;if(emptyChild(row)!==child){restoreEmpty(row);return;}row.setAttribute('data-xflushx-empty-row','');child.setAttribute('data-xflushx-empty-wrapper','');},1000);
 }
 function scanEmpty(root){const row=root.closest?.('li[data-index]');if(row)checkEmpty(row);for(const item of root.querySelectorAll?.('li[data-index]')||[])checkEmpty(item);}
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
  restoreRow(article);if(!article.isConnected){hidden.delete(article);return;}
  // Temporarily reveal our own hidden post to measure its current header.
  // This also avoids hiding an organic post when X recycles the same node.
  article.removeAttribute('data-xflushx-ad-hidden');
  if(enabled&&isAd(article)){
   article.setAttribute('data-xflushx-ad-hidden','');hidden.add(article);collapseRow(article);
   for(const video of article.querySelectorAll('video'))if(!video.paused)video.pause();
  }else hidden.delete(article);
 }
 function queue(node){
  if(node.nodeType!==1)return;scanEmpty(node);promoPending.add(node);if(node.parentElement)promoPending.add(node.parentElement);
  const article=node.closest('article');if(article)pending.add(article);
  for(const item of node.querySelectorAll('article'))pending.add(item);
 }
 function schedule(){if(scheduled)return;scheduled=true;setTimeout(()=>{scheduled=false;for(const row of [...emptyRows.keys()])if(!row.isConnected)restoreEmpty(row);for(const card of [...promotions.keys()]){restorePromotion(card);if(card.isConnected)scanPromotions(card);}for(const node of promoPending)scanPromotions(node);promoPending.clear();for(const article of pending)check(article);pending.clear();for(const article of hidden)if(!article.isConnected){restoreRow(article);hidden.delete(article);}},50);}
 function apply(){
  if(enabled){if(!style.isConnected)(document.head||document.documentElement).append(style);for(const article of document.querySelectorAll('article'))pending.add(article);scanPromotions(document);scanEmpty(document);schedule();}
  else{for(const article of hidden){restoreRow(article);article.removeAttribute('data-xflushx-ad-hidden');}hidden.clear();for(const card of [...promotions.keys()])restorePromotion(card);promoPending.clear();for(const row of [...emptyRows.keys()])restoreEmpty(row);style.remove();}
 }
 const observer=new MutationObserver(changes=>{
  if(!enabled)return;
  for(const change of changes){queue(change.target.nodeType===3?change.target.parentElement:change.target);for(const node of change.addedNodes||[])queue(node);}
  if(pending.size||promoPending.size)schedule();
 });
 function start(){observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['href','class']});apply();}
 chrome.storage.local.get({hideAdvertisements:true},settings=>{enabled=settings.hideAdvertisements===true;if(document.documentElement)start();else document.addEventListener('DOMContentLoaded',start,{once:true});});
 chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.hideAdvertisements){enabled=changes.hideAdvertisements.newValue!==false;if(document.documentElement)apply();}});
})();
