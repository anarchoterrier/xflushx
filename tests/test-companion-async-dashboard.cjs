const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
(async()=>{
 class Element{constructor(){this.value='';this.hidden=false;this.children=[];this.attributes={};this.textContent='';}append(...rows){this.children.push(...rows);}replaceChildren(...rows){this.children=rows;}setAttribute(k,v){this.attributes[k]=v;}focus(){}}
 const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);},calls=[],timers=[];let chartsReady=false,renders=0;
 const snapshot={capturedAt:100,rules:{enabled:true,missingLocationAction:'allow',labels:['India']},dashboard:{cacheTotal:2}};
 const c=vm.createContext({document:{getElementById:get,createElement:()=>new Element(),hidden:false},Date,Promise,AbortSignal,Error,setInterval(){},setTimeout:fn=>{timers.push(fn);return timers.length;},renderCompanionDashboard(){renders++;},fetch:async(url)=>{calls.push(url);const charts=url.includes('?charts=1');return new Response(JSON.stringify({snapshot:charts&&chartsReady?snapshot:null,receivedAt:charts&&chartsReady?100:null,inbox:[],rules:snapshot.rules,piMode:true,chartsPending:charts&&!chartsReady}),{status:200});}});
 vm.runInContext(fs.readFileSync('companion/app.js','utf8'),c);vm.runInContext("token='synthetic-only-token'",c);
 await c.refresh();assert.deepEqual(calls,['/api/status'],'lookup login must not request expensive charts');
 c.showTab('dashboard');await new Promise(setImmediate);assert.equal(calls.at(-1),'/api/status?charts=1');assert.equal(get('dashboardSource').textContent,'Preparing saved dashboard statistics…');assert.equal(timers.length,1);
 chartsReady=true;timers.shift()();await new Promise(setImmediate);assert.ok(renders>=2);assert.equal(c.getCompanionSnapshot().capturedAt,100);
 c.showTab('lookup');await new Promise(setImmediate);assert.equal(calls.at(-1),'/api/status');
 console.log('Dashboard refresh requests charts only for visible chart/share tabs, shows loading while cached projections build, and automatically displays the finished snapshot. Synthetic browser only.');
})().catch(error=>{console.error(error);process.exitCode=1;});
