// Sanitize a reviewed location export before packaging it in a release.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
if(process.argv.length!==3){console.error('Usage: node tools/bundle-baseline.cjs PATH_TO_EXPORTED_JSON');process.exit(1);}
const root=path.resolve(__dirname,'..'),context=vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(root,'extension/baseline-model.js'),'utf8'),context);
const input=fs.readFileSync(process.argv[2],'utf8');if(Buffer.byteLength(input)>25*1024*1024)throw Error('Export exceeds 25 MB.');
const accounts=context.parseLocationBaseline(JSON.parse(input));
const directory=path.join(root,'extension/baseline');fs.mkdirSync(directory,{recursive:true});const parts=[];
for(let start=0;start<accounts.length;start+=500){const part='baseline/part-'+String(parts.length+1).padStart(3,'0')+'.json';parts.push(part);fs.writeFileSync(path.join(root,'extension',part),JSON.stringify({schemaVersion:1,accounts:accounts.slice(start,start+500)},null,2)+'\n');}
fs.writeFileSync(path.join(root,'extension/shared-baseline.json'),JSON.stringify({schemaVersion:1,parts},null,2)+'\n');
console.log(accounts.length+' sanitized location records bundled. Bump the extension version before publishing.');
