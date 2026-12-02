const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('tests/test-extension.cjs','utf8').split('(async()=>{')[0],harness=new Function('require',source+';return harness;')(require);
(async()=>{
 const h=harness();await vm.runInContext('tail',h.context);h.context.chrome.runtime.getManifest=()=>({version:'parts-test'});h.context.chrome.runtime.getURL=p=>'chrome-extension://test/'+p;
 const row={userId:'42',handle:'example',label:'India',connectedVia:'India App Store'},parts=['baseline/part-001.json','baseline/part-002.json'];let calls=[];
 const documents={'shared-baseline.json':{schemaVersion:1,parts},[parts[0]]:{schemaVersion:1,accounts:[row]},[parts[1]]:{schemaVersion:1,accounts:[{...row,userId:'43',handle:'other'}]}};
 h.context.fetch=async url=>{assert.ok(url.startsWith('chrome-extension://test/'));const p=url.slice('chrome-extension://test/'.length);calls.push(p);return {ok:true,json:async()=>documents[p]};};
 await vm.runInContext('loadSharedBaseline()',h.context);assert.equal(calls.length,3);assert.equal(h.data.baselineBundledCount,2);assert.equal(h.data['accountId:42'].source,'bundled');assert.equal(h.data['accountId:43'].handle,'other');
 for(const invalid of ['https://example.com/data.json','../private.json','baseline/part-001.json?query']){delete h.data.baselineLoadedVersion;documents['shared-baseline.json']={schemaVersion:1,parts:[invalid]};await assert.rejects(vm.runInContext('loadSharedBaseline()',h.context),/Invalid baseline part path/);assert.equal(h.data.baselineLoadedVersion,undefined);}
 const manifest=JSON.parse(fs.readFileSync('extension/shared-baseline.json','utf8'));const rows=manifest.parts.flatMap(p=>JSON.parse(fs.readFileSync('extension/'+p,'utf8')).accounts);assert.ok(rows.length>0&&rows.length<=50000);assert.equal(new Set(rows.map(r=>r.userId)).size,rows.length);assert.equal(h.context.parseLocationBaseline({schemaVersion:1,accounts:rows}).length,rows.length);
 console.log('Packaged baseline parts load atomically, reject external paths, preserve all unique records and require only local fetches.');
})().catch(e=>{console.error(e);process.exitCode=1;});
