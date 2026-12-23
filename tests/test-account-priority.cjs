const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm');
const source=fs.readFileSync('tests/test-extension.cjs','utf8').split('(async()=>{')[0],harness=new Function('require',source+';return harness;')(require);
(async()=>{
 const h=harness();await new Promise(r=>setImmediate(r));await vm.runInContext('tail',h.context);
 const phases=[];let worked=true;
 for(const [name,fn] of Object.entries({drainBulkRestore:async()=>phases.push('restore'),drainAccountQueue:async()=>{phases.push('account');return worked;},drainReplyDiscovery:async()=>phases.push('discovery'),drainFollowerEnrichment:async()=>phases.push('followers'),enrichOneMute:async()=>phases.push('enrichment'),scheduleNextLookupWork:async()=>phases.push('schedule'),schedulePriorityRecheck:async()=>phases.push('priorityRecheck')}))h.context[name]=fn;
 h.data.prioritizeAccountQueue=true;
 await h.context.runLookupWork();assert.deepEqual(phases,['restore','account','priorityRecheck']);
 phases.length=0;worked=false;await h.context.runLookupWork();assert.ok(phases.includes('discovery')&&phases.includes('followers'),'available auxiliary work continues when account queue cannot advance');
 phases.length=0;worked=true;h.data.prioritizeAccountQueue=false;await h.context.runLookupWork();assert.ok(phases.includes('discovery')&&phases.includes('followers'),'normal scheduling unchanged when opt-in disabled');
 console.log('Opt-in account priority defers auxiliary work only on actual account processing cycles; normal mode and idle auxiliary work preserved.');
})().catch(err=>{console.error(err);process.exitCode=1;});
