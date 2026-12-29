const {retryRead,retryAfter}=require('./recovery.cjs')
const maxBytes=100*1024*1024

// A successful HTTP response and a video MIME type can still be a login
// document. Match the actual container before assigning a filename.
function mediaFormat(bytes,declared='') {
    if (!bytes.length) throw Error('EMPTY_MEDIA')
    if (bytes.length>maxBytes) throw Error('MEDIA_TOO_LARGE')
    const type=declared.split(';')[0].trim().toLowerCase()
    const head=bytes.toString('latin1',0,16)
    if (/mpegurl|dash\+xml/.test(type)||head.startsWith('#EXTM3U')) throw Error('STREAM_MANIFEST_NOT_SUPPORTED')
    if (bytes.length<12) throw Error('NOT_MEDIA_CONTENT')
    if (['ftyp','moov','wide','free','mdat'].includes(head.slice(4,8))) {
        if (bytes.readUInt32BE(0)>bytes.length) throw Error('INVALID_MEDIA')
        if (type==='audio/mp4'||type==='audio/x-m4a'||head.slice(8,12)==='M4A ') return ['audio/mp4','m4a']
        if (type==='video/quicktime'||head.slice(8,12)==='qt  ') return ['video/quicktime','mov']
        return ['video/mp4','mp4']
    }
    if (bytes.readUInt32BE(0)===0x1a45dfa3) {
        if (type==='video/x-matroska'||bytes.subarray(0,64).includes('matroska')) return ['video/x-matroska','mkv']
        return [type==='audio/webm'?type:'video/webm','webm']
    }
    if (head.startsWith('OggS')) return type==='audio/ogg'?[type,'ogg']:['video/ogg','ogv']
    if (head.startsWith('RIFF')) {
        if (head.slice(8,12)==='WAVE') return ['audio/wav','wav']
        if (head.slice(8,12)==='AVI ') return ['video/x-msvideo','avi']
    }
    if (head.startsWith('ID3')||(bytes[0]===255 && (bytes[1]&0xe0)===0xe0)) return ['audio/mpeg','mp3']
    throw Error('NOT_MEDIA_CONTENT')
}

// Only append a range that starts at the exact next byte and describes
// the same representation. No seeking, manifest processing or parallel reads.
async function readMedia(adapter,url) {
    if (/\.(m3u8|mpd)$/i.test(url.pathname)) throw Error('STREAM_MANIFEST_NOT_SUPPORTED')
    const headers={referer:adapter.page.url(),'accept-encoding':'identity'}
    const deadline=Date.now()+120000
    let body,type,version,offset=0
    for (let request=0;request<128;request++) {
        const response=await retryRead(async()=>{
            const timeout=Math.min(60000,deadline-Date.now())
            if (timeout<=0) throw Error('MEDIA_TIMEOUT')
            const res=await adapter.context.request.get(url.href,{timeout,headers})
            if (res.ok()) return res
            const code=res.status(),delay=retryAfter(res.headers()['retry-after'])
            await res.dispose()
            throw Object.assign(Error('MEDIA_HTTP_'+code),{code,retryAfter:delay})
        },{signal:adapter.signal})
        try {
            const h=response.headers()
            if (Number(h['content-length'])>maxBytes) throw Error('MEDIA_TOO_LARGE')
            type ||= h['content-type']
            if (response.status()!==206) {
                if (offset || h['content-range']) throw Error('MEDIA_CHANGED')
                return {body:await response.body(),type}
            }
            const range=/^bytes (\d+)-(\d+)\/(\d+)$/i.exec(h['content-range']||'')
            if (!range) throw Error('PARTIAL_MEDIA_RESPONSE')
            const [,start,end,size]=range.map(Number)
            if (size>maxBytes) throw Error('MEDIA_TOO_LARGE')
            if (start!==offset || end<start || end>=size || (body && size!==body.length))
                throw Error('PARTIAL_MEDIA_RESPONSE')
            const current=h.etag||h['last-modified']
            if (offset && version!==current) throw Error('MEDIA_CHANGED')
            version=current
            const part=await response.body()
            if (part.length!==end-start+1) throw Error('PARTIAL_MEDIA_RESPONSE')
            body ||= Buffer.alloc(size)
            part.copy(body,offset)
            offset=end+1
            if (offset===size) return {body,type}
            headers.range='bytes='+offset+'-'
            if (version && !version.startsWith('W/')) headers['if-range']=version
        } finally { await response.dispose().catch(()=>{}) }
    }
    throw Error('MEDIA_RANGE_LIMIT')
}
module.exports={mediaFormat,readMedia}
