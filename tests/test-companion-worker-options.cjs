const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
(async()=>{
 class Node{constructor(text=''){this.textContent=text;this.children=[];this.hidden=false;this.checked=false;this.dataset={};}append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.children=nodes;}removeAttribute(){} }
 const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,new Node());return nodes.get(id);},calls=[];
 let state={configured:true,running:false,state:'stopped',discoveryEnabled:true,followersEnabled:true,recipes:{UserTweets:true,TweetDetail:true},tasks:{},operations:Object.fromEntries(['UserTweets','TweetDetail','Followers'].map(op=>[op,{nextAt:0,quota:[],pauseReason:''}])),authors:0,previouslyCached:0,waitingLocations:0,followersCached:12};
 const c=vm.createContext({$,Date,Number,structuredClone,document:{createTextNode:text=>new Node(text)},el:(tag,text)=>new Node(text),setInterval:()=>{},token:'synthetic-local-token',api:async(path,body)=>{calls.push({path,body});assert.equal(path,'/api/processing/command');state={...state,discoveryEnabled:body.discoveryEnabled,followersEnabled:body.followersEnabled};return state;}});
 vm.runInContext(fs.readFileSync('companion/processing-ui.js','utf8'),c);c.piEngineConfigured=false;c.renderProcessingStatus(state);
 assert.equal($('processingApply').hidden,false);assert.equal($('processingApply').disabled,false);assert.ok($('processingNote').textContent.includes('File-handoff collection mode'));
 $('processingDiscoveryEnabled').checked=false;await $('processingDiscoveryEnabled').onchange();await $('processingApply').onclick();assert.equal(calls[0].body.action,'configure');assert.equal(calls[0].body.discoveryEnabled,false);assert.equal(calls[0].body.followersEnabled,true);assert.equal(state.state,'stopped');
 c.piEngineConfigured=true;state={...state,running:true,state:'running'};c.renderProcessingStatus(state);assert.equal($('processingApply').hidden,false);assert.equal($('processingDiscoveryEnabled').disabled,false);assert.ok($('processingNote').textContent.includes('Pi companion mode'));
 assert.ok($('processingOperations').children[0].children.some(node=>node.textContent==='Paused by worker options'));
 c.renderProcessingStatus({...state,configured:false,running:false,state:'needs-setup'});assert.equal($('processingApply').hidden,false);assert.equal($('processingApply').disabled,true);
 console.log('Apply worker options remains visible in legacy and automatic Pi modes, saves selected flags without starting work, and identifies paused operations and missing setup.');
})().catch(error=>{console.error(error);process.exitCode=1;});
