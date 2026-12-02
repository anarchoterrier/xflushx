// SPDX-License-Identifier: GPL-3.0-only
// Runs in the page world to stop scripted play() before sound begins.
(() => {
 let enabled=true;
 const approvals=new WeakMap();
 const nativePlay=HTMLMediaElement.prototype.play;
 function source(video){return video.src||video.currentSrc||('poster:'+(video.poster||''));}
 function allowed(video){
  const approval=approvals.get(video);if(!approval)return false;
  // Lazy players may assign their source only after the trusted play click.
  if(approval.pending){
   if(Date.now()>approval.until)return false;
   if(video.src||video.currentSrc){approval.source=source(video);approval.pending=false;}
   return true;
  }
  return approval.source===source(video);
 }
 function enforce(video){
  if(!enabled||!(video instanceof HTMLVideoElement)||!video.isConnected)return;
  if(video.hasAttribute('autoplay'))video.removeAttribute('autoplay');
  if(!allowed(video)&&!video.paused)video.pause();
 }
 HTMLMediaElement.prototype.play=function(...args){
  if(enabled&&this instanceof HTMLVideoElement&&this.isConnected&&!allowed(this)){
   enforce(this);
   // Suppress repeated autoplay attempts without generating rejected-promise noise.
   return Promise.resolve();
  }
  return Reflect.apply(nativePlay,this,args);
 };
 function playerFor(event){
  for(const node of event.composedPath()){
   if(!(node instanceof Element))continue;
   if(node instanceof HTMLVideoElement)return node;
   // Stop before a whole post/feed can authorize an unrelated player.
   if(node.matches('article,body,html,[data-href],a[href]'))break;
   const videos=node.querySelectorAll('video');
   if(videos.length===1)return videos[0];
   if(videos.length>1)break;
  }
 }
 function gesture(event){
  if(!enabled||!event.isTrusted)return;
  if(event.type==='pointerdown'&&event.button!==0)return;
  if(event.type==='keydown'&&![' ','Enter','MediaPlayPause'].includes(event.key))return;
  const video=playerFor(event);if(video)approvals.set(video,{source:source(video),pending:!video.src&&!video.currentSrc,until:Date.now()+1500});
 }
 window.addEventListener('pointerdown',gesture,true);
 window.addEventListener('keydown',gesture,true);
 // Native autoplay does not necessarily call the JavaScript play() wrapper.
 for(const name of ['play','playing','loadedmetadata','loadstart'])document.addEventListener(name,event=>enforce(event.target),true);
 document.addEventListener('pause',event=>approvals.delete(event.target),true);
 document.addEventListener('emptied',event=>approvals.delete(event.target),true);
 function scan(root){
  if(root instanceof HTMLVideoElement)enforce(root);
  for(const video of root.querySelectorAll?.('video')||[])enforce(video);
 }
 window.addEventListener('message',event=>{
  if(event.source!==window||event.origin!==location.origin||event.data?.source!=='xlc-feature-settings'||typeof event.data.preventVideoAutoplay!=='boolean')return;
  const next=event.data.preventVideoAutoplay;if(next===enabled)return;
  enabled=next;if(enabled)scan(document);
 });
 const observer=new MutationObserver(changes=>{
  if(!enabled)return;
  for(const change of changes){
   if(change.type==='attributes')enforce(change.target);
   else for(const node of change.addedNodes)scan(node);
  }
 });
 function start(){scan(document);observer.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['autoplay','src','poster']});}
 if(document.documentElement)start();else document.addEventListener('DOMContentLoaded',start,{once:true});
 window.postMessage({source:'xlc-settings-request'},location.origin);
})();
