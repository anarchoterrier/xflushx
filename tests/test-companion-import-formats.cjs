const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('companion/app.js','utf8'),context=vm.createContext({});vm.runInContext(source.slice(source.indexOf('globalThis.validateCompanionImport='),source.indexOf('const savedLoginKey=')),context);
const examples={snapshot:{schema:1,dashboard:{},share:{},rules:{}},processing:{schema:1,kind:'xflushx-pi-processing'},locations:{schema:1,kind:'xflushx-location-work'}};
for(const [expected,value]of Object.entries(examples)){assert.equal(context.validateCompanionImport(value,expected),value);for(const actual of Object.keys(examples).filter(type=>type!==expected))assert.throws(()=>context.validateCompanionImport(examples[actual],expected),/This is a .*file.*This form needs/);}
assert.throws(()=>context.validateCompanionImport({kind:'xflushx-location-results'},'snapshot'),/Import it back into Chrome/);
assert.throws(()=>context.validateCompanionImport({},'processing'),/Export Pi processing setup/);
console.log('All three import forms recognize file contents, reject mismatched exports before submitting, and explain the correct destination and matching Chrome export button.');
