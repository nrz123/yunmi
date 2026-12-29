import nativeClient from '../extension/native-client.js'

export async function showMedia(id,row,field,expected) {
    const chunks = []
    let size = 0
    const result = await nativeClient.request({type:'previewMedia',id,row,field,expected},{
        onProgress({offset,chunk}) {
            if (size !== offset || typeof chunk !== 'string') throw Error('预览数据不完整')
            const part = Uint8Array.from(atob(chunk),c=>c.charCodeAt(0))
            size += part.length
            if (size > 100*1024*1024) throw Error('预览内容过大')
            chunks.push(part)
        }
    })
    const type = result.mime?.split('/')[0]
    if (size !== result.bytes || !['image','video','audio'].includes(type)) throw Error('无效的预览内容')
    const view = document.getElementById('mediaDialog')
    const element = document.createElement(type==='image'?'img':type)
    const url = URL.createObjectURL(new Blob(chunks,{type:result.mime}))
    if (type !== 'image') element.controls = true
    element.src = url
    const error = document.createElement('p')
    element.onerror=()=>{error.textContent='浏览器无法预览此格式，请在媒体文件夹查看。'}
    view.querySelector('section').replaceChildren(element,error)
    view.onclose=()=>{
        if (type !== 'image') element.pause()
        element.remove()
        URL.revokeObjectURL(url)
    }
    view.showModal()
}
