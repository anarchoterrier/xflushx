#!/usr/bin/env node
'use strict';
// Single-account, read-only experiment. Credentials only arrive through stdin
// from the local operator; never saved or printed. No browser cookie discovery.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function valid(input){
 const {handle,id,auth,csrf}=input;
 if(!/^[A-Za-z0-9_]{1,15}$/.test(handle)||!/^\d{1,25}$/.test(id))throw Error('Invalid account handle or numeric ID.');
 // Cookie values must be nonempty visible ASCII, excluding delimiters.
 if(![auth,csrf].every(s=>typeof s==='string'&&s.length>=8&&s.length<=4096&&/^[A-Za-z0-9._%~+\/=-]+$/.test(s)))throw Error('Invalid session value format.');
}

async function probe(input,transport){
 valid(input);
 let count=0,httpStatus=0,limited=false;
 const context=vm.createContext({
  URL,URLSearchParams,AbortSignal,
  checkRateLimit:async()=>{if(limited)throw Error('Cooldown active.');},
  scheduleRateLimit:async()=>{limited=true;},
  fetch:async(url,opts)=>{
   const u=new URL(url);
   if(++count!==1||u.origin!=='https://x.com'||!/^\/i\/api\/graphql\/[A-Za-z0-9_-]+\/AboutAccountQuery$/.test(u.pathname)||
    u.username||u.password||u.hash||u.searchParams.size!==1||JSON.parse(u.searchParams.get('variables')).screenName!==input.handle||
    opts.method!=='GET'||opts.body!==undefined||opts.redirect!=='error')throw Error('Unexpected request blocked.');
   const res=await transport(u.href,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{
    ...opts.headers,cookie:'auth_token='+input.auth+'; ct0='+input.csrf
   }});
   httpStatus=res.status;
   if(!res.ok){if(res.body)await res.body.cancel();return new Response(null,{status:res.status,headers:res.headers});}
   if(!res.body)throw Error('Empty response.');
   const reader=res.body.getReader(),chunks=[];let total=0;
   try{while(true){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;if(total>512*1024)throw Error('Response too large.');chunks.push(Buffer.from(value));}}
   finally{await reader.cancel().catch(()=>{});}
   return new Response(Buffer.concat(chunks),{status:res.status,headers:{'content-type':'application/json'}});
  }
 });
 vm.runInContext(fs.readFileSync(path.join(__dirname,'..','extension','api.js'),'utf8'),context,{filename:'api.js'});
 try{
  const result=await context.X_API.lookup('https://x.com',input.handle,input.csrf,undefined,input.id);
  // Return only booleans and status, not account details or response bodies.
  return {ok:true,httpStatus,identityVerified:result.userId===input.id,basedInPresent:!!result.label,connectedViaPresent:!!result.connectedVia,requestCount:count};
 }catch(err){
  return {ok:false,httpStatus,rateLimited:limited,identityRejected:/Account ID missing or changed/.test(err.message),requestCount:count};
 }
}

async function selfTest(){
 const fixture={handle:'fixture_user',id:'200',auth:'synthetic_auth',csrf:'synthetic_csrf'};
 const synthetic=async(url,opts)=>{
  assert.equal(new URL(url).origin,'https://x.com');
  assert.equal(opts.headers.cookie,'auth_token=synthetic_auth; ct0=synthetic_csrf');
  assert.equal(opts.headers['x-csrf-token'],'synthetic_csrf');
  assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
  return new Response(JSON.stringify({data:{user_result_by_screen_name:{result:{rest_id:'200',about_profile:{account_based_in:'Egypt',source:'Germany App Store'}}}}}),{status:200});
 };
 const ok=await probe(fixture,synthetic);
 assert.deepEqual(ok,{ok:true,httpStatus:200,identityVerified:true,basedInPresent:true,connectedViaPresent:true,requestCount:1});
 const wrong=await probe({...fixture,id:'201'},synthetic);
 assert.equal(wrong.ok,false);assert.equal(wrong.identityRejected,true);
 const limited=await probe(fixture,async()=>new Response(null,{status:429}));
 assert.equal(limited.rateLimited,true);assert.equal(limited.requestCount,1);
 await assert.rejects(probe({...fixture,auth:'invalid;cookie'},synthetic),/Invalid session/);
 assert.ok(!JSON.stringify([ok,wrong,limited]).includes(fixture.auth));
 console.log('PASS: offline authenticated-transport fixture, ID verification, 429 stop, validation and redacted output.');
}

async function main(){
 if(process.argv.length===3&&process.argv[2]==='--self-test')return selfTest();
 if(process.argv.length!==3||process.argv[2]!=='--live')throw Error('Use --self-test or the documented local stdin live test.');
 if(process.stdin.isTTY)throw Error('Live input must be piped from a local private prompt, not entered as command-line arguments.');
 let input='';for await(const chunk of process.stdin){input+=chunk.toString();if(input.length>9000)throw Error('Input too large.');}
 const lines=input.replace(/\r/g,'').trimEnd().split('\n');if(lines.length!==4)throw Error('Expected four input lines.');
 const [handle,id,auth,csrf]=lines;input='';
 const result=await probe({handle,id,auth,csrf},fetch);
 console.log(JSON.stringify(result,null,2));
 if(!result.ok){process.exitCode=1;console.log('Stopped after one attempt. Do not retry on a rate limit, login challenge or blocked request.');}
}
main().catch(()=>{console.error('Probe stopped: invalid input or unexpected local failure. No raw error or credentials printed.');process.exitCode=1;});
