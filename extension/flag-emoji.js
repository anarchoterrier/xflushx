// SPDX-License-Identifier: GPL-3.0-only
// Render only unambiguous two-character regional-indicator runs in account names.
(() => {
 const supported=new Set(globalThis.XFLUSHX_FLAG_CODES||[]);
 globalThis.xflushxFlagRuns=function(text){
  const found=[];
  // Keep joiners/selectors inside a run so they cannot disguise a longer word.
  for(const match of text.matchAll(/[\u{1F1E6}-\u{1F1FF}\uFE0E\uFE0F\u200B-\u200D\u2060]+/gu)){
   const chars=[...match[0]];if(chars.length!==2||chars.some(c=>c.codePointAt(0)<0x1f1e6||c.codePointAt(0)>0x1f1ff))continue;
   const code=chars.map(c=>String.fromCharCode(c.codePointAt(0)-0x1f1e6+65)).join('');
   if(supported.has(code))found.push({index:match.index,length:match[0].length,code,emoji:match[0]});
  }
  for(const match of text.matchAll(/\u{1F3F4}([\u{E0020}-\u{E007E}]+)\u{E007F}/gu)){const tag=[...match[1]].map(c=>String.fromCharCode(c.codePointAt(0)-0xe0000)).join('');if(tag==='gbwls')found.push({index:match.index,length:match[0].length,code:'GB-WLS',emoji:match[0]});}
  return found.sort((a,b)=>a.index-b.index);
 };
 if(typeof document==='undefined')return;
 const containers=new Set(),failed=new WeakSet(),plainNames=new WeakSet();let scheduled=false,stopped=false,observer=null,timer=null;
 function stop(){stopped=true;scheduled=false;containers.clear();observer?.disconnect();if(timer!==null&&typeof clearTimeout==='function')clearTimeout(timer);timer=null;document.removeEventListener?.('DOMContentLoaded',start);}
 function alive(){if(stopped)return false;try{if(!chrome.runtime?.id){stop();return false;}return true;}catch{stop();return false;}}
 const contexts='article,[data-testid="User-Name"],[data-testid="UserName"],[data-testid="UserCell"],[data-testid="HoverCard"],[data-testid="UserHoverCard"],[data-testid="profile-hover-card"],[data-base-ui-focusable][data-open][data-side]';
 const excluded='[data-xflushx-flag],[data-xflushx-location],script,style,textarea,input,[contenteditable="true"],[data-testid="tweetText"]';
 let regionNames;try{regionNames=new Intl.DisplayNames(['en'],{type:'region'});}catch{}
 function eligible(link){
  if(!link?.isConnected||!link.closest(contexts)||link.closest(excluded))return false;
  if(plainNames.has(link))return true;
  try{const u=new URL(link.href,location.href);return u.origin===location.origin&&/^\/[A-Za-z0-9_]{1,15}\/?$/.test(u.pathname)&&!link.textContent.trim().startsWith('@');}catch{return false;}
 }
 function render(link){
  if(!alive()||!eligible(link))return;
  const walker=document.createTreeWalker(link,4),nodes=[];let node,text='';
  while(node=walker.nextNode()){
   if(node.parentElement?.closest(excluded)||failed.has(node))continue;
   nodes.push({node,start:text.length,end:text.length+node.nodeValue.length});text+=node.nodeValue;
  }
  // Inspect the entire name before replacing any leaf: USES split into nested
  // spans must not become US + ES. Pairs split across leaves are left intact.
  const runs=xflushxFlagRuns(text);if(!runs.length)return;
  for(const part of nodes){
   const matches=runs.filter(r=>r.index>=part.start&&r.index+r.length<=part.end);if(!matches.length)continue;
   const fragment=document.createDocumentFragment(),value=part.node.nodeValue;let cursor=0;
   for(const run of matches){
    const index=run.index-part.start;if(index>cursor)fragment.append(document.createTextNode(value.slice(cursor,index)));
    const span=document.createElement('span'),original=document.createElement('span'),image=document.createElement('img');
    span.setAttribute('data-xflushx-flag',run.code);span.setAttribute('role','img');span.setAttribute('aria-label',(run.code==='GB-WLS'?'Wales':regionNames?.of(run.code)||run.code)+' flag');
    span.style.cssText='display:inline-block;white-space:nowrap;line-height:1;vertical-align:-.1em;';
    // Retain original Unicode for copying and for other identity/name readers.
    original.textContent=run.emoji;original.setAttribute('aria-hidden','true');original.style.cssText='font-size:0;letter-spacing:0;';
    image.alt='';image.setAttribute('aria-hidden','true');image.draggable=false;
    image.style.cssText='display:inline-block;width:1em;height:1em;max-width:none;object-fit:contain;vertical-align:baseline;';
    image.onerror=()=>{const fallback=document.createTextNode(run.emoji);failed.add(fallback);span.replaceWith(fallback);};
    try{image.src=chrome.runtime.getURL('flags/'+run.code+'.svg');}catch{stop();return;}span.append(original,image);fragment.append(span);cursor=index+run.length;
   }
   if(cursor<value.length)fragment.append(document.createTextNode(value.slice(cursor)));part.node.replaceWith(fragment);
  }
 }
 function queue(root){
  if(!alive()||!root)return;if(root.nodeType===3)root=root.parentElement;if(!root)return;
  const link=root.closest?.('a[href]');if(link)containers.add(link);
  for(const item of root.querySelectorAll?.('a[href]')||[])if(eligible(item))containers.add(item);
  if(scheduled||!containers.size&&!xflushxFlagRuns(root.textContent||root.documentElement?.textContent||'').length)return;scheduled=true;timer=setTimeout(()=>{timer=null;scheduled=false;if(!alive())return;for(const card of document.querySelectorAll('[data-testid="UserName"],[data-testid="User-Name"],[data-testid="HoverCard"],[data-testid="UserHoverCard"],[data-testid="profile-hover-card"],[data-base-ui-focusable][data-open][data-side]')){const hasHandle=[...card.querySelectorAll('span')].some(s=>/^@[A-Za-z0-9_]{1,15}$/.test(s.textContent.trim()));const name=card.querySelector?.('[dir="auto"]');if(hasHandle&&name&&!name.textContent.trim().startsWith('@')){plainNames.add(name);if(eligible(name))containers.add(name);}}for(const row of globalThis.xflushxQuoteAuthors?.()||[]){if(row.name){plainNames.add(row.name);if(eligible(row.name))containers.add(row.name);}}for(const item of containers){if(!alive())break;render(item);}containers.clear();},75);
 }
 function start(){if(!alive())return;observer=new MutationObserver(changes=>{for(const change of changes){queue(change.target);for(const node of change.addedNodes||[])queue(node);}});observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['href']});queue(document);}
 if(document.documentElement)start();else document.addEventListener('DOMContentLoaded',start,{once:true});
})();
