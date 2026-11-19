const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');const source=fs.readFileSync('tests/test-extension.cjs','utf8').split('(async()=>{')[0],harness=new Function('require',source+';return harness;')(require);
(async()=>{
 const h=harness();await vm.runInContext('tail',h.context);const alarm={periodInMinutes:0.5};let creations=0;h.context.chrome.alarms={get:async()=>alarm,create:async()=>creations++,clear:async()=>{}};
 h.data['accountId:42']={userId:'42',handle:'alice',status:'known',label:'India'};h.data['pendingAccount:99:42']={viewer:'99',userId:'42',handle:'alice',origin:'https://x.com',enqueuedAt:1};
 const accepted=await h.send('bob');assert.equal(accepted.queued,true);assert.equal(h.calls.length,0,'new account cannot steal cached match request slot');assert.equal(creations,0,'existing alarm is never postponed by new encounter');
 await vm.runInContext('drainAccountQueue()',h.context);assert.equal(h.data['mute:99:42'].status,'muted');assert.ok(!h.calls.some(c=>c.url.includes('AboutAccount')),'mute attempted before more lookups');assert.equal(h.data['pendingAccount:99:42'],undefined);assert.ok(h.data['pendingAccount:99:43']);
 const count=h.calls.length;await vm.runInContext('drainAccountQueue()',h.context);assert.equal(h.calls.length,count,'request spacing retained');
 h.data.nextRequestAt=0;await h.send('charlie','99','https://x.com/home','44');assert.equal(h.calls.length,count,'older queued uncached account retains its place');await vm.runInContext('drainAccountQueue()',h.context);assert.equal(h.data['accountId:43'].status,'known');
 console.log('Cached matching accounts mute before new lookups, alarm not reset, FIFO within stages and shared request spacing passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
