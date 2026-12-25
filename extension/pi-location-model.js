// SPDX-License-Identifier: GPL-3.0-only
// Shared bounded file formats. No credentials, encounter writes or mute actions.
(function(root){
 'use strict';
 const id=value=>typeof value==='string'&&/^\d{1,25}$/.test(value),handle=value=>typeof value==='string'&&/^[A-Za-z0-9_]{1,15}$/.test(value),time=value=>Number.isSafeInteger(value)&&value>=0;
 function batch(value){
  if(value?.schema!==1||value.kind!=='xflushx-location-work'||typeof value.batchId!=='string'||!/^[-a-zA-Z0-9]{16,80}$/.test(value.batchId)||!id(value.viewer)||!time(value.createdAt)||!time(value.notBefore)||!Number.isSafeInteger(value.intervalMs)||value.intervalMs<5000||value.intervalMs>3600000||!Array.isArray(value.jobs)||!value.jobs.length||value.jobs.length>100000)throw Error('Invalid location work file.');
  const seen=new Set(),jobs=value.jobs.map(job=>{if(!id(job?.userId)||job.userId===value.viewer||!handle(job.handle)||seen.has(job.userId)||!time(job.enqueuedAt))throw Error('Invalid or duplicate location job.');seen.add(job.userId);return {userId:job.userId,handle:job.handle.toLowerCase(),enqueuedAt:job.enqueuedAt};});
  return {schema:1,kind:value.kind,batchId:value.batchId,viewer:value.viewer,createdAt:value.createdAt,notBefore:value.notBefore,intervalMs:value.intervalMs,jobs};
 }
 function record(value,job,now=Date.now()){
  if(!value||value.userId!==job.userId||value.handle?.toLowerCase()!==job.handle.toLowerCase()||!['known','missing'].includes(value.status)||typeof value.label!=='string'||value.label.length>200||typeof value.connectedVia!=='string'||value.connectedVia.length>300||/[\x00-\x1f\x7f]/.test(value.label+value.connectedVia)||value.locationDataVersion!==2||!time(value.checkedAt)||value.checkedAt>now+300000||value.checkedAt===0||value.status==='known'&&!value.label.trim()||value.status==='missing'&&value.label.trim()||value.locationAccurate!==undefined&&typeof value.locationAccurate!=='boolean')throw Error('Invalid verified location record.');
  return {userId:job.userId,handle:job.handle.toLowerCase(),status:value.status,label:value.label,connectedVia:value.connectedVia,locationDataVersion:2,checkedAt:value.checkedAt,error:'',...(typeof value.locationAccurate==='boolean'?{locationAccurate:value.locationAccurate}:{})};
 }
 function results(value,work,now=Date.now()){
  work=batch(work);if(value?.schema!==1||value.kind!=='xflushx-location-results'||value.batchId!==work.batchId||value.viewer!==work.viewer||!Array.isArray(value.records)||!Array.isArray(value.reviews)||value.records.length+value.reviews.length>work.jobs.length||!time(value.completedAt))throw Error('Result file does not match the saved handoff.');
  const jobs=new Map(work.jobs.map(job=>[job.userId,job])),seen=new Set();
  const records=value.records.map(item=>{const job=jobs.get(item?.userId);if(!job||seen.has(job.userId))throw Error('Unknown or duplicate result.');seen.add(job.userId);return record(item,job,now);});
  const reviews=value.reviews.map(item=>{if(!jobs.has(item?.userId)||seen.has(item.userId)||!['identity-rejected','interrupted-request'].includes(item.reason))throw Error('Invalid review record.');seen.add(item.userId);return {userId:item.userId,reason:item.reason};});
  if(value.completedAt&&seen.size!==work.jobs.length)throw Error('Incomplete file marked complete.');
  return {records,reviews,complete:!!value.completedAt};
 }
 const api={batch,record,results};root.PiLocationModel=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
