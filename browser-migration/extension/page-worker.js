// Keep user regexes off the UI thread. The owner terminates the worker
// on timeout. Bound intermediate strings as well as the whole batch.
self.onmessage = ({data:{rows,rules}})=>{
    try {
        const compiled=rules.map(group=>group.map(({source,target})=>[new RegExp(source,'img'),target]))
        let length=0
        for (const row of rows) {
            row.values=row.values.map((input,i)=>{
                let value=input
                for (const [regex,target] of compiled[i]) {
                    if (value.length>16384) throw Error('正则输入超过 16384 个字符')
                    value=value.replace(regex,target)
                    if (value.length>16384) throw Error('正则替换结果过长')
                }
                length+=value.length
                if (length>6000000) throw Error('替换结果过大，请缩小范围')
                return value
            })
        }
        self.postMessage({rows})
    } catch (error) {
        self.postMessage({error:'正则处理失败，'+error.message})
    }
}
