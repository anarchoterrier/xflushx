// Select the runtime once per document. Refresh X after switching modes.
chrome.runtime.sendMessage({type:'execution-bootstrap'}).catch(()=>{});
