// Select only records used by the active view. Never retain discovery responses or credentials in settings views.
globalThis.readSettingsViewState=async function(view){
 const store=chrome.storage.local;if(typeof store.getKeys!=='function')return store.get(null);
 const groups={dashboard:['accountId','accountAvailability','mute','muteSnapshot','muteImport','pendingAccount','allow','encounter'],share:['accountId','accountAvailability','mute','muteSnapshot','pendingAccount','allow','encounter','ruleEvaluation'],muted:['accountId','mute','muteSnapshot','muteImport','muteEnrichment','allow','profileStats','pendingFollower','followerFailure']};
 const prefixes=new Set(view==='companion'?[...groups.dashboard,...groups.share]:groups[view]||[]),settings=new Set(['enabled','pauseReason','rateLimitUntil','lastMuteViewer','rules','locationAliases','locationCustom','matchConnectedVia','missingLocationAction','muteLocationWarning']);
 const keys=await store.getKeys(),selected=keys.filter(key=>settings.has(key)||prefixes.has(key.split(':',1)[0]));return store.get(selected);
};
