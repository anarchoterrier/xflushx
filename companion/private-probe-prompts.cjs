'use strict';
const {Writable}=require('node:stream');
async function readBrowserInputs({input=process.stdin,output=process.stdout,createInterface=require('node:readline/promises').createInterface}={}){
 if(!input.isTTY||!output.isTTY)throw Error('Interactive mode requires a local terminal.');
 let muted=false;
 const sink=new Writable({write(chunk,encoding,done){if(!muted)output.write(chunk);done();}});sink.isTTY=true;sink.columns=output.columns||80;
 const rl=createInterface({input,output:sink,terminal:true,historySize:0}),cancel=new AbortController();
 rl.on('SIGINT',()=>cancel.abort());rl.on('close',()=>cancel.abort());
 async function ask(prompt,secret=false){output.write(prompt);muted=secret;try{return await rl.question('',{signal:cancel.signal});}finally{muted=false;if(secret)output.write('\n');}}
 try{const handle=await ask('Target username (without @): ');if(!/^[A-Za-z0-9_]{1,15}$/.test(handle))throw Error('Invalid target.');const id=await ask('Target numeric account ID: ');if(!/^\d{1,25}$/.test(id))throw Error('Invalid target.');return [handle,id,await ask('Successful request Authorization value: ',true),await ask('Successful request Cookie value: ',true),await ask('Successful request x-csrf-token value: ',true)];}
 finally{muted=false;rl.close();input.pause?.();input.unref?.();sink.end();}
}
module.exports={readBrowserInputs};
