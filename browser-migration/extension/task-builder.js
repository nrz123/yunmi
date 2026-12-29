/* Shared selection-to-task conversion, used by extension and native host. */
(function(root){
function makeTask(url,selection,name='网页采集'){
    const parsed=new URL(url)
    if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)throw new Error('仅支持普通 HTTP(S) 网页')
    if(!selection||typeof selection!=='object')throw new Error('请选择元素')
    const paths=(values,relative=false)=>{
        if(!Array.isArray(values)||values.length>64||values.some(v=>typeof v!=='string'||v.length>4096||(!relative&&!v)|| (relative&&v!==''&&(!v.startsWith('/')||v.includes('//')))))throw new Error('无效或不支持的 XPath')
        return [...new Set(values)]
    }
    const abs=paths(selection.absXPaths||[])
    const rel=paths(selection.relXPaths||[],true)
    const fieldPaths=selection.useLoop?rel:abs
    if(!fieldPaths.length)throw new Error('请选择至少一个字段')
    if(selection.useLoop&&abs.length)throw new Error('暂不支持混合循环字段和全局字段')
    const extract={key:'extract',nodeName:'ExtractDataAction',List:fieldPaths.map((XPath,i)=>({key:'field'+(i+1),name:'字段'+(i+1),type:'Text',XPath,...(selection.useLoop&&selection.fieldHints?.[i]?{hint:selection.fieldHints[i]}:{})}))}
    const steps=selection.useLoop?[{key:'loop',nodeName:'LoopAction',List:[{value:paths([selection.loopXPath])[0]}],steps:[extract]}]:[extract]
    return {name:String(name||'网页采集').slice(0,100),step:{steps:[{key:'navigate',nodeName:'NavigateAction',List:[{value:parsed.href}],steps}]}}
}
const api={makeTask}
if(typeof module!=='undefined'&&module.exports)module.exports=api
else root.YunmiTasks=Object.freeze(api)
})(globalThis)
