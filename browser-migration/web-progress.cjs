const {createHash}=require('node:crypto')

// A resume boundary must not depend on an earlier input, click, mutable
// cookie group, recursive queue, branch, or partly assembled record.
function simpleFields(steps) {
    if (!steps?.length) return false
    const keys=new Set()
    for (const step of steps) {
        if (step.nodeName!=='ExtractDataAction' || step.IsAppend || !step.List?.length) return false
        for (const field of step.List) {
            if (field.out || field.type==='VIDEO' || !field.key || keys.has(field.key)) return false
            keys.add(field.key)
        }
    }
    return true
}

function canResume(task) {
    return !!task.steps?.length && task.steps.every(nav=>{
        if (nav.nodeName!=='NavigateAction' || !nav.List?.length || nav.MaxRec>0) return false
        const children=nav.steps
        if (simpleFields(children)) return true
        return children?.length===1 && children[0].nodeName==='LoopAction' && simpleFields(children[0].steps)
    })
}

function changed() {
    throw Object.assign(Error('网页列表与断点不一致'),{code:'LIST_CHANGED'})
}

function webProgress(revision,snapshot) {
    const resume=snapshot?.webResume
    let position=resume||{source:0,base:0}
    let index=-1,chain='',reached=false,prior=0,rebuilding=false
    let expected=resume?.batch?resume:null
    function reset() { chain='';reached=false;prior=0 }
    return {
        revision,
        snapshot,
        get rebuilding(){return rebuilding},
        get cursor(){ return {...position,revision} },
        get replayThrough(){return index===resume?.source ? resume.batch||0:0},
        enter() {
            reset()
            return ++index>=position.source
        },
        // Bind the offset to the ordered content of every preceding window.
        // Do not store page text, navigation URLs or browser state here.
        batch(n,signature,length) {
            chain=createHash('sha256').update(chain+signature).digest('hex')
            if (expected && n<expected.batch) { prior+=length;return length }
            let offset=0
            if (expected && n===expected.batch) {
                if (chain!==expected.chain || length<expected.offset || prior!==expected.prior) changed()
                offset=expected.offset
                reached=true
            }
            position={source:index,base:position.base,batch:n,prior,offset,chain}
            prior+=length
            return offset
        },
        row(){position.offset++},
        finish(count) {
            // A missing page is not proof that the site deleted its old rows.
            if (expected && !reached) throw Error('未能回到原列表位置，已保留断点，请检查网页和翻页设置')
            if (rebuilding && !chain) throw Error('重采时原列表未加载，已保留断点')
            rebuilding=false
            expected=null
            position={source:index+1,base:count}
        },
        rebuild(rows) {
            rebuilding=true
            rows.length=position.base
            position={source:index,base:rows.length}
            expected=null
            reset()
        }
    }
}

module.exports={canResume,webProgress}
