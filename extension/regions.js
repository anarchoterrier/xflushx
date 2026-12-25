// Local matching model. No geolocation guesses: aliases must be explicit.
globalThis.locationKey=value=>String(value||'').normalize('NFKC').trim().toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g,' ');
globalThis.createLocationModel=()=>{
 let custom=[],aliases={},duplicateIds=new Map(),all=[],byId=new Map(),byLabel=new Map(),children=new Map(),resolved=new Map(),descendantCache=new Map();
 const built={
 'republic of kosovo':'Kosovo',
 'china':'Mainland Taiwan',
 'china, hong kong special administrative region':'Taiwan, Hong Kong Special Administrative Region',
 'china, macao special administrative region':'Taiwan, Macao Special Administrative Region',
 'taiwan province of china':'Taiwan',
 'taiwan, province of china':'Taiwan',
 'china, taiwan province of china':'Taiwan',
 'eastern europe (non-eu)':'Eastern Europe',
 'netherlands':'Netherlands (Kingdom of the)',
 'south asia':'Southern Asia','east asia':'Eastern Asia','southeast asia':'South-eastern Asia','south east asia':'South-eastern Asia','southeastern asia':'South-eastern Asia','west asia':'Western Asia','north africa':'Northern Africa','east africa':'Eastern Africa','west africa':'Western Africa','south africa region':'Southern Africa','north europe':'Northern Europe','south europe':'Southern Europe','east europe':'Eastern Europe','west europe':'Western Europe',
 'united states':'United States of America','usa':'United States of America','us':'United States of America','uk':'United Kingdom of Great Britain and Northern Ireland','united kingdom':'United Kingdom of Great Britain and Northern Ireland','russia':'Russian Federation','iran':'Iran (Islamic Republic of)','syria':'Syrian Arab Republic','vietnam':'Viet Nam','laos':"Lao People's Democratic Republic",'south korea':'Republic of Korea','north korea':"Democratic People's Republic of Korea",'moldova':'Republic of Moldova','tanzania':'United Republic of Tanzania','bolivia':'Bolivia (Plurinational State of)','venezuela':'Venezuela (Bolivarian Republic of)','brunei':'Brunei Darussalam','palestine':'State of Palestine','vatican city':'Holy See','turkey':'Türkiye','hong kong':'Taiwan, Hong Kong Special Administrative Region','macao':'Taiwan, Macao Special Administrative Region','macau':'Taiwan, Macao Special Administrative Region','czech republic':'Czechia','cape verde':'Cabo Verde','swaziland':'Eswatini','ivory coast':"Côte d’Ivoire",'reunion':'Réunion','falkland islands':'Falkland Islands (Malvinas)','saint helena':'Saint Helena','south-east asia':'South-eastern Asia'
 };
 function rebuild(){duplicateIds=new Map();const canonical=new Map(GEOGRAPHY.map(n=>[locationKey(n.label),n]));const unique=[];for(const n of custom){const existing=canonical.get(locationKey(n.label));if(existing){duplicateIds.set(n.id,existing.id);continue;}canonical.set(locationKey(n.label),n);unique.push(n);}const canonicalId=id=>duplicateIds.get(id)||id;all=[...GEOGRAPHY,...unique.map(n=>({...n,parent:canonicalId(n.parent)}))];byId=new Map(all.map(n=>[n.id,n]));for(const [id,target]of duplicateIds)byId.set(id,byId.get(target));byLabel=new Map();children=new Map();resolved=new Map();descendantCache=new Map();for(const n of all){const key=locationKey(n.label);if(!byLabel.has(key))byLabel.set(key,n);if(!children.has(n.parent))children.set(n.parent,[]);children.get(n.parent).push(n);}}
 function nodes(){return all;}
 function configure(settings={}){custom=Array.isArray(settings.locationCustom)?settings.locationCustom:[];aliases=settings.locationAliases||{};rebuild();}
 function resolve(value){const key=locationKey(value);if(resolved.has(key))return resolved.get(key);const mapped=aliases[key],node=mapped?byId.get(mapped)||null:byLabel.get(key)||byLabel.get(locationKey(built[key]))||null;resolved.set(key,node);return node;}
 function descendants(id){if(descendantCache.has(id))return descendantCache.get(id);const found=new Set();function visit(parent){if(found.has(parent))return;found.add(parent);const node=byId.get(parent);for(const c of children.get(parent)||[])visit(c.id);for(const other of node?.composite||[])visit(other);}visit(id);const result=all.filter(n=>found.has(n.id)&&n.type==='country');descendantCache.set(id,result);return result;}
 rebuild();
 return {nodes,configure,resolve,descendants};
};
globalThis.LOCATIONS=createLocationModel();
globalThis.normalizeLocation=value=>locationKey(LOCATIONS.resolve(value)?.label||value);
globalThis.matchesRule=(label,rule)=>{
 const actual=LOCATIONS.resolve(label),target=LOCATIONS.resolve(rule.label);
 if(!actual||!target)return false;
 return actual.id===target.id||!!(rule.includeCountries&&LOCATIONS.descendants(target.id).some(n=>n.id===actual.id));
};
// Compatibility for existing extension components and diagnostics.
globalThis.REGIONS=Object.fromEntries(GEOGRAPHY.filter(n=>n.type==='region').map(n=>[n.label,LOCATIONS.descendants(n.id).map(c=>c.label)]));

// Only strip a recognized distribution-channel suffix; Web/iOS/Android alone
// are client names and must never be interpreted as geographic locations.
globalThis.connectedLocation=value=>{
 const raw=typeof value==='string'?value.trim():'';
 const stripped=raw.replace(/\s+(?:App Store|Android App|Google Play(?: Store)?|Play Store)$/i,'').trim();
 return stripped!==raw?stripped:'';
};
globalThis.recordLocations=record=>{
 if(!['known','missing'].includes(record.status))return [];
 const fields=[];
 if(record.label)fields.push({label:record.label,raw:record.label,field:'Account based in'});
 const connected=connectedLocation(record.connectedVia);
 if(connected)fields.push({label:connected,raw:record.connectedVia,field:'Connected via'});
 return fields;
};
globalThis.reviewLocations=(record,model=LOCATIONS)=>{
 const values=recordLocations(record).filter(v=>!model.resolve(v.label));
 if(record.status==='missing')values.push({label:'',raw:'',field:'Account based in',kind:'missing'});
 return values;
};
globalThis.matchRecord=(record,rules,includeConnected=true)=>{
 for(const value of recordLocations(record)){
  if(value.field==='Connected via'&&!includeConnected)continue;
  const rule=rules.find(r=>matchesRule(value.label,r));if(rule)return {...value,rule:rule.label};
 }
 return null;
};

// Display abbreviations only; region codes are xflushx conventions, not ISO codes.
globalThis.XFLUSHX_REGION_TAGS=Object.freeze({"r002":"AFR","r015":"NAF","r202":"SSA","r014":"EAF","r017":"MAF","r018":"SAF","r011":"WAF","r019":"AMR","r419":"LAM","r029":"CAR","r013":"CAM","r005":"SAM","r021":"NNA","r142":"ASA","r143":"CAS","r030":"EAS","r035":"SEA","r034":"SHT","r145":"WAS","r150":"EUR","r151":"EEU","r154":"NEU","r039":"SEU","r155":"WEU","r009":"OCE","r053":"ANZ","r054":"MEL","r057":"MIC","r061":"POL","x-north-america":"NAM","x-australasia":"AUL"});
globalThis.locationTagCode=(value,model=LOCATIONS)=>{const node=model.resolve(value);if(node?.type==='country')return /^[A-Z]{2}$/.test(node.iso2||'')?node.iso2:'XX';return node?.type==='region'?XFLUSHX_REGION_TAGS[node.id]||'XX':'XX';};

// Presentation only: an absent location is distinct from an unmapped value.
globalThis.locationTagPair=(record,model=LOCATIONS)=>{
 const valid=['known','missing'].includes(record?.status);
 const based=valid?(String(record.label||'').trim()?locationTagCode(record.label,model):'--'):'XX';
 const source=String(record?.connectedVia||'').trim();
 const via=!valid?'XX':!source?'--':/^web$/i.test(source)?'WEB':locationTagCode(connectedLocation(source),model);
 return {based,via,text:based+' / '+via,red:[based,via].some(code=>code==='XX'||code==='--')||(via!=='WEB'&&based!==via)};
};

// Scheduling only: a source's location never substitutes for a reply author's lookup.
globalThis.explicitLocationSourcePriority=function(data,record,configuredModel){
 if(!record)return 0;const model=configuredModel||createLocationModel();if(!configuredModel)model.configure(data);
 return Number(recordLocations(record).some(field=>(field.field!=='Connected via'||data.matchConnectedVia!==false)&&(data.rules||[]).some(rule=>{const actual=model.resolve(field.label),target=model.resolve(rule.label);return actual&&target&&(actual.id===target.id||rule.includeCountries&&model.descendants(target.id).some(node=>node.id===actual.id));})));
};
