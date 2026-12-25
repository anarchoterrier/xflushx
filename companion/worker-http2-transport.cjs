'use strict';
// Standard Node HTTP/2 transport; verified TLS, one request, no browser impersonation or verification-token generation.
const http2=require('node:http2'),zlib=require('node:zlib');
const MAX=512*1024,ORIGINS=new Set(['https://x.com','https://twitter.com','https://api.x.com']);
function createHttp2Transport(connect=http2.connect,config={}){
 const operations=new Set(config.operations||['AboutAccountQuery']),maximum=config.maxBytes||MAX;
 if([...operations].some(name=>!['AboutAccountQuery','UserTweets','UserOriginalsTimeline','TweetDetail','UserByScreenName'].includes(name))||maximum<MAX||maximum>2*1024*1024)throw Error('Unsupported transport configuration.');
 return async function transport(target,options){
  const url=new URL(target);
  const read=options.method==='GET'&&options.body===undefined&&/^\/(?:i\/api\/)?graphql\/[-_A-Za-z0-9]+\/[A-Za-z]+$/.test(url.pathname)&&operations.has(url.pathname.split('/').at(-1));
  const write=config.mutes===true&&url.origin==='https://x.com'&&['/i/api/1.1/mutes/users/create.json','/i/api/1.1/mutes/users/destroy.json'].includes(url.pathname)&&!url.search&&options.method==='POST'&&typeof options.body==='string'&&/^user_id=[0-9]{1,25}$/.test(options.body);
  if(!ORIGINS.has(url.origin)||url.username||url.password||url.hash||(!read&&!write)||options.redirect!=='error')throw Error('HTTP/2 request rejected.');
  if(options.signal?.aborted)throw Error('HTTP/2 request aborted.');
  return new Promise((resolve,reject)=>{
   let session,stream,settled=false,received,status=0,total=0;const chunks=[];
   const finish=(error,response)=>{if(settled)return;settled=true;clearTimeout(timer);options.signal?.removeEventListener('abort',abort);stream?.destroy();session?.destroy();if(error)reject(error);else resolve(response);};
   const abort=()=>finish(Error('HTTP/2 request aborted.')),timer=setTimeout(()=>finish(Error('HTTP/2 request timed out.')),15000);
   options.signal?.addEventListener('abort',abort,{once:true});
   try{
    session=connect(url.origin,{rejectUnauthorized:true,settings:{enablePush:false}});
    session.on('error',error=>finish(error));
    const headers={':method':options.method,':scheme':'https',':authority':url.host,':path':url.pathname+url.search,accept:'*/*','accept-language':'*','user-agent':'node','accept-encoding':'gzip, deflate, br','sec-fetch-mode':'cors'};
    for(const [name,value]of Object.entries(options.headers||{})){const key=name.toLowerCase();if(key.startsWith(':')||['host','connection','keep-alive','proxy-connection','transfer-encoding','upgrade'].includes(key))continue;headers[key]=value;}
    headers[http2.sensitiveHeaders]=['authorization','cookie','x-csrf-token'];
    stream=session.request(headers,{endStream:!write});stream.on('error',error=>finish(error));
    if(write)stream.end(options.body);
    stream.on('response',headers=>{received=headers;status=Number(headers[':status']);});
    stream.on('data',chunk=>{total+=chunk.length;if(total>maximum){finish(Error('response-too-large'));return;}chunks.push(chunk);});
    stream.on('end',()=>{
     if(settled)return;
     try{
      let body=Buffer.concat(chunks),encoding=String(received?.['content-encoding']||'identity').toLowerCase();
      if(encoding==='gzip')body=zlib.gunzipSync(body,{maxOutputLength:maximum});
      else if(encoding==='br')body=zlib.brotliDecompressSync(body,{maxOutputLength:maximum});
      else if(encoding==='deflate')body=zlib.inflateSync(body,{maxOutputLength:maximum});
      else if(encoding!=='identity')throw Error('Unsupported response encoding.');
      if(body.length>maximum)throw Error('response-too-large');
      const contentType=received?.['content-type'],responseHeaders=typeof contentType==='string'?{'content-type':contentType}:{};
      for(const name of ['x-rate-limit-limit','x-rate-limit-remaining','x-rate-limit-reset','x-app-limit-24hour-limit','x-app-limit-24hour-remaining','x-app-limit-24hour-reset','retry-after']){const value=received?.[name];if(typeof value==='string'&&value.length<=128&&!/[\r\n\x00-\x1f]/.test(value))responseHeaders[name]=value;}
      finish(null,new Response(body.length?body:null,{status,headers:responseHeaders}));
     }catch(error){finish(error?.code==='ERR_BUFFER_TOO_LARGE'?Error('response-too-large'):error);}
    });
    stream.on('close',()=>{if(!settled)finish(Error('HTTP/2 response closed before completion.'));});
   }catch(error){finish(error);}
  });
 };
}
module.exports={createHttp2Transport,http2Transport:createHttp2Transport()};
