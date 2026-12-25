const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
(async()=>{
 const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',value:'',hidden:false,disabled:false,addEventListener(){},focus(){}});return nodes.get(id);};let tick,permission=false,connects=0,state={mode:'chrome'};
 $('executionOrigin').value='http://192.168.178.56:8765';$('viewer').value='99';$('executionToken').value='synthetic-companion-token-00000000';
 const c=vm.createContext({$,Date,URL,companionOrigin:value=>new URL(value).origin,setInterval:fn=>{tick=fn;},chrome:{permissions:{request:async()=>permission}},piCall:async type=>{if(type==='execution-connect'){connects++;state={mode:'hybrid',stage:'connected',outbox:0,lastSyncAt:Date.now(),hasSavedToken:true,savedOrigin:'http://192.168.178.56:8765',savedViewer:'99'};}return state;}});
 const source=fs.readFileSync('extension/companion.js','utf8');vm.runInContext(source.slice(source.indexOf('let executionBusy=')),c);await new Promise(setImmediate);
 await $('executionConnectionForm').onsubmit({preventDefault(){}});assert.equal(connects,0);assert.equal($('executionError').hidden,false);assert.match($('executionError').textContent,/declined/);
 await tick();await tick();await new Promise(setImmediate);assert.match($('executionError').textContent,/declined/,'status refresh must not erase a connection failure');assert.match($('executionStatus').textContent,/Full Chrome mode/);
 permission=true;await $('executionConnectionForm').onsubmit({preventDefault(){}});assert.equal(connects,1);assert.equal($('executionError').hidden,true);assert.match($('executionStatus').textContent,/Pi companion mode.*connected.*Synced/);assert.equal($('executionToken').value,'');
 state={...state,error:'HTTP 401: access token rejected'};await tick();await new Promise(setImmediate);assert.equal($('executionError').hidden,false);assert.match($('executionError').textContent,/401/);
 state={...state,error:'',lastSyncAt:Date.now()+1000};await tick();await new Promise(setImmediate);assert.equal($('executionError').hidden,true);
 $('executionToken').value='synthetic-private-value';c.showExecutionError('Error synthetic-private-value');assert.ok(!$('executionError').textContent.includes('synthetic-private-value'));
 console.log('Connection failures survive status polling, successful retries show mode/sync time, backend failures remain visible, and error feedback redacts entered tokens.');
})().catch(error=>{console.error(error);process.exitCode=1;});
