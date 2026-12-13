// SPDX-License-Identifier: GPL-3.0-only
// Bounded, read-only validation. Never submits authors to the lookup/mute queue.
async function replyDiscoveryTestCommand(message){
 const session=await historySession(),{viewer}=session;if(message.viewer&&message.viewer!==viewer)throw Error('Sign in to the selected X account first.');
 const data=await chrome.storage.local.get(null),key='replyDiscoveryTest:'+viewer;
 if(message.type==='pause-discovery-test'){const test=data[key];if(test)await chrome.storage.local.set({[key]:{...test,state:'paused'}});return {viewer};}
 let url;try{url=new URL(message.url);}catch{throw Error('Enter a public X post URL.');}
 const match=url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,25})\/?$/);
 if(url.protocol!=='https:'||!['x.com','www.x.com','twitter.com','www.twitter.com'].includes(url.hostname)||!match)throw Error('Enter a public X post URL.');
 if(!replyDiscoveryRecipe(data['replyDiscoveryQuery:TweetDetail']))throw Error('Open an ordinary public post on X first so the tool can learn its request format.');
 const limit=[1,3,10].includes(Number(message.maxPages))?Number(message.maxPages):3;
 const updates={[key]:{viewer,origin:session.origin,token:crypto.randomUUID(),postId:match[2],handle:match[1],state:'running',pages:0,maxPages:limit,pending:[''],seenCursors:[],relations:{},startedAt:Date.now(),error:''}};
 const jobKey='replyDiscovery:'+viewer;if(data[jobKey])updates[jobKey]={...data[jobKey],state:'paused',error:'Paused for read-only thread validation. Resume explicitly after reviewing the results.'};
 await chrome.storage.local.set(updates);await chrome.alarms?.create('xflushx-reply-discovery',{periodInMinutes:0.5});if(typeof scheduleLocationWake==='function')scheduleLocationWake(Date.now()+1000);return {viewer};
}
async function drainReplyDiscoveryTest(){
 await recoverRateLimit();const data=await chrome.storage.local.get(null),entry=Object.entries(data).find(([key,test])=>key.startsWith('replyDiscoveryTest:')&&test.state==='running');if(!entry)return false;
 const [key,test]=entry,now=Date.now(),paceKey='replyDiscoveryPacing:'+test.viewer+':TweetDetail',pace=data[paceKey]||{},quotaKey='replyDiscoveryQuota:'+test.viewer+':TweetDetail',quota=data[quotaKey]||data['replyDiscoveryQuota:TweetDetail'];
 const deadline=Math.max(data.nextRequestAt||0,data.rateLimitUntil||0,pace.nextAt||0,quota?.remaining===0?quota.reset||0:0);
 if(data.pauseReason||deadline>now){if(typeof scheduleLocationWake==='function'&&!data.pauseReason)scheduleLocationWake(deadline);return true;}
 const recipe=replyDiscoveryRecipe(data['replyDiscoveryQuery:TweetDetail']);if(!recipe){await chrome.storage.local.set({[key]:{...test,state:'paused',error:'Post reply request setup is missing. Open a public post on X, then run the test again.'}});return true;}
 let session;try{session=await historySession();if(session.viewer!==test.viewer)throw Error('Sign in to the test X account.');}catch(error){await chrome.storage.local.set({[key]:{...test,state:'paused',error:error.message}});return true;}
 const pacing=replyDiscoveryPace({},pace,quota),nextAt=now+pacing.targetMs,cursor=test.pending[0];
 await chrome.storage.local.set({nextRequestAt:nextAt,lastRequestKind:'discovery',[paceKey]:{...pace,nextAt:now+pacing.delayMs,lastSource:pacing.source}});
 try{
  const response=await X_API.discoveryPage(recipe,replyDiscoveryVariables(recipe,{operation:'TweetDetail',id:test.postId,cursor}),session.csrf);
  if((await readSession(session.origin)).viewer!==test.viewer)throw Error('Signed-in X account changed during the test.');
  const audit=replyDiscoveryResponseAudit(response.data);await chrome.storage.local.set({[key]:{...test,lastAudit:audit},...(response.quota?{[quotaKey]:response.quota}:{})});
  const page=replyDiscoveryPage(response.data,'TweetDetail',test.postId);if(!cursor&&!page.posts.some(post=>post.postId===test.postId&&!post.conflicted))throw Error('Response did not verify the selected post. No reply authors were guessed.');
  const relations={...test.relations};for(const post of page.posts)relations[post.postId]=replyDiscoveryMergePost(relations[post.postId],post).post;
  const seen=new Set([...test.seenCursors,cursor]),pending=test.pending.slice(1);for(const next of page.cursors)if(!seen.has(next)&&!pending.includes(next))pending.push(next);
  const pages=test.pages+1,state=!pending.length?'complete':pages>=test.maxPages?'limited':'running';
  const saved=(await chrome.storage.local.get(key))[key];if(saved?.token!==test.token)return true;
  await chrome.storage.local.set({[key]:{...test,state:saved.state==='paused'?'paused':state,error:'',pages,pending,seenCursors:[...seen],relations,lastAudit:audit,lastAt:Date.now()},[paceKey]:{...pace,nextAt:Date.now()+replyDiscoveryPace({},pace,response.quota||quota).delayMs,lastSource:pacing.source}});
 }catch(error){const saved=(await chrome.storage.local.get(key))[key]||test;await chrome.storage.local.set({[key]:{...saved,state:error.rateLimited?'running':'paused',error:error.rateLimited?'X cooldown; the read-only test will retry automatically.':error.message},...(error.rateLimited?{[paceKey]:{...replyDiscoveryPacingResult({},pace,true),nextAt:Math.max(Date.now()+20000,(await chrome.storage.local.get('rateLimitUntil')).rateLimitUntil||0)}}:{})});}
 const fresh=await chrome.storage.local.get({nextRequestAt:0,rateLimitUntil:0,[paceKey]:{}});if(typeof scheduleLocationWake==='function')scheduleLocationWake(Math.max(fresh.nextRequestAt,fresh.rateLimitUntil,fresh[paceKey].nextAt||0));return true;
}
