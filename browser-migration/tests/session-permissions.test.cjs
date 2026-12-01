const test=require('node:test'),assert=require('node:assert/strict')
const {sessionOrigins}=require('../editor/session-permissions.cjs')
test('session permissions cover exact cookie domain hosts and applicable schemes',()=>{
 assert.deepEqual(sessionOrigins('https://www.example.com/video/1'),[
  'https://www.example.com/*','http://www.example.com/*','https://example.com/*','http://example.com/*'
 ])
 assert.deepEqual(sessionOrigins('https://a.b.example.co.uk/'),[
  'https://a.b.example.co.uk/*','http://a.b.example.co.uk/*','https://b.example.co.uk/*','http://b.example.co.uk/*','https://example.co.uk/*','http://example.co.uk/*'
 ])
 assert.deepEqual(sessionOrigins('https://app.user.github.io/'),[
  'https://app.user.github.io/*','http://app.user.github.io/*','https://user.github.io/*','http://user.github.io/*'
 ])
 assert.deepEqual(sessionOrigins('http://127.0.0.1:8080/'),['http://127.0.0.1/*'])
 assert.throws(()=>sessionOrigins('file:///tmp/test'))
})
