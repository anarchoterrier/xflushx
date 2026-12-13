// SPDX-License-Identifier: GPL-3.0-only
// Explicit post-menu action; network work is delegated to the persistent worker.
globalThis.xflushxScanPostReplies=async function(post){
 if(!post?.postId){const article=post;let selected;for(const link of article?.querySelectorAll('a[href]')||[]){try{const u=new URL(link.href,location.href),m=u.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,25})\/?$/);if(u.origin!==location.origin||!m||link.closest('article')!==article)continue;const quote=link.closest('[data-testid="quoteTweet"],[data-testid="quotedTweet"],[role="link"]');if(quote&&quote!==article&&article.contains(quote))continue;selected={handle:m[1],postId:m[2]};break;}catch{}}post=selected;}
 if(!post)throw Error('Could not identify this post. Open its individual page and try again.');
 if(!chrome.runtime?.id)throw Error('Refresh this X tab after reloading the extension.');
 const result=await chrome.runtime.sendMessage({type:'scan-post-replies',postId:post.postId,handle:post.handle});if(!result||result.error)throw Error(result?.error||'No response from the extension.');return result;
};
