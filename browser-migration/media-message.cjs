const messages={
    MEDIA_NOT_READY:'视频未加载。请确认独立任务浏览器也能打开并播放该视频',
    NOT_FOUND:'未找到视频元素，请重新选择播放器',
    NOT_VIDEO:'只找到了图片，请先打开视频再选择播放器',
    AMBIGUOUS_MEDIA:'匹配到多个播放器，请直接选择目标视频',
    UNSUPPORTED_MEDIA:'当前媒体类型不支持保存，受保护的内容无法采集',
    NOT_MEDIA_CONTENT:'下载内容不是可识别的媒体，请检查视频地址和登录状态',
    INVALID_MEDIA:'视频文件不完整，已放弃保存',
    EMPTY_MEDIA:'服务器返回了空文件',
    PARTIAL_MEDIA_RESPONSE:'视频分段缺失或重复，已放弃保存',
    MEDIA_CHANGED:'下载期间文件版本发生变化，请重新运行',
    MEDIA_RANGE_LIMIT:'分段过多，已停止下载',
    MEDIA_TOO_LARGE:'文件超过大小上限，直链限 100 MiB，普通 Blob 限 20 MiB',
    MEDIA_TIMEOUT:'视频下载超时，请检查网络后重试',
    STREAM_MANIFEST_NOT_SUPPORTED:'这是 HLS 或 DASH 播放列表，无法直接保存为视频文件',
    BLOB_NOT_DOWNLOADABLE:'无法读取临时地址。若为已获授权的未加密 MSE 视频，请检查工具中的 MSE 授权网站',
    MSE_INCOMPLETE:'60 秒内未收到完整视频，请检查任务页面是否已开始播放。直播无法按此方式保存',
    MSE_CAPTURE_LIMIT:'分段录入超过限制，每个网页最多 64 MiB',
    MSE_PROTECTED_MEDIA:'受保护的媒体无法采集',
    MSE_PROTECTED_OR_UNSUPPORTED:'媒体受保护或格式不支持',
    MSE_TIMELINE_CHANGED:'播放器已替换或删除部分缓冲内容，无法确认文件完整性',
    MSE_MUX_FAILED:'音视频合并失败，请检查媒体格式和本地 FFmpeg 安装'
}
function mediaMessage(reason) {
    const code=String(reason||'').split('\n')[0].replace(/^.*Error: /,'').split(':')[0].trim().toUpperCase()
    if (code?.startsWith('MEDIA_HTTP_'))return '视频请求返回 HTTP '+code.slice(11)+'，请检查访问权限和地址是否有效'
    return messages[code]||reason
}
module.exports={mediaMessage}
