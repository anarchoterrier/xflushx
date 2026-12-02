const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const encode=s=>Buffer.from(s).toString('base64');
function run(user,{nested=true,fetch=false}={}){
 let scan;const messages=[];
 const link={href:'https://x.com/example',getClientRects:()=>[1],matches:()=>false,__reactProps$test:nested?{children:{props:{user}}}:{user}};
 const window={postMessage:m=>messages.push(m)};
 if(fetch)window.fetch=()=>Promise.resolve({ok:true,clone:()=>({json:()=>Promise.resolve({data:{user}})})});
 const c=vm.createContext({atob,URL,location:{origin:'https://x.com',href:'https://x.com/home',pathname:'/home'},window,document:{querySelectorAll:()=>[link]},setInterval:fn=>scan=fn});
 vm.runInContext(fs.readFileSync('extension/identity.js','utf8'),c);
 if(fetch)return window.fetch('/i/api/graphql/test/Timeline').then(()=>new Promise(resolve=>setImmediate(()=>resolve(messages))));
 scan();return messages;
}
(async()=>{
 const fragment={core:{screen_name:'example',name:'Example'},__id:encode('User:42'),__fragments:{userBadges_user:{},userScreenName_user:{}}};
 assert.equal(run(fragment)[0].userId,'42','fragment nested in children yields numeric account ID');
 assert.equal(run(fragment,{nested:false})[0].handle,'example');
 assert.equal((await run(fragment,{fetch:true}))[0].userId,'42','passive response reader supports same format');
 for(const value of ['Tweet:42','User:not-numeric','User:42extra','User:','User:'+ '1'.repeat(26)])assert.equal(run({...fragment,__id:encode(value)}).length,0,value);
 for(const value of ['!!!','VXNlcjox=bad',''])assert.equal(run({...fragment,__id:value}).length,0,'malformed reference rejected');
 assert.equal(run({...fragment,rest_id:'99'}).length,0,'conflicting numeric ID rejected');
 assert.equal(run({...fragment,rest_id:'42',id_str:'42'})[0].userId,'42');
 assert.equal(run({...fragment,core:{screen_name:'different'}}).length,0,'handle must match rendered profile');
 assert.equal(run({core:fragment.core,__id:encode('User:1251900966770794498')})[0].userId,'1251900966770794498','large IDs stay strings');
 console.log('Relay fragment extraction, children traversal, passive response handling, malformed types, conflicts and immutable-ID checks passed.');
})().catch(e=>{console.error(e);process.exit(1);});
