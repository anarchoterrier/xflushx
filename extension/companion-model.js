// Explicit projection. Never transmit raw Chrome storage, IDs or session details.
globalThis.companionOrigin=function(value){
 const url=new URL(value.trim());if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Use a server origin with no path or credentials.');
 const p=url.hostname.split('.').map(Number);
 if(p.length!==4||!p.every(n=>Number.isInteger(n)&&n>=0&&n<=255)||!(p[0]===10||p[0]===127||p[0]===192&&p[1]===168||p[0]===172&&p[1]>=16&&p[1]<=31))throw Error('Only private IPv4 server addresses are supported in this preview.');
 return url.origin;
};
globalThis.companionViewers=function(data){
 const set=new Set();for(const key of Object.keys(data)){const m=key.match(/^(?:muteSnapshot|muteImport|mute|pendingAccount|encounter|allow):(\d+)(?::|$)/);if(m)set.add(m[1]);}if(/^\d+$/.test(data.lastMuteViewer||''))set.add(data.lastMuteViewer);return [...set];
};
globalThis.companionSnapshot=function(data,viewer,version,now=Date.now()){
 if(!companionViewers(data).includes(viewer))throw Error('Select an existing X account.');
 const m=dashboardMetrics(data,viewer,now),s=activityShareMetrics(data,viewer,now);
 const rows=a=>a.slice(0,500).map(r=>({label:String(r.label).slice(0,200),count:r.count}));
 const i=s.investigated;
 return {schema:1,version,capturedAt:now,dashboard:{total:m.total,verified:m.origins.verified,cacheTotal:m.cacheTotal,pending:m.pending,exceptions:m.exceptions,countries:rows(m.countries),regions:rows(m.regions)},
 rules:{enabled:data.enabled===true,matchConnectedVia:data.matchConnectedVia!==false,missingLocationAction:data.missingLocationAction==='mute'?'mute':'allow',labels:(data.rules||[]).slice(0,500).map(r=>String(r.label||'Unknown').slice(0,160)+(r.includeCountries?' (include countries)':''))},
 share:{total:s.total,allTimeTotal:s.allTimeTotal,locations:rows(s.locations),allTimeLocations:rows(s.allTimeLocations),investigated:{total:i.total,muted:i.muted,notMuted:i.notMuted,pending:i.pending,failed:i.failed,resolved:i.resolved}}};
};

// Only a single explicit private IPv4 permission in a locally configured build can enable sync.
globalThis.companionConfiguredEndpoint=function(manifest){
 const hosts=manifest.optional_host_permissions||[];
 if(hosts.length!==1)return null;
 const match=hosts[0].match(/^http:\/\/(\d{1,3}(?:\.\d{1,3}){3})\/\*$/);
 if(!match)return null;
 try{
  const origin=companionOrigin('http://'+match[1]+':8765');
  if(new URL(origin).hostname!==match[1]||match[1].startsWith('127.'))return null;
  return {origin,permission:hosts[0]};
 }catch{return null;}
};
