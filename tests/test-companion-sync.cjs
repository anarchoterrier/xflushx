const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const ext=require('node:path').join(__dirname,'../extension');
(async()=>{
 const items=new Map(),fetches=[],requests=[],timers=new Map();
 const get=id=>{if(!items.has(id))items.set(id,{value:'',hidden:true,disabled:false,options:[],addEventListener(){},append(o){this.options.push(o);if(!this.value)this.value=o.value;}});return items.get(id);};
 const manifest={version:'1.39.6',optional_host_permissions:['http://192.168.10.5/*']};
 const context={console,URL,AbortController,Blob,Date,JSON,Error,Option:class{constructor(text,value){this.text=text;this.value=value;}},
 document:{getElementById:get},setInterval:(fn,delay)=>{timers.set(1,{fn,delay});return 1;},clearInterval:id=>timers.delete(id),setTimeout,clearTimeout,
 chrome:{runtime:{getManifest:()=>manifest,sendMessage:async message=>message.type==='execution-status'?{mode:'chrome'}:{active:false}},storage:{local:{get:async()=>({lastMuteViewer:'123',auth_token:'X-SECRET'})}},permissions:{request:async arg=>{requests.push(arg);return true;}}},
 dashboardMetrics:()=>({total:1,origins:{verified:1},cacheTotal:2,pending:0,exceptions:0,countries:[],regions:[]}),
 activityShareMetrics:()=>({total:1,allTimeTotal:1,locations:[],allTimeLocations:[],investigated:{total:1,muted:1,notMuted:0,pending:0,failed:0,resolved:1}}),
 fetch:async (url,options)=>{fetches.push({url,options});return {ok:true,json:async()=>({receivedAt:Date.now()})};}};
 vm.createContext(context);
 for(const file of ['companion-model.js','companion.js'])vm.runInContext(fs.readFileSync(ext+'/'+file,'utf8'),context);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(get('startSync').disabled,false);
 assert.equal(get('syncPanel').hidden,false);
 get('syncToken').value='secret'.repeat(6);
 await get('startSync').onclick();
 assert.equal(JSON.stringify(requests),JSON.stringify([{origins:['http://192.168.10.5/*']}]));
 assert.equal(fetches.length,1);
 assert.equal(fetches[0].url,'http://192.168.10.5:8765/api/snapshot');
 assert.equal(fetches[0].options.redirect,'error');
 assert.equal(fetches[0].options.credentials,'omit');
 assert.ok(!fetches[0].options.body.includes('X-SECRET'));
 assert.ok(!fetches[0].options.body.includes('123'));
 assert.equal(get('syncToken').value,'');
 assert.equal(timers.get(1).delay,300000);
 await timers.get(1).fn();
 assert.equal(fetches.length,2);
 get('stopSync').onclick();
 assert.equal(timers.size,0);
 assert.equal(get('syncToken').value,'');
 assert.equal(get('syncNow').disabled,true);
 console.log('companion sync workflow tests passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
