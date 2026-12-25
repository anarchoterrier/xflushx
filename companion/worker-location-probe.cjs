#!/usr/bin/env node
'use strict';
// One read-only request using operator-supplied session values. No storage or mute actions.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ORIGINS=new Set(['https://x.com','https://twitter.com','https://api.x.com']);
const MAX=512*1024;
function flagObject(value,screenName=false){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>120)throw Error('Unsupported request parameters.');
 return Object.fromEntries(Object.entries(value).filter(([key,v])=>{
  if(!/^[A-Za-z_][A-Za-z0-9_]{0,159}$/.test(key)||['__proto__','prototype','constructor'].includes(key))throw Error('Unsupported parameter name.');
  if(screenName&&key==='screenName'){if(typeof v!=='string'||!/^[A-Za-z0-9_]{1,15}$/.test(v))throw Error('Invalid template screen name.');return false;}
  if(v!==null&&typeof v!=='boolean'&&!(typeof v==='number'&&Number.isSafeInteger(v)&&Math.abs(v)<=1000000))throw Error('Only boolean, numeric or null request flags are supported.');
  return true;
 }));
}
function standardHeaders(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>6)throw Error('Unsupported standard request headers.');
 const result={},sites=new Set(['https://x.com','https://twitter.com']);
 for(const [name,text]of Object.entries(value)){
  const key=name.toLowerCase();if(Object.hasOwn(result,key)||typeof text!=='string'||text.length>256||/[\r\n\x00-\x1f\x7f]/.test(text))throw Error('Invalid standard header.');
  if(key==='content-type'){if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(text))throw Error('Unsupported Content-Type.');}
  else if(key==='origin'){if(!sites.has(text))throw Error('Unsupported Origin.');}
  else if(key==='referer'){const url=new URL(text);if(!sites.has(url.origin)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Only a first-party root Referer is supported.');}
  else if(key==='x-twitter-client-language'){if(!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(text))throw Error('Invalid client language.');}
  else if(key==='accept-language'){if(!/^[A-Za-z0-9*;,=. -]{1,256}$/.test(text))throw Error('Invalid Accept-Language.');}
  else if(key==='user-agent'){if(!/^[\x20-\x7e]{1,256}$/.test(text))throw Error('Invalid User-Agent.');}
  else throw Error('Unsupported standard header name.');
  result[key]=text;
 }
 return result;
}
function validateTemplate(value){
 if(value?.schema!==1||!ORIGINS.has(value.origin)||typeof value.queryId!=='string'||!/^[-_A-Za-z0-9]{5,100}$/.test(value.queryId)||!['/graphql/','/i/api/graphql/'].includes(value.prefix))throw Error('Invalid AboutAccount request template.');
 return {schema:1,origin:value.origin,prefix:value.prefix,queryId:value.queryId,...(value.headers!==undefined?{headers:standardHeaders(value.headers)}:{}),variables:flagObject(value.variables,true),...(value.features!==undefined?{features:flagObject(value.features)}:{}),...(value.fieldToggles!==undefined?{fieldToggles:flagObject(value.fieldToggles)}:{})};
}
function parseTemplate(raw){
 if(typeof raw!=='string'||raw.length>32768)throw Error('Request URL too large.');
 const url=new URL(raw.trim()),match=url.pathname.match(/^(\/i\/api\/graphql\/|\/graphql\/)([-_A-Za-z0-9]{5,100})\/AboutAccountQuery$/);
 if(!ORIGINS.has(url.origin)||url.username||url.password||url.hash||!match)throw Error('Use an HTTPS X AboutAccountQuery URL.');
 for(const name of url.searchParams.keys())if(!['variables','features','fieldToggles'].includes(name)||url.searchParams.getAll(name).length!==1)throw Error('Unexpected or duplicate URL parameter.');
 if(!url.searchParams.has('variables'))throw Error('Missing variables.');
 const value={schema:1,origin:url.origin,prefix:match[1],queryId:match[2],variables:JSON.parse(url.searchParams.get('variables'))};
 for(const name of ['features','fieldToggles'])if(url.searchParams.has(name))value[name]=JSON.parse(url.searchParams.get(name));
 return validateTemplate(value);
}
function requestUrl(template,handle){
 const variables={screenName:handle,...template.variables},params=new URLSearchParams({variables:JSON.stringify(variables)});
 for(const name of ['features','fieldToggles'])if(template[name]!==undefined)params.set(name,JSON.stringify(template[name]));
 return template.origin+template.prefix+template.queryId+'/AboutAccountQuery?'+params;
}
function valid(input){
 if(typeof input.handle!=='string'||!/^[A-Za-z0-9_]{1,15}$/.test(input.handle||'')||typeof input.id!=='string'||!/^\d{1,25}$/.test(input.id))throw Error('Invalid target.');
 if(![input.auth,input.csrf].every(s=>typeof s==='string'&&s.length>=8&&s.length<=4096&&/^[A-Za-z0-9._%~+\/=-]+$/.test(s)))throw Error('Invalid session value format.');
}
function browserSession(authorization,cookie,csrf){
 authorization=authorization.trim().replace(/^authorization:\s*/i,'').replace(/^bearer /i,'Bearer ');cookie=cookie.trim().replace(/^cookie:\s*/i,'');csrf=csrf.trim().replace(/^x-csrf-token:\s*/i,'');
 if(!/^Bearer [A-Za-z0-9._%~+\/=-]{8,8192}$/i.test(authorization)||cookie.length>16384||/[\r\n\x00-\x1f\x7f]/.test(cookie))throw Error('Invalid private request headers.');
 const required=new Map();for(const part of cookie.split(';')){const i=part.indexOf('=');if(i<0)continue;const name=part.slice(0,i).trim(),value=part.slice(i+1).trim();if(!['auth_token','ct0'].includes(name))continue;if(required.has(name))throw Error('Duplicate session cookie.');required.set(name,value);}
 const auth=required.get('auth_token'),cookieCsrf=required.get('ct0');
 if(typeof cookieCsrf!=='string'||cookieCsrf!==csrf)throw Error('CSRF header and cookie differ.');
 valid({handle:'fixture_user',id:'1',auth,csrf});
 return {auth,csrf,authorization,cookieHeader:cookie,browserRequestAuth:true};
}
function browserAuthSummary(input){
 // This is the extension's existing public application header, never a user credential.
 const source=fs.readFileSync(path.join(__dirname,'..','extension','api.js'),'utf8'),builtIn=source.match(/const bearer='([^']+)'/);
 return {source:input.browserRequestAuth?'browser-request':'separate-cookies',csrfMatchesCookie:true,cookieForwarding:input.browserRequestAuth?'full-browser-header':'auth-token-and-ct0',...(input.authorization&&builtIn?{applicationAuthorizationMatchesDefault:input.authorization===builtIn[1]}:{})};
}
async function boundedBody(response){
 if(!response.body)return '';
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX)throw Error('response-too-large');chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});}
 return Buffer.concat(chunks).toString('utf8');
}
function safeReport(value,input){let text=JSON.stringify(value);for(const secret of [input.auth,input.csrf,input.authorization,input.authorization?.replace(/^Bearer /i,''),input.cookieHeader].filter(s=>typeof s==='string'&&s.length))text=text.split(secret).join('[redacted]');return JSON.parse(text);}
function responseShape(body,expectedId){
 const container=body?.data?.user_result_by_screen_name,user=container?.result,about=user?.about_profile;
 const type=value=>value===undefined?'absent':value===null?'null':Array.isArray(value)?'array':typeof value;
 const kinds=new Set(['User','UserUnavailable','UserTombstone','UserSuspended','UserNotFound']);
 return {dataPresent:!!body?.data,resultContainerPresent:!!container,userResultPresent:!!user,userType:kinds.has(user?.__typename)?user.__typename:user?.__typename?'other':'absent',numericIdPresent:typeof user?.rest_id==='string'&&/^\d+$/.test(user.rest_id),identityMatches:typeof user?.rest_id==='string'?user.rest_id===expectedId:null,aboutProfilePresent:!!about,labelType:type(about?.account_based_in),sourceType:type(about?.source),accuracyType:type(about?.location_accurate)};
}
function parserIssue(error,format){
 if(format==='non-json'||format==='empty')return 'non-json-or-empty';
 const known={'Unexpected AboutAccount response; no user result.':'user-result-missing','Account ID missing or changed: location rejected.':'identity-mismatch','Unexpected location value; lookup rejected.':'invalid-location-type','Unexpected Connected via value; lookup rejected.':'invalid-source-type'};
 return known[error?.message]||'unspecified';
}
async function probe(input,transport=fetch,recipe,options={}){
 valid(input);if(input.browserRequestAuth){const checked=browserSession(input.authorization||'',input.cookieHeader||'',input.csrf);if(checked.auth!==input.auth)throw Error('Cookie and session differ.');}if(input.authorization!==undefined&&!/^Bearer [A-Za-z0-9._%~+/=-]{8,8192}$/i.test(input.authorization))throw Error('Invalid application authorization.');const template=recipe?validateTemplate(recipe):null;
 let count=0,httpStatus=0,limited=false,busy=false,stage='local',format='none',codes=[],hasErrors=false,requestInfo,shape=null;
 const context=vm.createContext({URL,URLSearchParams,AbortSignal,
  checkRateLimit:async()=>{if(limited)throw Error('Cooldown active.');},scheduleRateLimit:async()=>{limited=true;},recordLocationRateLimit:async()=>{},scheduleServerBusy:async()=>{busy=true;},
  fetch:async(url,opts)=>{
   const original=new URL(url);
   if(++count!==1||original.origin!=='https://x.com'||!/^\/i\/api\/graphql\/[-_A-Za-z0-9]+\/AboutAccountQuery$/.test(original.pathname)||opts.method!=='GET'||opts.body!==undefined||opts.redirect!=='error')throw Error('Unexpected request blocked.');
   const target=template?requestUrl(template,input.handle):url,u=new URL(target);
   requestInfo={origin:u.origin,path:u.pathname,parameterNames:[...u.searchParams.keys()],variableNames:Object.keys(JSON.parse(u.searchParams.get('variables'))),standardHeaderNames:Object.keys(template?.headers||{}).sort()};
   stage='network';
   const res=await transport(target,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{...opts.headers,...(template?.headers||{}),...(input.authorization?{authorization:input.authorization}:{}),cookie:input.browserRequestAuth?input.cookieHeader:'auth_token='+input.auth+'; ct0='+input.csrf}});
   httpStatus=res.status;limited=res.status===429;busy=res.status===503;stage='response';
   const raw=await boundedBody(res);let body;
   try{body=JSON.parse(raw);format='json';shape=responseShape(body,input.id);hasErrors=Array.isArray(body?.errors)&&body.errors.length>0;
    codes=(hasErrors?body.errors:[]).slice(0,5).map(e=>e?.code??e?.extensions?.code).filter(code=>typeof code==='number'&&Number.isSafeInteger(code)&&code>=0&&code<=999999).map(String);
   }catch{format=raw?'non-json':'empty';}
   stage=res.ok?'parsing':'http';
   return new Response(raw||null,{status:res.status,headers:{'content-type':format==='json'?'application/json':'text/plain'}});
  }
 });
 vm.runInContext(fs.readFileSync(path.join(__dirname,'..','extension','api.js'),'utf8'),context,{filename:'api.js'});
 try{
  const result=await context.X_API.lookup('https://x.com',input.handle,input.csrf,template?.queryId,input.id);
  return safeReport({...(options.includeRecord?{record:{...result,handle:input.handle.toLowerCase(),checkedAt:Date.now(),error:''}}:{}),ok:true,httpStatus,identityVerified:result.userId===input.id,basedInPresent:!!result.label,connectedViaPresent:!!result.connectedVia,locationAccuracyPresent:typeof result.locationAccurate==='boolean',requestCount:count,authentication:browserAuthSummary(input),request:requestInfo},input);
 }catch(error){
  const identityRejected=/Account ID missing or changed/.test(error.message),oversized=error.message==='response-too-large';
  const failureKind=oversized?'response-too-large':limited?'rate-limited':busy?'server-busy':httpStatus===401?'authentication-rejected':httpStatus===403?'access-denied':httpStatus===404?'http-not-found':httpStatus>=300&&httpStatus<400?'redirect-not-followed':identityRejected?'identity-rejected':hasErrors?'api-error':stage==='network'?'network-or-timeout':stage==='http'?'http-error':stage==='response'?'response-read-failed':'unexpected-response';
  return safeReport({ok:false,httpStatus,rateLimited:limited,identityRejected,identityVerified:false,requestCount:count,failureKind,parserIssue:parserIssue(error,format),responseShape:shape,responseFormat:format,apiErrorCodes:codes,hasApiErrors:hasErrors,authentication:browserAuthSummary(input),request:requestInfo},input);
 }
}
function readCredentialFile(file){
 if(fs.statSync(file).size>32768)throw Error('Private input too large.');
 const value=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
 const keys=['handle','id','authorization','cookie','csrf'];
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||!keys.every(key=>Object.hasOwn(value,key)&&typeof value[key]==='string'))throw Error('Invalid private input file.');
 const session=browserSession(value.authorization,value.cookie,value.csrf);valid({handle:value.handle,id:value.id,...session});
 return [value.handle,value.id,value.authorization,value.cookie,value.csrf];
}
async function stdin(limit){let raw='';for await(const chunk of process.stdin){raw+=chunk.toString();if(Buffer.byteLength(raw)>limit)throw Error('Input too large.');}return raw;}
let cliStage='arguments';
function localFailure(error,stage){
 const known=new Set(['ENOENT','EACCES','EPERM','MODULE_NOT_FOUND','ERR_INVALID_ARG_TYPE','ERR_INVALID_ARG_VALUE','ERR_TTY_INIT_FAILED']);
 const category=error?.message==='Interactive mode requires a local terminal.'?'terminal-not-interactive':known.has(error?.code)?error.code:stage==='template'?'invalid-template':stage==='validate-input'?'invalid-private-input':'local-setup-error';
 const detail=category==='terminal-not-interactive'?'Node did not receive an interactive console. No request was sent.':category==='ENOENT'||category==='MODULE_NOT_FOUND'?'A required local file or helper module could not be loaded.':category==='EACCES'||category==='EPERM'?'The operating system denied access to a local file.':category==='invalid-template'?'The local request template could not be validated.':'Local input or setup validation failed; no private values are included.';
 const errorType=['Error','TypeError','SyntaxError','RangeError','AbortError'].includes(error?.name)?error.name:'Error',frames=[...String(error?.stack||'').matchAll(/((?:private-probe-prompts|worker-location-probe)\.cjs:\d+:\d+)/g)].slice(0,3).map(match=>match[1]);
 return {ok:false,failureKind:'local-setup-error',category,errorType,localFrames:frames,stage,requestCount:['lookup','report'].includes(stage)?null:0,stdinTTY:!!process.stdin.isTTY,stdoutTTY:!!process.stdout.isTTY,detail};
}
async function main(){
 const rawArgs=process.argv.slice(2);let credentialFile;const fileIndex=rawArgs.indexOf('--credentials-file');if(fileIndex!==-1){if(rawArgs.filter(arg=>arg==='--credentials-file').length!==1||!rawArgs[fileIndex+1]||rawArgs[fileIndex+1].startsWith('--'))throw Error('Invalid private file option.');credentialFile=rawArgs[fileIndex+1];rawArgs.splice(fileIndex,2);}const useHttp2=rawArgs.includes('--http2'),browserFlag=rawArgs.includes('--browser-auth');if(['--http2','--browser-auth'].some(flag=>rawArgs.filter(value=>value===flag).length>1))throw Error('Duplicate option.');const args=rawArgs.filter(value=>!['--http2','--browser-auth'].includes(value)),interactive=args[0]==='--interactive',browserAuth=browserFlag||interactive||!!credentialFile;if(credentialFile&&(interactive||!['--live','--check-credentials-file'].includes(args[0])))throw Error('Private file requires explicit check or live mode.');if(useHttp2&&!['--live','--interactive'].includes(args[0]))throw Error('HTTP/2 requires explicit live mode.');
 if(args.length===1&&args[0]==='--self-test'){
  const fixture={handle:'fixture_user',id:'200',auth:'synthetic_auth',csrf:'synthetic_csrf'};
  const result=await probe(fixture,async()=>new Response(JSON.stringify({data:{user_result_by_screen_name:{result:{rest_id:'200',about_profile:{account_based_in:'Egypt',source:'Germany App Store'}}}}}),{status:200}));
  require('node:assert/strict').equal(result.identityVerified,true);console.log('PASS: offline location probe. Run node tests/test-worker-location-probe.cjs for full coverage.');return;
 }
 if(args.length===1&&args[0]==='--check-credentials-file'){cliStage='validate-input';if(!credentialFile)throw Error('Missing private file.');const lines=readCredentialFile(credentialFile);console.log(JSON.stringify({ok:true,requestCount:0,authentication:browserAuthSummary(browserSession(...lines.slice(2)))},null,2));return;}
 if(args.length===1&&args[0]==='--check-browser-auth'){cliStage='validate-input';const lines=(await stdin(32768)).replace(/\r/g,'').trimEnd().split('\n');if(lines.length!==3)throw Error('Expected three private header values.');const session=browserSession(...lines);console.log(JSON.stringify({ok:true,requestCount:0,authentication:browserAuthSummary(session)},null,2));return;}
 if(args.length===1&&args[0]==='--capture-template'){const template=parseTemplate(await stdin(32768));console.log(JSON.stringify(template,null,2));return;}
 if(!['--live','--interactive'].includes(args[0])||![1,3].includes(args.length)||args.length===3&&args[1]!=='--template')throw Error('Use --self-test, --capture-template, or --live [--template FILE].');
 if(!interactive&&!credentialFile&&process.stdin.isTTY)throw Error('Pipe input from private local prompts or use --interactive.');
 cliStage='template';let recipe;if(args.length===3){if(fs.statSync(args[2]).size>32768)throw Error('Template too large.');recipe=validateTemplate(JSON.parse(fs.readFileSync(args[2],'utf8')));}
 cliStage='read-input';let lines;if(credentialFile)lines=readCredentialFile(credentialFile);else if(interactive)lines=await require('./private-probe-prompts.cjs').readBrowserInputs();else{let raw=await stdin(browserAuth?32768:9000);lines=raw.replace(/\r/g,'').trimEnd().split('\n');raw='';}if(lines.length!==(browserAuth?5:4))throw Error('Unexpected private input format.');
 cliStage='validate-input';const [handle,id]=lines,session=browserAuth?browserSession(...lines.slice(2)):{auth:lines[2],csrf:lines[3]};cliStage='lookup';const transport=useHttp2?require('./worker-http2-transport.cjs').http2Transport:fetch,result=await probe({handle,id,...session},transport,recipe);result.transport=useHttp2?'node-http2':'node-fetch';cliStage='report';
 if(!result.ok)process.exitCode=1;await new Promise((resolve,reject)=>process.stdout.write(JSON.stringify(result,null,2)+'\n'+(!result.ok?'Stopped after one request. No automatic retries or alternate routes.\n':''),error=>error?reject(error):resolve()));
}
module.exports={responseShape,parserIssue,readCredentialFile,parseTemplate,validateTemplate,requestUrl,probe,browserSession,browserAuthSummary,localFailure,standardHeaders};
if(require.main===module)main().then(()=>{if(process.argv.includes('--interactive'))process.exit(process.exitCode||0);}).catch(error=>{process.exitCode=1;process.stdout.write(JSON.stringify(localFailure(error,cliStage),null,2)+'\n',()=>{if(process.argv.includes('--interactive'))process.exit(1);});});
