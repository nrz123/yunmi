import React from 'react'
import {Button,Modal,Space} from 'antd'
import {native} from './bridge.js'
import {ResumeDetails} from './run-report.js'
import {confirmSources} from './TelegramAction.jsx'
import {sources} from '../telegram/schema.cjs'
import {validateTask,validateSchedule} from '../telegram/schedule.cjs'
import {videoOrigin} from '../media-origin.cjs'

function chooseResume(info,notice) {
 return new Promise(resolve=>{
  const dialog=Modal.confirm({
   title:'发现未完成的采集',content:<ResumeDetails info={info} notice={notice}/>,
   onCancel:()=>resolve(null),
   footer:()=>{
    const choose=value=>{dialog.destroy();resolve(value)}
    return <Space wrap>
     <Button onClick={()=>choose(null)}>取消</Button>
     <Button onClick={()=>choose(false)}>从头运行</Button>
     <Button type="primary" onClick={()=>choose(info)}>继续采集</Button>
    </Space>
   }
  })
 })
}

// The task list executes the stored version. Only a fresh editor run saves
// its draft. Both paths use the same scope checks and resume decision.
export async function prepareRun(root,{id,name,revision,save,schedule}){
 const {web,telegram}=sources(root.steps)
 if(!save&&!revision)throw Error('请更新本地服务后再从任务列表运行')
 if(!root.steps.length)throw Error('请先添加采集节点')
 const first=root.steps[0]
 if(first.nodeName==='NavigateAction'&&!first.List.some(x=>String(x.value||'').trim()))
  throw Error('请在打开网页节点填写网址，或添加当前网页')
 if(schedule){validateTask(root);validateSchedule(schedule)}
 const consent=confirmSources(telegram)
 const profile=web&&root.profileId?(await native({type:'profileList'})).profiles.find(p=>p.id===root.profileId):null
 if(web&&root.profileId&&!profile)throw Error('专用会话不存在，请重新选择')
 if(profile?.busy)throw Error('请先关闭正在使用的专用浏览器')
 const capture=web?videoOrigin(root):''
 const description=schedule?'立即运行并在每轮结束 '+schedule.minutes+' 分钟后再次采集，共 '+schedule.rounds+' 次。'+
  (schedule.background?'关闭编辑器后仍将运行，退出浏览器结束。':'关闭编辑器即停止。'):'确认运行完整任务？'
 const notice='「'+name+'」'+(save?'':' · 运行已保存的版本，保留编辑器草稿。')+
  (web?'\n任务可能包含点击、输入或提交操作。':'')+consent.text+
  (profile?'\n使用本地专用会话「'+profile.name+'」，任务操作会影响该会话。':'')+
  (capture?'\n将在 '+capture+' 自动播放并推进所选分段视频。请确认有权保存这些未加密视频。':'')
 const check=id&&web&&!telegram.length?await native({type:'resumeInfo',id,task:root}):null
 const resume=check?.resume?await chooseResume(check.resume,notice):false
 if(resume===null||(!check?.resume&&!confirm(description+'\n'+notice)))return
 if(save&&!resume)({id,revision}=await save(root))
 if(resume)revision??=check.revision
 if(schedule&&!revision)throw Error('本地服务不支持定时采集，请更新后重试')
 const request={type:'run',id,...consent.request,...(resume?{resume}:{}),
  ...(capture?{confirmMseOrigin:capture}:{}),...(profile?{confirmProfileId:profile.id}:{}),
  ...(schedule?{telegramScheduleRevision:revision}:{taskRevision:revision})}
 return {web,request}
}
