const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const {readCredentialFile}=require('../companion/worker-location-probe.cjs');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xflushx-fixture-')),file=path.join(dir,'synthetic.json');
const data={handle:'fixture_user',id:'200',authorization:'Bearer synthetic_application_token',cookie:'auth_token=synthetic_auth; ct0=synthetic_csrf',csrf:'synthetic_csrf'};
function run(args){return spawnSync(process.execPath,['companion/worker-location-probe.cjs',...args],{encoding:'utf8'});}
function privateOutput(result){for(const key of ['authorization','cookie','csrf'])assert.ok(!(result.stdout+result.stderr).includes(data[key]));assert.ok(!(result.stdout+result.stderr).includes(file));}
try{
 fs.writeFileSync(file,'\uFEFF'+JSON.stringify(data));assert.deepEqual(readCredentialFile(file),Object.values(data));
 let result=run(['--check-credentials-file','--credentials-file',file]);assert.equal(result.status,0);assert.equal(JSON.parse(result.stdout).requestCount,0);privateOutput(result);
 fs.writeFileSync(file,JSON.stringify({...data,csrf:'wrong_csrf'}));result=run(['--live','--credentials-file',file]);assert.equal(result.status,1);assert.equal(JSON.parse(result.stdout).requestCount,0);privateOutput(result);
 fs.writeFileSync(file,JSON.stringify({...data,id:'not_numeric'}));assert.throws(()=>readCredentialFile(file));
 fs.writeFileSync(file,JSON.stringify({...data,extra:'unknown'}));assert.throws(()=>readCredentialFile(file));
 fs.writeFileSync(file,'{"authorization":"'+data.authorization+'", BROKEN');result=run(['--check-credentials-file','--credentials-file',file]);assert.equal(result.status,1);assert.equal(JSON.parse(result.stdout).requestCount,0);privateOutput(result);
 fs.writeFileSync(file,' '.repeat(32769));assert.throws(()=>readCredentialFile(file));
 result=run(['--self-test','--credentials-file',file]);assert.equal(result.status,1);assert.equal(JSON.parse(result.stdout).requestCount,0);privateOutput(result);
 console.log('Local UTF-8/BOM credential files validate offline; malformed JSON, mismatched CSRF, invalid targets, unknown fields and oversized inputs fail without requests or secret/path output. Synthetic fixtures only.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
