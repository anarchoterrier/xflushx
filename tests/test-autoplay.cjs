const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
class Element{constructor(videos=[]){this.videos=videos;}matches(){return false;}querySelectorAll(){return this.videos;}}
class Media extends Element{play(){this.plays=(this.plays||0)+1;this.paused=false;return Promise.resolve();}}
class Video extends Media{constructor(src='clip.mp4'){super();this.src=src;this.currentSrc=src;this.poster='poster';this.paused=true;this.isConnected=true;this.attrs=new Set(['autoplay']);}hasAttribute(a){return this.attrs.has(a);}removeAttribute(a){this.attrs.delete(a);}pause(){this.paused=true;this.pauses=(this.pauses||0)+1;}querySelectorAll(){return [];}}
(async()=>{
 const events={},messages={},videos=[];let observe;
 const window={addEventListener:(n,f)=>messages[n]=f,postMessage:()=>{}},document={documentElement:{},querySelectorAll:()=>videos,addEventListener:(n,f)=>events[n]=f};
 const c=vm.createContext({window,document,location:{origin:'https://x.com'},Element,HTMLMediaElement:Media,HTMLVideoElement:Video,MutationObserver:class{constructor(f){observe=f;}observe(){}}});vm.runInContext(fs.readFileSync('extension/autoplay.js','utf8'),c);
 const video=new Video();videos.push(video);await video.play();assert.equal(video.plays,undefined,'script autoplay stopped before native play');assert.equal(video.hasAttribute('autoplay'),false);
 const ad=new Video('advert.mp4');ad.paused=false;events.play({target:ad});assert.equal(ad.paused,true,'native autoplay and advertisements paused');
 const gesture=(target,extras={})=>messages.pointerdown({type:'pointerdown',button:0,isTrusted:true,composedPath:()=>[target],...extras});
 gesture(video,{isTrusted:false});await video.play();assert.equal(video.plays,undefined,'synthetic click cannot authorize playback');gesture(video,{button:2});await video.play();assert.equal(video.plays,undefined,'right-click media menu does not start playback');
 gesture(video);await video.play();assert.equal(video.plays,1,'manual play permitted');events.playing({target:video});assert.equal(video.paused,false);
 video.currentSrc=video.src='replacement.mp4';await video.play();assert.equal(video.plays,1,'recycled player does not authorize next source');
 const lazy=new Video('');gesture(lazy);lazy.src=lazy.currentSrc='lazy-loaded.mp4';await lazy.play();assert.equal(lazy.plays,1,'manual click can load a previously empty player');const controls=new Element([video]);messages.keydown({type:'keydown',key:'Enter',isTrusted:true,composedPath:()=>[controls]});await video.play();assert.equal(video.plays,2,'keyboard play supported');events.pause({target:video});await video.play();assert.equal(video.plays,2,'paused player cannot restart itself');
 const setting=value=>messages.message({source:window,origin:'https://x.com',data:{source:'xlc-feature-settings',preventVideoAutoplay:value}});
 setting(false);await video.play();assert.equal(video.plays,3,'toggle off restores ordinary play');setting(true);assert.equal(video.paused,true,'enabling pauses unapproved playback');
 const inserted=new Video();inserted.paused=false;observe([{type:'childList',addedNodes:[inserted]}]);assert.equal(inserted.paused,true,'new dynamic player blocked');
 const detached=new Video();detached.isConnected=false;await detached.play();assert.equal(detached.plays,1,'offscreen conversion media unaffected');
 const post=new Element([ad]);post.matches=()=>true;gesture(post);await ad.play();assert.equal(ad.plays,undefined,'clicks on whole posts cannot approve unrelated ads');
 const manifest=JSON.parse(fs.readFileSync('extension/manifest.json'));assert.ok(manifest.content_scripts.some(s=>s.run_at==='document_start'&&s.js.includes('content-mode.js')));assert.ok(fs.readFileSync('extension/hybrid-worker.js','utf8').includes("world:'MAIN',files:['clean-links.js','autoplay.js']"));
 console.log('Autoplay blocking, ad/native/dynamic players, trusted manual controls, source changes, toggle, detached media and manifest wiring passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
