// Local development builds only. Do not commit the generated manifest.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
function privateAddress(ip){
 if(typeof ip!=='string'||!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip))return false;
 const a=ip.split('.').map(Number);
 return a.every(n=>n>=0&&n<=255)&&a.join('.')===ip&&
  (a[0]===10||a[0]===172&&a[1]>=16&&a[1]<=31||a[0]===192&&a[1]===168);
}
function configure(manifest,ip){
 if(!privateAddress(ip))throw Error('Use the exact reserved private IPv4 address (no wildcard, hostname, port or path).');
 const pattern='http://'+ip+'/*';
 const existing=manifest.optional_host_permissions||[];
 if(existing.length&&!(existing.length===1&&existing[0]===pattern))throw Error('Existing optional host permissions differ. Restore the original tracked manifest and rerun.');
 return {...manifest,optional_host_permissions:[pattern]};
}
if(require.main===module){
 try{
  if(process.argv.length!==3)throw Error('Usage: node companion/configure-local-sync.cjs PRIVATE_IPV4');
  const file=path.join(__dirname,'..','extension','manifest.json');
  const original=JSON.parse(fs.readFileSync(file,'utf8'));
  const manifest=configure(original,process.argv[2]);
  fs.writeFileSync(file,JSON.stringify(manifest,null,2)+'\n');
  console.log('Prepared local build. Reload the existing unpacked extension, then grant access in companion setup.');
  console.log('Local-only manifest edit; do not commit it. The original source has no companion host permission.');
 }catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={configure,privateAddress};
