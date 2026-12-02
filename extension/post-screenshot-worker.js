// SPDX-License-Identifier: GPL-3.0-only
async function postScreenshotAction(message){
 if(message.type==='post-screenshot-save'){
  const data=message.base64;if(typeof data!=='string'||data.length>35*1024*1024||!/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(data))throw Error('Invalid or oversized PNG.');
  const handle=/^[A-Za-z0-9_]{1,15}$/.test(message.handle||'')?message.handle:'post';
  if(typeof message.postId!=='string'||!/^\d{1,25}$/.test(message.postId))throw Error('Invalid post ID.');
  await chrome.downloads.download({url:'data:image/png;base64,'+data,filename:'xflushx-'+handle+'-'+message.postId+'.png',conflictAction:'uniquify',saveAs:true});return {ok:true};
 }
 const url=new URL(message.url);
 if(url.protocol!=='https:'||url.hostname!=='pbs.twimg.com'||url.username||url.password||url.port||!/^\/(media|profile_images|default_profile_images|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(url.pathname))throw Error('Unsupported screenshot image.');
 const response=await fetch(url.href,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)});if(!response.ok)throw Error('Image fetch failed: HTTP '+response.status);
 const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();if(type&&!['image/png','image/jpeg','image/webp','image/gif','image/avif'].includes(type))throw Error('Unsupported screenshot image type.');
 if(Number(response.headers.get('content-length'))>15*1024*1024)throw Error('Screenshot image is too large.');
 const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length>15*1024*1024)throw Error('Screenshot image is too large.');
 let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return {base64:btoa(binary),mime:type||'image/jpeg'};
}
