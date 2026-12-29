const {mediaFormat}=require('../media-file.cjs')
const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const maxBytes = 100 * 1024 * 1024
const extensions = new Set(['.mp4','.webm','.mov','.ogv','.mkv','.avi','.jpg','.jpeg','.png','.webp','.gif','.ogg','.mp3','.m4a','.wav','.pdf','.txt'])
function failure(mediaError) { return {status:'media_error',mediaError} }

async function saveFile(session, file, name, {downloadDir,assetPrefix,signal}, kind) {
    if (file.size > maxBytes || file.expected_size > maxBytes) return failure('附件超过 100 MiB')
    if (!file.local?.is_downloading_completed && !file.local?.can_be_downloaded) return failure('此附件不可下载')
    try {
        const result = file.local?.is_downloading_completed ? file : await session.invoke({
            _:'downloadFile', file_id:file.id, priority:1, offset:0, limit:maxBytes+1, synchronous:true
        })
        if (signal?.aborted) throw Error('TASK_CANCELLED')
        if (!result.local?.is_downloading_completed || result.id !== file.id) return failure('附件未完整下载')
        const base = await fs.realpath(session.files)
        const source = await fs.realpath(result.local.path)
        if (!source.startsWith(base+path.sep)) return failure('附件不在本地 Telegram 缓存内')
        const info = await fs.stat(source)
        const expected=result.size||file.size
        if (!info.isFile() || info.size > maxBytes || (expected && info.size !== expected)) return failure('附件大小异常')
        let ext = path.extname(name || '').toLowerCase()
        const data = await fs.readFile(source,{signal})
        if (data.length!==info.size) return failure('附件下载期间大小发生变化')
        if (kind==='video'||kind==='videoNote') {
            try { ext='.'+mediaFormat(data)[1] }
            catch { return failure('视频文件为空、格式不支持或缓存不完整') }
        }
        const hash = crypto.createHash('sha256').update(data).digest('hex')
        const filename = hash + (extensions.has(ext) ? ext : '.bin')
        await fs.mkdir(downloadDir,{recursive:true,mode:0o700})
        const target=path.join(downloadDir,filename)
        const temp=target+'.'+crypto.randomUUID()+'.tmp'
        try {
            await fs.writeFile(temp,data,{flag:'wx',mode:0o600,signal})
            await fs.rename(temp,target)
        } finally { await fs.rm(temp,{force:true}) }
        return {asset:true,mediaMethod:'telegram',mediaBytes:data.length,value:assetPrefix+'/'+filename}
    } catch (e) {
        if (signal?.aborted) throw Error('TASK_CANCELLED')
        if ([401,429].includes(e.code)) throw e
        return failure('附件保存失败，请检查网络、权限和磁盘空间')
    }
}
module.exports = {saveFile}
