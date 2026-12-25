const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('companion/app.js','utf8'),key='xflushx.companion.login.v1',credential='synthetic-companion-access-token-000000';
const flush=()=>new Promise(setImmediate);
function browser(saved=new Map(),mode='ok',blocked=false){
 class Element{constructor(){this.value='';this.checked=true;this.hidden=false;this.children=[];this.attributes={};}append(...rows){this.children.push(...rows);}replaceChildren(...rows){this.children=rows;}setAttribute(k,v){this.attributes[k]=v;}focus(){}}
 const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);},events={},calls=[];
 const context=vm.createContext({document:{getElementById:get,createElement:()=>new Element(),hidden:false},Date,AbortSignal,Error,setInterval(){},addEventListener:(name,fn)=>{events[name]=fn;},renderCompanionDashboard(){},localStorage:{getItem:k=>{if(blocked)throw Error('disabled');return saved.get(k)||null;},setItem:(k,v)=>{if(blocked)throw Error('disabled');saved.set(k,v);},removeItem:k=>saved.delete(k)},fetch:async(url,options)=>{calls.push({url,options});if(mode==='network')throw Error('offline');return new Response(JSON.stringify(mode==='unauthorized'?{error:'Authentication required.'}:{snapshot:null,receivedAt:null,inbox:[]}),{status:mode==='unauthorized'?401:200});}});
 vm.runInContext(source,context);return {context,get,events,calls};
}
(async()=>{
 const saved=new Map(),first=browser(saved);first.get('token').value=credential;first.get('login').onsubmit({preventDefault(){}});await flush();assert.equal(saved.get(key),credential,'only a successful checked login is saved');
 const restored=browser(saved);await flush();assert.equal(restored.get('loginPanel').hidden,true);assert.equal(restored.calls[0].options.headers.Authorization,'Bearer '+credential);assert.ok(restored.calls.every(call=>!call.url.includes(credential)));
 const offline=browser(saved,'network');await flush();assert.equal(saved.get(key),credential,'temporary outages retain the remembered login');assert.equal(offline.get('connectionAlert').hidden,false);
 restored.get('disconnect').onclick();assert.equal(saved.has(key),false);assert.ok(restored.calls.every(call=>!call.url.includes('/command')),'disconnect never pauses Pi work');
 saved.set(key,credential);const rejected=browser(saved,'unauthorized');await flush();assert.equal(saved.has(key),false);assert.equal(rejected.get('loginPanel').hidden,false);
 const tab=browser(saved);tab.get('rememberLogin').checked=false;tab.get('token').value=credential;tab.get('login').onsubmit({preventDefault(){}});await flush();assert.equal(tab.get('loginPanel').hidden,true);assert.equal(saved.size,0);
 const unavailable=browser(saved,'ok',true);unavailable.get('token').value=credential;unavailable.get('login').onsubmit({preventDefault(){}});await flush();assert.equal(unavailable.get('loginPanel').hidden,true);assert.match(unavailable.get('status').textContent,/could not save/);
 const otherTab=browser(new Map([[key,credential]]));await flush();otherTab.events.storage({key,newValue:null});assert.equal(otherTab.get('content').hidden,true);assert.equal(vm.runInContext('token',otherTab.context),'');
 console.log('Remembered companion logins reconnect after reload, remain through outages, clear on rejection/disconnect across tabs, support opt-out, and degrade to a tab-only login when storage is unavailable.');
})().catch(error=>{console.error(error);process.exitCode=1;});
