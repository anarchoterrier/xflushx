#!/usr/bin/env node
'use strict';
// Durable location-only batch worker. No mute/follower endpoints or credential logging.
const fs=require('node:fs'),path=require('node:path'),readline=require('node:readline');
const model=require('../extension/pi-location-model.js');
const {probe,readCredentialFile,browserSession,validateTemplate}=require('./worker-location-probe.cjs');
const {http2Transport}=require('./worker-http2-transport.cjs');
function atomic(file,value){const temp=file+'.tmp',fd=fs.openSync(temp,'w',0o600);try{fs.writeFileSync(fd,JSON.stringify(value));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(temp,file);}
function readJson(file,max=32*1024*1024){if(fs.statSync(file).size>max)throw Error('Local file exceeds limit.');return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
function append(file,value){const fd=fs.openSync(file,'a',0o600);try{fs.writeSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function acquire(dir,recover=false){const file=path.join(dir,'worker.lock');if(fs.existsSync(file)&&recover){const old=readJson(file,1024);try{process.kill(old.pid,0);throw Error('Worker is already running.');}catch(error){if(error.code!=='ESRCH')throw error;}fs.unlinkSync(file);}
 const fd=fs.openSync(file,'wx',0o600);fs.writeFileSync(fd,JSON.stringify({pid:process.pid}));fs.fsyncSync(fd);return ()=>{fs.closeSync(fd);fs.unlinkSync(file);};}
function paths(dir){return {batch:path.join(dir,'batch.json'),meta:path.join(dir,'progress.json'),journal:path.join(dir,'journal.jsonl')};}
function initialize(queue,dir){const batch=model.batch(readJson(queue));fs.mkdirSync(dir,{recursive:true,mode:0o700});const release=acquire(dir);try{const files=paths(dir);if(fs.existsSync(files.batch)){if(JSON.stringify(model.batch(readJson(files.batch)))!==JSON.stringify(batch))throw Error('State folder belongs to a different batch.');}else atomic(files.batch,batch);if(!fs.existsSync(files.meta))atomic(files.meta,{batchId:batch.batchId,intervalMs:batch.intervalMs,nextAt:batch.notBefore,requests:0,pauseReason:'',completed:0,review:0,total:batch.jobs.length});return {initialized:true,total:batch.jobs.length};}finally{release();}}
async function loadJournal(file,work){const terminal=new Map(),started=new Set();let lastEvent=null;const jobs=new Map(work.jobs.map(job=>[job.userId,job]));if(!fs.existsSync(file))return {terminal,started,lastEvent};
 const lines=readline.createInterface({input:fs.createReadStream(file),crlfDelay:Infinity});for await(const line of lines){if(!line.trim())continue;if(line.length>4096)throw Error('Invalid journal line.');const event=JSON.parse(line),job=jobs.get(event.userId);lastEvent={type:event.type,userId:event.userId};if(!job)throw Error('Unknown journal job.');if(event.type==='start'){if(terminal.has(job.userId))throw Error('Completed job restarted.');started.add(job.userId);}else if(event.type==='defer'){started.delete(job.userId);}else if(event.type==='result'){terminal.set(job.userId,{type:'result',record:model.record(event.record,job)});started.delete(job.userId);}else if(event.type==='review'&&['identity-rejected','interrupted-request'].includes(event.reason)){terminal.set(job.userId,{type:'review',reason:event.reason,...(event.detail==='user-result-missing'?{detail:event.detail}:{})});started.delete(job.userId);}else throw Error('Invalid journal event.');}return {terminal,started,lastEvent};}
function pacing(headers,status,intervalMs,now=Date.now(),strikes=0){let nextAt=now+intervalMs;const quotas=[];
 for(const prefix of ['x-rate-limit','x-app-limit-24hour']){const raw=['limit','remaining','reset'].map(name=>headers?.get?.(prefix+'-'+name));if(raw.every(value=>typeof value==='string'&&/^\d+$/.test(value))){const [limit,remaining,seconds]=raw.map(Number),reset=seconds*1000;if(Number.isSafeInteger(limit)&&limit>0&&Number.isSafeInteger(remaining)&&remaining>=0&&remaining<=limit&&Number.isSafeInteger(reset)&&reset>now){quotas.push({limit,remaining,reset,scope:prefix==='x-rate-limit'?'endpoint':'app24h'});if(remaining===0)nextAt=Math.max(nextAt,reset+5000);}}}
 const retry=headers?.get?.('retry-after'),retryAt=retry?( /^\d+(?:\.\d+)?$/.test(retry)?now+Number(retry)*1000:Date.parse(retry)):NaN;
 if(status===429){intervalMs=Math.min(3600000,intervalMs+1000);const reset=Math.max(0,...quotas.map(q=>q.reset)),advertised=Math.max(reset,Number.isFinite(retryAt)&&retryAt>now?retryAt:0);nextAt=Math.max(nextAt,advertised?advertised+5000:now+Math.min(900000*2**Math.min(strikes,6),86400000));}
 if(status===503)nextAt=Math.max(nextAt,Number.isFinite(retryAt)&&retryAt>now?retryAt+5000:now+Math.min(60000*2**Math.min(strikes,4),900000));
 return {nextAt,intervalMs,quotas};
}
function summary(meta){return {total:meta.total,completed:meta.completed,review:meta.review,pending:Math.max(0,meta.total-meta.completed-meta.review),requests:meta.requests,pauseReason:meta.pauseReason||'',intervalSeconds:meta.intervalMs/1000,nextAt:meta.nextAt,quota:meta.quotas||[],lastCompletedAt:meta.lastCompletedAt||null,lastIssue:meta.lastIssue||null,known:meta.known||0,missing:meta.missing||0,progressBuckets:meta.progressBuckets||[],quotaWindowMs:meta.quotaWindowMs||900000};}
function sharedCooldown(dir){const file=path.join(path.dirname(dir),'shared-x-cooldown.jsonl');if(!fs.existsSync(file))return 0;if(fs.statSync(file).size>1024*1024)throw Error('Shared cooldown journal needs maintenance.');let until=0;for(const line of fs.readFileSync(file,'utf8').split('\n')){if(!line.trim())continue;const row=JSON.parse(line);if(!Number.isSafeInteger(row.until)||row.until<0)throw Error('Invalid shared cooldown.');until=Math.max(until,row.until);}return until;}
function shareCooldown(dir,until){append(path.join(path.dirname(dir),'shared-x-cooldown.jsonl'),{until});}
function missingUserResponse(value){
 return value?.httpStatus===200&&value.responseFormat==='json'&&value.parserIssue==='user-result-missing'&&Array.isArray(value.apiErrorCodes)&&value.apiErrorCodes.length===0&&value.responseShape?.dataPresent===true&&value.responseShape.resultContainerPresent===false&&value.responseShape.userResultPresent===false;
}
function reviewMissingProfile(file,journal,job){
 const entry={type:'review',userId:job.userId,reason:'identity-rejected',detail:'user-result-missing'};append(file,entry);journal.terminal.set(job.userId,{type:'review',reason:entry.reason,detail:entry.detail});
}
function prioritizedJobs(work,dir){
 const file=path.join(path.dirname(dir),'location-priorities.json');if(!fs.existsSync(file))return work.jobs;const value=readJson(file,8*1024*1024);if(value?.schema!==1||typeof value.viewer!=='string'||!/^\d{1,25}$/.test(value.viewer)||!Array.isArray(value.priorities)||value.priorities.length>200000||value.priorities.some(id=>typeof id!=='string'||!/^\d{1,25}$/.test(id)))throw Error('Invalid saved lookup priorities.');if(value.viewer!==work.viewer)return work.jobs;const high=new Set(value.priorities);return work.jobs.map((job,index)=>({job,index})).sort((a,b)=>Number(high.has(b.job.userId))-Number(high.has(a.job.userId))||a.index-b.index).map(row=>row.job);
}
async function runWorker(dir,credentials,template,options={}){
 const release=acquire(dir,options.recoverLock),files=paths(dir),stopFile=path.join(dir,'stop-request.json');let stopped=false;const stop=()=>{stopped=true;};process.on('SIGINT',stop);process.on('SIGTERM',stop);
 try{
  const work=model.batch(readJson(files.batch)),meta=readJson(files.meta,16384);if(meta.batchId!==work.batchId||!Number.isSafeInteger(meta.nextAt)||meta.nextAt<0||!Number.isSafeInteger(meta.intervalMs)||meta.intervalMs<5000)throw Error('Invalid saved progress.');
  if(meta.pauseReason&&!options.resume)return {paused:true,...summary(meta)};
  if(fs.existsSync(stopFile))fs.unlinkSync(stopFile);
  const lines=readCredentialFile(credentials),session=browserSession(...lines.slice(2)),recipe=validateTemplate(readJson(template,32768)),journal=await loadJournal(files.journal,work);
  for(const userId of journal.started){append(files.journal,{type:'review',userId,reason:'interrupted-request'});journal.terminal.set(userId,{type:'review',reason:'interrupted-request'});}
  meta.profileMissingStreak=Number.isSafeInteger(meta.profileMissingStreak)?Math.max(0,meta.profileMissingStreak):0;
  // Migrate only the exact, persisted failure at the last deferred job. No new
  // request is needed to classify that already-observed response for review.
  const savedJob=work.jobs.find(job=>job.userId===meta.lastIssue?.userId&&job.handle===meta.lastIssue?.handle);
  if(options.resume&&meta.pauseReason==='unexpected-response'&&meta.profileMissingStreak<2&&missingUserResponse(meta.lastIssue)&&savedJob&&!journal.terminal.has(savedJob.userId)&&journal.lastEvent?.type==='defer'&&journal.lastEvent.userId===savedJob.userId){reviewMissingProfile(files.journal,journal,savedJob);meta.profileMissingStreak=Math.min(3,meta.profileMissingStreak+1);}
  const completedRecords=[...journal.terminal.values()].filter(item=>item.type==='result').map(item=>item.record);meta.completed=completedRecords.length;meta.known=completedRecords.filter(row=>row.status==='known').length;meta.missing=completedRecords.length-meta.known;
  const minute=Math.floor(Date.now()/60000),buckets=new Map();for(const row of completedRecords){const at=Math.floor(row.checkedAt/60000);if(at>minute-120&&at<=minute)buckets.set(at,(buckets.get(at)||0)+1);}meta.progressBuckets=[...buckets].map(([minute,completed])=>({minute,completed}));meta.review=journal.terminal.size-meta.completed;meta.pauseReason='';meta.total=work.jobs.length;atomic(files.meta,meta);
  const wait=options.wait|| (async milliseconds=>{let left=milliseconds;while(left>0&&!stopped){if(fs.existsSync(stopFile)){stopped=true;break;}const step=Math.min(left,1000);await new Promise(resolve=>setTimeout(resolve,step));left-=step;}}),now=options.now||Date.now,lookup=options.lookup||probe,transport=options.transport||http2Transport,notify=options.notify||(()=>{});
  let consecutive=0;
  for(const job of prioritizedJobs(work,dir)){if(journal.terminal.has(job.userId))continue;
   while(!stopped&&!journal.terminal.has(job.userId)){
    meta.nextAt=Math.max(meta.nextAt,sharedCooldown(dir));await wait(Math.max(0,meta.nextAt-now()));while(!stopped&&sharedCooldown(dir)>now()){meta.nextAt=Math.max(meta.nextAt,sharedCooldown(dir));atomic(files.meta,meta);await wait(meta.nextAt-now());}if(fs.existsSync(stopFile))stopped=true;if(stopped)break;
    meta.nextAt=now()+meta.intervalMs;meta.requests++;atomic(files.meta,meta);append(files.journal,{type:'start',userId:job.userId,at:now()});
    let headers;const result=await lookup({...session,handle:job.handle,id:job.userId},async(target,opts)=>{const response=await transport(target,opts);headers=response.headers;return response;},recipe,{includeRecord:true});
    if(!result.ok)meta.lastIssue={at:now(),userId:job.userId,handle:job.handle,httpStatus:result.httpStatus||0,failureKind:result.failureKind||'lookup-failed',responseFormat:result.responseFormat||'none',parserIssue:result.parserIssue||'unspecified',apiErrorCodes:(result.apiErrorCodes||[]).filter(code=>typeof code==='string'&&/^\d{1,6}$/.test(code)).slice(0,5),responseShape:result.responseShape||null};
    const pace=pacing(headers,result.httpStatus,meta.intervalMs,now(),consecutive);if(pace.quotas[0]){const old=meta.quotas?.[0],current=pace.quotas[0],delta=old?.limit===current.limit?current.reset-old.reset:0;meta.quotaWindowMs=Math.max(meta.quotaWindowMs||900000,current.reset-now(),delta>0?delta:0);}Object.assign(meta,pace);if(result.httpStatus===429||pace.quotas.some(q=>q.scope==='app24h'&&q.remaining===0))shareCooldown(dir,pace.nextAt);
    if(result.ok&&result.identityVerified){const record=model.record(result.record,job,now());append(files.journal,{type:'result',userId:job.userId,record});journal.terminal.set(job.userId,{type:'result',record});meta.completed++;if(record.status==='known')meta.known++;else meta.missing++;const minute=Math.floor(record.checkedAt/60000);meta.progressBuckets=(meta.progressBuckets||[]).filter(row=>row.minute>minute-120&&row.minute<=minute);let bucket=meta.progressBuckets.find(row=>row.minute===minute);if(!bucket){bucket={minute,completed:0};meta.progressBuckets.push(bucket);}bucket.completed++;meta.lastCompletedAt=record.checkedAt;consecutive=0;meta.profileMissingStreak=0;}
    else if(missingUserResponse(result)){
     meta.profileMissingStreak=Math.min(3,meta.profileMissingStreak+1);
     if(meta.profileMissingStreak>=3){meta.pauseReason='consecutive-profile-missing';atomic(files.meta,meta);append(files.journal,{type:'defer',userId:job.userId});}
     else{reviewMissingProfile(files.journal,journal,job);meta.review++;consecutive=0;}
    }
    else if(result.failureKind==='identity-rejected'){meta.profileMissingStreak=0;append(files.journal,{type:'review',userId:job.userId,reason:'identity-rejected'});journal.terminal.set(job.userId,{type:'review',reason:'identity-rejected'});meta.review++;consecutive=0;}
    else if([429,503].includes(result.httpStatus)||result.failureKind==='server-busy'){
     consecutive++;if(result.failureKind==='server-busy'&&result.httpStatus!==503)Object.assign(meta,pacing(headers,503,meta.intervalMs,now(),consecutive-1));
     atomic(files.meta,meta);append(files.journal,{type:'defer',userId:job.userId});
    }else{
     meta.pauseReason=['authentication-rejected','access-denied','http-not-found','network-or-timeout','response-too-large','api-error','unexpected-response','redirect-not-followed'].includes(result.failureKind)?result.failureKind:'lookup-failed';atomic(files.meta,meta);append(files.journal,{type:'defer',userId:job.userId});
    }
    atomic(files.meta,meta);notify(summary(meta));if(fs.existsSync(stopFile))stopped=true;if(meta.pauseReason||stopped)break;
   }
   if(meta.pauseReason||stopped)break;
  }
  return {stopped,...summary(meta)};
 }finally{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);release();}
}
async function exportResults(dir,out){const files=paths(dir);if([...Object.values(files),path.join(dir,'worker.lock')].some(file=>path.resolve(file)===path.resolve(out)))throw Error('Result path conflicts with worker state.');const release=acquire(dir);try{const work=model.batch(readJson(files.batch)),journal=await loadJournal(files.journal,work),records=[],reviews=[];for(const [userId,item]of journal.terminal)if(item.type==='result')records.push(item.record);else reviews.push({userId,reason:item.reason,...(item.detail==='user-result-missing'?{detail:item.detail}:{})});for(const userId of journal.started)reviews.push({userId,reason:'interrupted-request'});
 const result={schema:1,kind:'xflushx-location-results',batchId:work.batchId,viewer:work.viewer,records,reviews,completedAt:records.length+reviews.length===work.jobs.length?Date.now():0};model.results(result,work);atomic(out,result);return {exported:records.length,review:reviews.length,complete:!!result.completedAt};}finally{release();}}
let operation='arguments';
async function main(){const args=process.argv.slice(2),mode=args.shift(),flags={};while(args.length){const key=args.shift();if(!['--state','--queue','--credentials-file','--template','--out','--resume','--recover-lock'].includes(key)||Object.hasOwn(flags,key))throw Error('Unsupported option.');flags[key]=['--resume','--recover-lock'].includes(key)?true:args.shift();if(!flags[key]||typeof flags[key]==='string'&&flags[key].startsWith('--'))throw Error('Missing option value.');}if(!flags['--state'])throw Error('State folder required.');const dir=path.resolve(flags['--state']);operation=mode;let result;
 if(mode==='--init'&&flags['--queue'])result=initialize(flags['--queue'],dir);
 else if(mode==='--stop'){readJson(paths(dir).meta,16384);atomic(path.join(dir,'stop-request.json'),{stop:true});result={stopRequested:true};}
 else if(mode==='--status')result=summary(readJson(paths(dir).meta,16384));
 else if(mode==='--export-results'&&flags['--out'])result=await exportResults(dir,flags['--out']);
 else if(mode==='--run'&&flags['--credentials-file']&&flags['--template'])result=await runWorker(dir,flags['--credentials-file'],flags['--template'],{resume:flags['--resume'],recoverLock:flags['--recover-lock'],notify:value=>console.log(JSON.stringify(value))});
 else throw Error('Choose init, run, status or export-results.');console.log(JSON.stringify(result,null,2));}
function failure(error){const categories={EEXIST:'worker-lock-present',ENOENT:'missing-file',EACCES:'access-denied',EPERM:'access-denied'};const category=categories[error?.code]||(error?.name==='SyntaxError'?'invalid-json':'local-validation-error');const messages={'worker-lock-present':'A worker lock exists. Stop the worker and wait for its current request to finish before exporting. A stale lock requires explicit recovery.','missing-file':'A required local worker, state or credential file is missing. Check the configured paths.','access-denied':'The operating system denied access to a local worker file.','invalid-json':'A local JSON file could not be parsed. No file contents are printed.','local-validation-error':'The worker stopped after a local validation, setup or transport error.'};return {ok:false,category,operation,error:messages[category],existingDataPreserved:true};}
module.exports={prioritizedJobs,missingUserResponse,failure,atomic,initialize,loadJournal,pacing,runWorker,exportResults};
if(require.main===module)main().catch(error=>{process.exitCode=1;console.error(JSON.stringify(failure(error)));});
