// SPDX-License-Identifier: GPL-3.0-only
globalThis.xflushxPostDate=function(postId,datetime){
 let date=datetime?new Date(datetime):null;
 if(!date||!Number.isFinite(date.getTime())){
  try{const ms=Number((BigInt(postId)>>22n)+1288834974657n);date=new Date(ms);if(!/^\d{15,25}$/.test(postId)||ms<1288834974657||ms>Date.now()+86400000)return 'Post date unavailable';}catch{return 'Post date unavailable';}
 }
 return new Intl.DateTimeFormat('en-US',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(date);
};
// A fresh canvas contains only the requested post fields, never timeline controls.
globalThis.xflushxScreenshotLines=function(context,text,width){
 const lines=[];for(const paragraph of String(text||'').split('\n')){
  let line='';for(const word of paragraph.split(/(\s+)/)){
   if(context.measureText(line+word).width<=width){line+=word;continue;}
   if(line.trim()){lines.push(line.trimEnd());line='';}
   if(context.measureText(word).width<=width){line=word.trimStart();continue;}
   for(const letter of Array.from(word)){if(line&&context.measureText(line+letter).width>width){lines.push(line);line='';}line+=letter;}
  }lines.push(line.trimEnd());
 }return lines;
};
globalThis.xflushxRenderPostScreenshot=async function(post,loadImage){
 const results=await Promise.allSettled([post.avatar,...post.media.slice(0,4).map(m=>m.url)].map(async url=>{if(!url)return null;return loadImage(url);}));
 const failed=results.find(r=>r.status==='rejected');if(failed){for(const result of results)if(result.status==='fulfilled')result.value?.close?.();throw Error('Could not load a post image: '+failed.reason.message);}
 const assets=results.map(r=>r.value);
 try{
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');if(!ctx)throw Error('Canvas export unavailable.');
  const W=1080,P=64,CW=W-P*2;ctx.font='34px Arial, sans-serif';const lines=xflushxScreenshotLines(ctx,post.text,CW-48);
  const nameLines=(()=>{ctx.font='bold 34px Arial, sans-serif';return xflushxScreenshotLines(ctx,post.name,CW-180);})();
  const headerHeight=Math.max(138,nameLines.length*42+90),bodyHeight=post.text?lines.length*46+28:0;
  const pictures=assets.slice(1),single=pictures.length===1;
  const imageHeight=!pictures.length?0:single?Math.min(1400,Math.max(260,(CW-48)*pictures[0].height/pictures[0].width)):pictures.length===2?430:800;
  const H=P*2+headerHeight+bodyHeight+(pictures.length?imageHeight+52:0)+74;
  if(H>28000)throw Error('This post is too long for a single PNG.');canvas.width=W;canvas.height=H;
  const rounded=(x,y,w,h,r)=>{ctx.beginPath();ctx.roundRect(x,y,w,h,r);};
  const gradient=ctx.createLinearGradient(0,0,W,H);gradient.addColorStop(0,'#1c2b3a');gradient.addColorStop(1,'#0b1017');ctx.fillStyle=gradient;ctx.fillRect(0,0,W,H);
  ctx.fillStyle='#111820';rounded(32,32,W-64,H-64,28);ctx.fill();ctx.strokeStyle='#2d3946';ctx.lineWidth=2;ctx.stroke();
  let y=P;
  ctx.save();rounded(P,y,100,100,50);ctx.clip();ctx.fillStyle='#293747';ctx.fillRect(P,y,100,100);if(assets[0])ctx.drawImage(assets[0],P,y,100,100);ctx.restore();
  ctx.fillStyle='#f0f3f6';ctx.font='bold 34px Arial, sans-serif';ctx.textBaseline='top';nameLines.forEach((line,i)=>ctx.fillText(line,P+126,y+i*42));
  let hy=y+nameLines.length*42+8;ctx.font='26px Arial, sans-serif';ctx.fillStyle='#9caebd';ctx.fillText('@'+post.handle,P+126,hy);
  hy+=36;ctx.font='23px Arial, sans-serif';ctx.fillStyle=post.country.includes('XX')?'#f4a1ad':'#9bbbd4';const origin=xflushxScreenshotLines(ctx,post.country,CW-150)[0];ctx.fillText(origin,P+126,hy);
  y+=headerHeight;
  if(post.text){ctx.fillStyle='#f0f3f6';ctx.font='34px Arial, sans-serif';lines.forEach((line,i)=>ctx.fillText(line,P+24,y+i*46));y+=bodyHeight;}
  if(pictures.length){
   ctx.fillStyle='#91a5b6';ctx.font='21px Arial, sans-serif';ctx.fillText(post.media.some(m=>m.video)?'Media preview':single?'':'Image previews · '+post.media.length+' images',P+24,y);y+=30;
   const gap=12,area=CW-48;
   for(let i=0;i<pictures.length;i++){
    const image=pictures[i],cols=single?1:2,rows=pictures.length<=2?1:2;
    const w=(area-gap*(cols-1))/cols,h=(imageHeight-gap*(rows-1))/rows,x=P+24+(i%cols)*(w+gap),top=y+Math.floor(i/cols)*(h+gap);
    ctx.save();rounded(x,top,w,h,16);ctx.clip();ctx.fillStyle='#080d12';ctx.fillRect(x,top,w,h);
    const scale=single?Math.min(w/image.width,h/image.height):Math.max(w/image.width,h/image.height),dw=image.width*scale,dh=image.height*scale;ctx.drawImage(image,x+(w-dw)/2,top+(h-dh)/2,dw,dh);
    if(i===3&&post.media.length>4){ctx.fillStyle='#0009';ctx.fillRect(x,top,w,h);ctx.fillStyle='#fff';ctx.font='bold 54px Arial, sans-serif';ctx.fillText('+'+(post.media.length-4),x+24,top+24);}ctx.restore();
   }y+=imageHeight+22;
  }
  ctx.fillStyle='#8396a7';ctx.font='21px Arial, sans-serif';ctx.fillText(post.time||'Post date unavailable',P+24,y+12);ctx.font='19px Arial, sans-serif';ctx.fillText('x.com/'+post.handle+'/status/'+post.postId,P+24,y+44);
  return canvas.toDataURL('image/png').split(',')[1];
 }finally{for(const image of assets)image?.close?.();}
};
