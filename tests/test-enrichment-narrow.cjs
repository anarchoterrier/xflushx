const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('tests/test-extension.cjs','utf8').split('(async()=>{')[0],harness=new Function('require',source+';return harness;')(require);
(async()=>{
 const h=harness();await new Promise(r=>setImmediate(r));await vm.runInContext('tail',h.context);
 h.context.chrome.alarms={create:async()=>{},clear:async()=>{}};
 h.context.chrome.storage.local.getKeys=async()=>Object.keys(h.data);
 const oldGet=h.context.chrome.storage.local.get;let fullReads=0,wake=0;
 h.context.chrome.storage.local.get=async spec=>{if(spec===null)fullReads++;return oldGet(spec);};
 h.data.enabled=true;h.data.pauseReason='';h.data.nextRequestAt=0;h.data.rateLimitUntil=0;h.data.locationNextRequestAt=0;
 await h.context.enrichOneMute();assert.equal(fullReads,0,'inactive mute enrichment must not load the database');
 h.data['muteEnrichment:99']={viewer:'99',origin:'https://x.com',pending:[{userId:'555',handle:'fixture'}]};
 h.data['accountId:555']={userId:'555',handle:'fixture',status:'known',label:'Egypt'};
 h.context.readSession=async()=>({viewer:'99',csrf:'fixture'});h.context.queueMissingFollower=async()=>{};
 await h.context.enrichOneMute();assert.equal(h.data['muteEnrichment:99'].pending.length,0);assert.equal(fullReads,0);assert.equal(h.calls.length,0);
 h.context.scheduleLocationWake=at=>{wake=at;};
 h.data.nextRequestAt=Date.now()+60000;h.data.rateLimitUntil=Date.now()+120000;
 await h.context.schedulePriorityRecheck();assert.ok(wake>=h.data.rateLimitUntil);assert.equal(fullReads,0);
 console.log('Inactive and cached mute-history enrichment avoid full database reads; priority recheck respects shared timing and cooldown.');
})().catch(err=>{console.error(err);process.exitCode=1;});
