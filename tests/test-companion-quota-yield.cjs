const assert=require('node:assert/strict'),{processTask}=require('../companion/processing-worker.cjs'),{browserSession}=require('../companion/worker-location-probe.cjs');
(async()=>{
 const session=browserSession('Bearer synthetic_application_token','auth_token=synthetic_auth; ct0=synthetic_csrf; twid=u%3D99','synthetic_csrf'),order=[],waits=[],timing=[];let reads=0;
 const originalTimeout=global.setTimeout;global.setTimeout=(fn,ms,...args)=>{waits.push(ms);return originalTimeout(fn,Math.min(ms,1),...args);};
 try{
  const receipt=await processTask({engine:true,operation:'Mute',target:'1',handle:'fixture',viewer:'99',lease:'lease'},session,{headers:{}},async(url,options)=>{assert.equal(options.signal.aborted,false);if(options.method==='POST'){order.push('POST');return new Response('{}',{status:200});}order.push('GET');reads++;return new Response(JSON.stringify({data:{user_result_by_screen_name:{result:{rest_id:'1',core:{screen_name:'fixture'},relationship_perspectives:{muting:reads>1}}}}}),{status:200});},async()=>order.push('dispatch'),{event:stage=>timing.push(stage)},async()=>{order.push('yield-location');return Date.now()+5000;});
  assert.equal(receipt.mute.muted,true);assert.deepEqual(order,['GET','yield-location','dispatch','POST','yield-location','GET']);assert.equal(order.filter(x=>x==='POST').length,1);assert.ok(waits.filter(ms=>ms>=4900).length>=4);assert.ok(timing.filter(stage=>stage==='pacing-wait').length>=4);
  let forbiddenPosts=0,forbiddenDispatches=0;
  const cancelled=await processTask({engine:true,operation:'Mute',target:'1',handle:'fixture',viewer:'99',lease:'lease'},session,{headers:{}},async(url,options)=>{if(options.method==='POST')forbiddenPosts++;return new Response(JSON.stringify({data:{user_result_by_screen_name:{result:{rest_id:'1',core:{screen_name:'fixture'},relationship_perspectives:{muting:false}}}}}),{status:200});},async()=>{forbiddenDispatches++;},undefined,async()=>{const error=Error('Synthetic cooldown');error.dispatchCancelled=true;throw error;});
  assert.equal(cancelled.failure,'dispatch-cancelled');assert.equal(forbiddenPosts,0);assert.equal(forbiddenDispatches,0);
 }finally{global.setTimeout=originalTimeout;}
 console.log('Cooperative location slots occur between mute requests, before durable dispatch, preserve one POST and final identity/state verification, and retain pacing before resuming. Synthetic responses only.');
})().catch(error=>{console.error(error);process.exitCode=1;});
