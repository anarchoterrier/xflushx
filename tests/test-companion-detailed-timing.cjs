const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {TimingCapture,instrumentTransport,timedRequestName,processTask}=require('../companion/processing-worker.cjs');
const {browserSession}=require('../companion/worker-location-probe.cjs');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xflushx-timing-'));let clock=0;
 try{
 const timing=new TimingCapture(dir,fs,()=>clock,()=>100000+clock),file=path.join(dir,'timing-report.json');
 timing.event('x-request',0,{cookie:'NEVER_REPORT'});assert.equal(fs.existsSync(file),false,'opt-in only');
 fs.writeFileSync(path.join(dir,'timing-request.json'),JSON.stringify({id:'12345678-1234-1234-1234-123456789abc',seconds:30,requestedAt:100000}));timing.poll();timing.operation='Location';timing.task=1;
 clock=100;timing.event('x-request',0,{status:200,request:'AboutAccountQuery',outcome:'ok',cookie:'NEVER_REPORT',url:'https://secret.invalid',handle:'PRIVATE_HANDLE'});
 timing.operation='Scheduler';clock=150;timing.event('claim-rpc',100,{serverTiming:{serverMs:40,scheduleMs:20,evil:'NEVER_REPORT'}});
 for(let i=0;i<1600;i++){clock+=1;timing.event('idle-wait',clock-1);}
 clock=31000;timing.poll();const report=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(report.state,'complete');assert.equal(report.events.length,1500);assert.ok(report.droppedEvents>0);assert.equal(report.summary['Location:x-request'].totalMs,100);assert.equal(report.serverSummary.serverMs.totalMs,40);assert.ok(!JSON.stringify(report).includes('NEVER_REPORT'));assert.ok(!JSON.stringify(report).includes('PRIVATE_HANDLE'));assert.ok(!JSON.stringify(report).includes('secret.invalid'));
 assert.equal(timedRequestName('https://api.x.com/graphql/abc/AboutAccountQuery?private=SECRET'),'AboutAccountQuery');
 assert.equal(timedRequestName('https://api.x.com/PRIVATE_HANDLE'),'other');
 let forwarded,recorded;const options={headers:{cookie:'LOCAL_SECRET'}},response=new Response('{}',{status:200});
 const wrapped=instrumentTransport(async(url,opts)=>{forwarded=opts;return response;},{event:(stage,start,data)=>{recorded={stage,data};}});
 assert.equal(await wrapped('https://api.x.com/graphql/abc/AboutAccountQuery?secret=LOCAL_SECRET',options),response);assert.equal(forwarded,options);assert.equal(recorded.stage,'x-request');assert.ok(!JSON.stringify(recorded).includes('LOCAL_SECRET'));
 const failure=Error('PRIVATE_ERROR');await assert.rejects(instrumentTransport(async()=>{throw failure;},{event:(stage,start,data)=>{recorded=data;}})('https://api.x.com/PRIVATE',{}),error=>error===failure);assert.equal(recorded.outcome,'transport-error');assert.ok(!JSON.stringify(recorded).includes('PRIVATE_ERROR'));
 const events=[],session=browserSession('Bearer synthetic_application_token','auth_token=synthetic_auth; ct0=synthetic_csrf; twid=u%3D99','synthetic_csrf');let posts=0,dispatches=0;
 const originalTimeout=global.setTimeout;global.setTimeout=(fn,ms,...args)=>originalTimeout(fn,Math.min(ms,1),...args);
 try{const receipt=await processTask({engine:true,operation:'Mute',target:'1',handle:'fixture',viewer:'99',lease:'lease'},session,{headers:{}},async(url,options)=>{if(options.method==='POST'){posts++;return new Response(JSON.stringify({id_str:'1',muting:true}),{status:200});}return new Response(JSON.stringify({data:{user_result_by_screen_name:{result:{rest_id:'1',core:{screen_name:'fixture'},relationship_perspectives:{muting:false}}}}}),{status:200});},async()=>{dispatches++;},{event:stage=>events.push(stage)});assert.equal(receipt.mute.muted,true);}finally{global.setTimeout=originalTimeout;}
 assert.equal(posts,1);assert.equal(dispatches,1);assert.ok(events.includes('pacing-wait'),'existing pacing is measured, not removed');
 const broken=new TimingCapture(dir,{existsSync:()=>{throw Error('disk failure');}},()=>0,()=>0);assert.doesNotThrow(()=>broken.poll());
 console.log('Timing diagnostics: opt-in, bounded capture, automatic expiry, privacy allowlists, nested metrics, unchanged transport/error semantics, and unchanged mute dispatch/pacing verified with synthetic data.');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
