// SPDX-License-Identifier: GPL-3.0-only
// Compact quote cards may expose an author as plain text, not a profile link.
// This header shape also appears in third-level quotes without a link/card role.
globalThis.xflushxPlainQuoteHeaders=()=>{const found=[];for(const handleSpan of document.querySelectorAll('article span[dir="ltr"]')){
 const match=handleSpan.textContent?.trim().match(/^@([A-Za-z0-9_]{1,15})$/);if(!match||!handleSpan.closest?.('article')||handleSpan.closest?.('[data-testid="tweetText"], [contenteditable="true"]'))continue;
 const handleGroup=handleSpan.parentElement,header=handleGroup?.parentElement;if(!header?.classList?.contains('flex')||!header.classList.contains('items-center')||header.children?.length!==2||header.children[1]!==handleGroup)continue;
 const name=header.children[0].querySelector?.('[dir="auto"]');if(!name?.textContent?.trim()||name.contains?.(handleSpan)||header.querySelectorAll('span[dir="ltr"]').length!==1)continue;
 found.push({node:header,name,handle:match[1].toLowerCase(),handleNode:handleSpan});
 }return found;};
globalThis.xflushxQuoteAuthors=()=>{
 const found=xflushxPlainQuoteHeaders();
 for(const node of document.querySelectorAll('[data-testid="quoteTweet"],[data-testid="quotedTweet"],article [role="link"]')){
  if(!node.querySelector('img[src*="/profile_images/"],img[src*="/default_profile_images/"]'))continue;
  // Require a dedicated @handle span in the avatar/header area. Never derive
  // account identity from a display name, body mention, or quoted status ID.
  const spans=[...node.querySelectorAll('span')];
  const handleSpan=spans.find(span=>/^@[A-Za-z0-9_]{1,15}$/.test(span.textContent.trim())&&span.closest('[data-testid="tweetText"]')===null);
  if(!handleSpan)continue;
  const handle=handleSpan.textContent.trim().slice(1).toLowerCase();
  const before=spans.slice(0,spans.indexOf(handleSpan));
  const name=before.find(span=>span.textContent.trim()&&!span.hasAttribute('data-xflushx-location')&&!span.closest('[data-testid="tweetText"]')&&!span.contains?.(handleSpan)&&!span.textContent.includes(handleSpan.textContent.trim()));
  if(!found.some(row=>row.name===name))found.push({node,handle,name});
 }
 return found;
};
