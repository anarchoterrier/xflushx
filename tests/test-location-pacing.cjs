const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('tests/test-extension.cjs','utf8').split('(async()=>{')[0],harness=new Function('require',source+';return harness;')(require);
(async()=>{
 const h=harness();await vm.runInContext('tail',h.context);let now=1800000000000;h.context.Date=class extends Date{static now(){return now;}};
 const header=values=>({get:name=>values[name]??null}),healthy=header({'x-rate-limit-limit':'150','x-rate-limit-remaining':'140','x-rate-limit-reset':String((now+300000)/1000)});
 const pace=headers=>h.context.locationLookupPacing(headers,now);
 assert.equal(pace(healthy).delayMs,5000);assert.equal(pace(header({})).delayMs,30000);assert.equal(pace(header({'x-rate-limit-limit':'150','x-rate-limit-remaining':'151','x-rate-limit-reset':String((now+300000)/1000)})).delayMs,30000);
 const low=pace(header({'x-rate-limit-limit':'150','x-rate-limit-remaining':'30','x-rate-limit-reset':String((now+300000)/1000)}));assert.equal(low.nextAt,now+305000);
 const slow=pace(header({'x-rate-limit-limit':'150','x-rate-limit-remaining':'40','x-rate-limit-reset':String((now+300000)/1000)}));assert.equal(slow.delayMs,33000);
 assert.equal(pace(header({'x-rate-limit-limit':'150','x-rate-limit-remaining':'140','x-rate-limit-reset':String((now+300000)/1000),'x-app-limit-24hour-limit':'1000','x-app-limit-24hour-remaining':'200','x-app-limit-24hour-reset':String((now+3600000)/1000)})).delayMs,3605000);
 await h.context.reserveLocationRequest();h.data.nextRequestAt=now+60000;await h.context.applyLocationLookupPacing({headers:healthy});assert.equal(h.data.nextRequestAt,now+60000,'cannot shorten a different action reservation');
 await h.context.reserveLocationRequest();h.data.rateLimitUntil=now+120000;await h.context.applyLocationLookupPacing({headers:healthy});assert.equal(h.data.nextRequestAt,now+120000,'cannot bypass cooldown');h.data.rateLimitUntil=0;h.data.nextRequestAt=0;
 let calls=0;h.context.fetch=async url=>{calls++;return {ok:true,headers:healthy,json:async()=>url.includes('AboutAccountQuery')?{data:{user_result_by_screen_name:{result:{rest_id:'42',about_profile:{account_based_in:'India'}}}}}:url.includes('friendships/show')?{relationship:{source:{muting:false}}}:{id_str:'42',muting:true}};};
 await h.send();assert.equal(calls,1);assert.equal(h.data.nextRequestAt,now+5000);assert.equal(h.data.locationPacing.source,'X location quota headers');
 await h.context.drainAccountQueue();assert.equal(calls,1);now+=5000;await h.context.drainAccountQueue();assert.equal(calls,3,'cached matching account mutes after its slot');assert.equal(h.data.nextRequestAt,now+30000,'mute retains original spacing');assert.equal(h.data['mute:99:42'].status,'muted');
 const timers=[],alarms=[];h.context.setTimeout=(fn,delay)=>{timers.push({fn,delay});return 1;};h.context.chrome.alarms={create:async(name,spec)=>alarms.push({name,...spec})};h.context.scheduleLocationWake(now+5000);assert.equal(timers[0].delay,5000);assert.equal(alarms[0].name,'xflushx-location-wake');assert.ok(alarms[0].when>=now+30000);
 console.log('Location quota pacing, five-second floor, fallback, low/daily budgets, reservation/cooldown protection, real queue flow and unchanged mute spacing passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
