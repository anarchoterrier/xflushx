const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
(async()=>{
 const drawn=[],images=[];let canvas;
 const ctx={measureText:s=>({width:Array.from(s).length*17}),createLinearGradient:()=>({addColorStop(){}}),beginPath(){},roundRect(){},fill(){},stroke(){},fillRect(){},save(){},restore(){},clip(){},drawImage:(...a)=>images.push(a),fillText:text=>drawn.push(text)};
 const c=vm.createContext({Intl,Date,document:{createElement:()=>canvas={getContext:()=>ctx,toDataURL:()=> 'data:image/png;base64,iVBORw0KGgo='}}});vm.runInContext(fs.readFileSync('extension/post-screenshot-render.js','utf8'),c);
 const date='2026-12-01T22:45:00Z',id=(((BigInt(Date.parse(date))-1288834974657n)<<22n)+1n).toString();
 assert.equal(c.xflushxPostDate(id),'Dec 1, 2026');assert.equal(c.xflushxPostDate(id,'2026-11-30T23:10:00Z'),'Nov 30, 2026');assert.equal(c.xflushxPostDate('bad'),'Post date unavailable');
 const post={name:'Example Author',handle:'example',postId:id,country:'US / US · United States',time:c.xflushxPostDate(id),text:'Visible text with a long URL https://example.com/'+ 'a'.repeat(90),avatar:'avatar',media:[{url:'photo'}]};let closed=0;
 const load=async()=>({width:1600,height:900,close:()=>closed++});assert.equal(await c.xflushxRenderPostScreenshot(post,load),'iVBORw0KGgo=');assert.ok(drawn.includes('Example Author'));assert.ok(drawn.includes('@example'));assert.ok(drawn.includes('Dec 1, 2026'));assert.ok(!drawn.includes('20h'));assert.ok(drawn.some(s=>s.includes('United States')));assert.equal(images.length,2);assert.equal(closed,2);assert.equal(canvas.width,1080);assert.ok(canvas.height>500);for(const word of ['Reply','Retweet','Like','Bookmark','Share','989','14K'])assert.ok(!drawn.includes(word));
 assert.ok(c.xflushxScreenshotLines(ctx,'abc def\nnext',70).every(line=>ctx.measureText(line).width<=70));
 drawn.length=0;await c.xflushxRenderPostScreenshot({...post,media:Array.from({length:5},(_,i)=>({url:String(i)}))},load);assert.ok(drawn.includes('Image previews · 5 images'));assert.ok(drawn.includes('+1'));
 await assert.rejects(c.xflushxRenderPostScreenshot(post,async()=>{throw Error('offline');}),/Could not load a post image/);
 console.log('Post PNG layout, exact calendar date, text wrapping, media grid, image cleanup and absence of action counts passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
