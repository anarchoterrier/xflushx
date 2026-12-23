#!/usr/bin/env node
'use strict';
// Standalone worker feasibility test; synthetic fixtures only unless --network-check is explicit.
// No X credentials, live account lookups, mute actions, database writes or listener.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

async function smoke(){
 const state={},viewer='100',id='200',handle='fixture_user';
 let responseMode='ok',calls=0;
 const storage={
  async get(keys){if(keys===null)return {...state};
   if(typeof keys==='string')return {[keys]:state[keys]};
   if(Array.isArray(keys))return Object.fromEntries(keys.map(k=>[k,state[k]]));
   return {...keys,...Object.fromEntries(Object.keys(keys).filter(k=>k in state).map(k=>[k,state[k]]))};
  },
  async set(values){Object.assign(state,values);},
  async remove(keys){for(const k of (Array.isArray(keys)?keys:[keys]))delete state[k];}
 };
 const context=vm.createContext({
  console,URL,URLSearchParams,AbortSignal,crypto:globalThis.crypto,
  tail:Promise.resolve(),chrome:{storage:{local:storage},runtime:{}},
  fetch:async (input,opts)=>{
   const u=new URL(input);
   assert.equal(u.origin,'https://x.com');
   assert.match(u.pathname,/^\/i\/api\/graphql\/[A-Za-z0-9_-]+\/AboutAccountQuery$/);
   assert.equal(opts.method,'GET');
   assert.equal(opts.redirect,'error');
   assert.equal(JSON.parse(u.searchParams.get('variables')).screenName,handle);
   calls++;
   if(responseMode==='rate-limit')return new Response('',{status:429,headers:{'retry-after':'90'}});
   return new Response(JSON.stringify({data:{user_result_by_screen_name:{result:{
    rest_id:responseMode==='wrong-id'?'201':id,
    about_profile:{account_based_in:'Egypt',source:'Germany App Store'}
   }}}}),{status:200,headers:{'content-type':'application/json'}});
  }
 });
 for(const file of ['geography.js','regions.js','rule-evaluation.js','rate-limit.js','api.js']){
  const source=fs.readFileSync(path.join(__dirname,'..','extension',file),'utf8');
  vm.runInContext(source,context,{filename:file});
 }
 const lookup=()=>context.X_API.lookup('https://x.com',handle,'fixture-csrf',undefined,id);
 const record=await lookup();
 assert.equal(record.userId,id);
 assert.equal(record.label,'Egypt');
 assert.equal(record.connectedVia,'Germany App Store');
 assert.equal(record.status,'known');
 console.log('PASS: existing location parser runs in Node without Chrome or a live request.');
 const data={rules:[{label:'Africa',includeCountries:true}],['accountId:'+id]:record};
 assert.equal(context.localCachedDecision(data,viewer,id,{}),null);
 data.rules=[{label:'Germany',includeCountries:false}];
 assert.equal(context.localCachedDecision(data,viewer,id,{}),null);
 data.matchConnectedVia=false;
 assert.equal(context.localCachedDecision(data,viewer,id,{}),'No rule matches');
 data['allow:'+viewer+':'+id]={};
 assert.equal(context.localCachedDecision(data,viewer,id,{}),'Always allowed');
 console.log('PASS: region rules, Connected via toggle and local exceptions.');
 responseMode='wrong-id';
 await assert.rejects(lookup(),/Account ID missing or changed/);
 console.log('PASS: mismatched numeric identity is rejected.');
 responseMode='rate-limit';
 await assert.rejects(lookup(),/HTTP 429/);
 assert.ok(state.rateLimitUntil>Date.now());
 assert.equal(state.nextRequestAt,state.rateLimitUntil);
 const previous=calls;
 await assert.rejects(lookup(),/HTTP 429/);
 assert.equal(calls,previous);
 console.log('PASS: rate-limit cooldown prevents another request.');
 console.log('Synthetic test complete. No internet access or real account data used.');
 console.log('Process RSS: '+(process.memoryUsage().rss/1024/1024).toFixed(1)+' MiB.');
}

async function networkCheck(){
 // Non-authenticated official API endpoint. No account data or credentials.
 const res=await fetch('https://api.x.com/2/users/me',{
  method:'GET',redirect:'error',signal:AbortSignal.timeout(15000)
 });
 console.log('X API HTTPS response: HTTP '+res.status);
 if(res.body)await res.body.cancel();
 console.log('An HTTP response confirms basic connectivity only. No account was queried or authorized.');
}
(async()=>{
 if(process.argv.length===2)await smoke();
 else if(process.argv.length===3&&process.argv[2]==='--network-check')await networkCheck();
 else throw Error('Usage: node companion/worker-smoke.cjs [--network-check]');
})().catch(err=>{console.error('Worker check failed: '+err.message);process.exitCode=1;});
