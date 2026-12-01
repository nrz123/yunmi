const {getDomain}=require('tldts')
// Request exact hosts only, stopping at the registrable domain (including
// private suffixes). Never request wildcards, a public suffix or sibling hosts.
function sessionOrigins(value){
 const u=new URL(value)
 if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('仅支持普通 HTTP(S) 网页')
 const host=u.hostname
 const domain=getDomain(host,{allowPrivateDomains:true})
 const hosts=[host]
 if(domain&&host!==domain&&host.endsWith('.'+domain)){
  let h=host
  while(h!==domain){h=h.slice(h.indexOf('.')+1);hosts.push(h)}
 }
 // Chromium may permission-check non-Secure cookies using an http URL
 // even on an https document. No network request is made to either scheme.
 const schemes=u.protocol==='https:'?['https:','http:']:['http:']
 return hosts.flatMap(h=>schemes.map(s=>s+'//'+h+'/*'))
}
module.exports={sessionOrigins}
