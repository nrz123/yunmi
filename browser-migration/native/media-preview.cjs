const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const formats = new Map(Object.entries({
    jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',
    mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',ogv:'video/ogg',
    mp3:'audio/mpeg',m4a:'audio/mp4',ogg:'audio/ogg',wav:'audio/wav'
}))

// Accept a saved result cell only, never a filename supplied by the UI.
async function previewMedia(home, result, {row,field,expected}, {onProgress,signal}) {
    if (!Number.isSafeInteger(row) || !Number.isSafeInteger(field)) throw Error('INVALID_CELL')
    const cell = result.rows[row]?.[field]
    if (!cell?.asset || expected !== cell.value) throw Error('RESULT_CHANGED')
    const parts = /^Downloads\/Yunmi\/([a-f0-9-]+)\/([0-9a-f]{64})\.([a-z0-9]+)$/.exec(cell.value)
    if (!parts || parts[1] !== result.taskId || !formats.has(parts[3])) throw Error('此附件请在媒体文件夹查看')
    const file = path.join(home,cell.value)
    const base = await fs.realpath(path.join(home,'Downloads','Yunmi'))
    if (await fs.realpath(file) !== path.join(base,result.taskId,path.basename(file))) throw Error('INVALID_MEDIA_PATH')
    const handle = await fs.open(file,'r')
    try {
        const stat = await handle.stat()
        if (!stat.isFile() || stat.size > 100*1024*1024) throw Error('仅支持预览 100 MiB 以内的媒体')
        const bytes = await handle.readFile({signal})
        if (crypto.createHash('sha256').update(bytes).digest('hex') !== parts[2]) throw Error('媒体文件已更改')
        const chunk = 160*1024
        for (let offset=0; offset<bytes.length; offset+=chunk) {
            if (signal?.aborted) throw Error('TASK_CANCELLED')
            await onProgress({offset,chunk:bytes.subarray(offset,offset+chunk).toString('base64')})
        }
        return {bytes:bytes.length, mime:formats.get(parts[3])}
    } finally { await handle.close() }
}
module.exports = {previewMedia}
