const test=require('node:test'),assert=require('node:assert/strict')
const {diagnoseEmptySession}=require('../editor/session-diagnostics.cjs')
test('empty-session diagnostic exposes only counts from the bound document and its partition',async()=>{
 const partitionKey={topLevelSite:'https://example.com',hasCrossSiteAncestor:false}
 const api={scripting:{executeScript:async args=>{assert.deepEqual(args.target,{tabId:8,frameIds:[0]});return [{result:2}]}},cookies:{
  getPartitionKey:async args=>{assert.deepEqual(args,{tabId:8,frameId:0});return {partitionKey}},
  getAll:async args=>{assert.deepEqual(args,{url:'https://www.example.com/video?private=x',storeId:'0',partitionKey});return [{name:'private-name',value:'private-value',partitionKey}]}
 }}
 const d=await diagnoseEmptySession(api,{tabId:8,url:'https://www.example.com/video?private=x',storeId:'0',permissions:[],build:'test',manifest:'test'})
 assert.equal(d.partitionedCount,1);assert.equal(d.documentVisibleCount,2)
 assert.equal(d.host,'www.example.com')
 assert.ok(!JSON.stringify(d).includes('private'))
})
test('unavailable diagnostic APIs stay unknown rather than reporting zero',async()=>{
 const d=await diagnoseEmptySession({scripting:{executeScript:async()=>{throw Error('denied')}},cookies:{}},{tabId:8,url:'https://example.com',storeId:'0',permissions:[]})
 assert.equal(d.documentVisibleCount,null);assert.equal(d.partitionedCount,null)
})
