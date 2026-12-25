const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
(async()=>{
 class Element{constructor(){this.hidden=false;this.disabled=false;this.children=[];this.open=false;}addEventListener(){}showModal(){this.open=true;}close(){this.open=false;}removeAttribute(name){delete this[name];}}
 const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};let pending,tick,reloads=0,calls=[],state={version:'1.40.22',pendingRestart:false,github:{state:'idle'}},hold;
 const c=vm.createContext({$,token:'synthetic-local-session',location:{reload(){reloads++;}},setInterval:fn=>{tick=fn;},run:fn=>{pending=Promise.resolve().then(fn);},api:async(path)=>{calls.push(path);if(path==='/api/update/check'){state={...state,github:{state:'available',latestVersion:'1.40.23',message:'Available'}};}if(path==='/api/update/github-install'){await new Promise(resolve=>{hold=resolve;});state={...state,github:{state:'downloading',latestVersion:'1.40.23',received:10,size:100,message:'Downloading'}};}return structuredClone(state);}});
 vm.runInContext(fs.readFileSync('companion/update-ui.js','utf8'),c);$('companionUpdateButton').onclick();await pending;assert.ok(calls.includes('/api/update/check'));assert.equal($('companionGitHubInstall').disabled,false);
 const installing=$('companionGitHubInstall').onclick();await $('companionGitHubInstall').onclick();assert.equal(calls.filter(path=>path==='/api/update/github-install').length,1);hold();await installing;assert.equal($('companionGitHubProgress').hidden,false);assert.equal(c.companionUpdating,true);
 state={version:'1.40.23',pendingRestart:false,github:{state:'idle'}};await tick();assert.equal(reloads,1);
 console.log('Update dialog checks GitHub when opened, starts one direct-download installation, shows progress, suppresses expected restart alerts and reloads after the installed version is confirmed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
