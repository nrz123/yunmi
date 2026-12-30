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
    BLOB_NOT_DOWNLOADABLE:'无法读取临时地址。若为已获授权的未加密 MSE 视频，请在浏览器设置中核对 MSE 视频网站',
    MSE_INCOMPLETE:'视频缓冲不完整或 60 秒没有新分段，请检查任务页面能否连续播放',
    MSE_CAPTURE_LIMIT:'视频超过 1 GiB，或页面暂存分段过多',
    MSE_TIME_LIMIT:'单个视频采集已达到 2 小时上限',
    MSE_PLAYBACK_ERROR:'任务浏览器无法播放视频，请检查播放权限和编码',
    MSE_SOURCE_CLOSED:'缓冲结束前播放器已关闭',
    MSE_SOURCE_LOST:'采集期间播放器或视频地址已切换',
    MSE_BUFFER_ERROR:'播放器中断了分段写入，未保存残缺视频',
    MSE_AUDIO_DECODE:'音频无法解码，请检查音频格式和本地 FFmpeg 安装',
    MSE_AUDIO_TRACK:'无法确认播放器当前启用的音轨，请在任务浏览器中检查声音和语言选择',
    MSE_AUDIO_TIMELINE:'音频分段时间不连续或独立音频片段超过 16 段，未保存可能错位的文件',
    MSE_UNSUPPORTED_TRACK:'播放器使用了暂不支持的音视频轨道',
    MSE_MIXED_CONTAINERS:'暂不支持合并不同容器格式的音视频轨道',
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
