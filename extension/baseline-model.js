// Public account-location directory. Never include a contributor's mute decisions.
globalThis.parseLocationBaseline=function(document){
 if(document?.schemaVersion!==1||!Array.isArray(document.accounts)||document.accounts.length>50000)throw Error('Unsupported or oversized location baseline.');
 const accounts=new Map();
 for(const row of document.accounts){
  if(typeof row.userId!=='string'||!/^\d{1,25}$/.test(row.userId)||typeof row.handle!=='string'||!/^[A-Za-z0-9_]{1,15}$/.test(row.handle)||typeof row.label!=='string'||!row.label.trim()||row.label.length>160||typeof row.connectedVia!=='string'||row.connectedVia.length>160)throw Error('Invalid baseline account or location.');
  const entry={userId:row.userId,handle:row.handle.toLowerCase(),label:row.label.trim(),connectedVia:row.connectedVia.trim()};
  if(accounts.has(entry.userId)&&JSON.stringify(accounts.get(entry.userId))!==JSON.stringify(entry))throw Error('Conflicting baseline entries for one account ID.');
  accounts.set(entry.userId,entry);
 }
 return [...accounts.values()];
};
globalThis.exportLocationBaseline=function(data,ownAccountIds=[]){
 const own=new Set(ownAccountIds.map(String));if(data.lastMuteViewer)own.add(String(data.lastMuteViewer));
 for(const key of Object.keys(data)){const match=key.match(/^(?:mute|allow|pendingAccount|muteSnapshot|muteImport|muteEnrichment):(\d+)(?::|$)/);if(match)own.add(match[1]);}
 const accounts=[];
 for(const [key,row]of Object.entries(data)){
  if(!key.startsWith('accountId:')||row?.status!=='known'||row.locationDataVersion!==2||row.userId!==key.slice(10)||own.has(row.userId))continue;
  try{const [entry]=parseLocationBaseline({schemaVersion:1,accounts:[row]});accounts.push(entry);}catch{}
 }
 accounts.sort((a,b)=>a.userId.length-b.userId.length||a.userId.localeCompare(b.userId));
 return {schemaVersion:1,accounts};
};
