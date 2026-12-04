// Forward only validated public follower counts; never request profiles.
(() => {
 const pending=new Map();let scheduled=false;
 async function flush(){
  scheduled=false;const rows=[...pending].map(([userId,followersCount])=>({userId,followersCount}));pending.clear();
  for(let n=0;n<rows.length;n+=100){try{if(!chrome.runtime?.id)return;await chrome.runtime.sendMessage({type:'observe-followers',accounts:rows.slice(n,n+100)});}catch{return;}}
 }
 window.addEventListener('message',event=>{
  if(event.source!==window||event.origin!==location.origin||event.data?.source!=='xlc-account-metrics-v1')return;
  const {userId,followersCount}=event.data;if(typeof userId!=='string'||!/^\d{1,25}$/.test(userId)||typeof followersCount!=='number'||!Number.isSafeInteger(followersCount)||followersCount<0)return;
  pending.set(userId,followersCount);if(!scheduled){scheduled=true;setTimeout(flush,1000);}
 });
 function replay(){window.postMessage({source:'xlc-followers-request'},location.origin);}
 replay();setTimeout(replay,1000);
})();
