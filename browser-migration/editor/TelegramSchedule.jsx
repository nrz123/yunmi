import React,{useState,useEffect} from 'react'
import {DownOutlined} from '@ant-design/icons'
import {Button,Checkbox,Dropdown,InputNumber,Modal,Space,message} from 'antd'

export default function TelegramSchedule({busy,start}) {
    const [open,setOpen]=useState(false)
    const [minutes,setMinutes]=useState(15)
    const [rounds,setRounds]=useState(4)
    const [background,setBackground]=useState(false)
    return <>
        <Dropdown.Button disabled={busy} type="primary" trigger={['click']} onClick={()=>start()}
            icon={<DownOutlined/>} buttonsRender={([run,more])=>[run,React.cloneElement(more,{'aria-label':'运行方式'})]}
            menu={{items:[{key:'schedule',label:'定时采集',onClick:()=>setOpen(true)}]}}>运行任务</Dropdown.Button>
        <Modal title="Telegram 定时采集" open={open} onCancel={()=>setOpen(false)}
            okText="确认范围" cancelText="取消" onOk={()=>{setOpen(false);start({minutes,rounds,background})}}>
            <Space direction="vertical">
                <p>确认后立即运行一次，后续从上次完成时开始计时。仅支持纯 Telegram 增量任务，每轮单独保存。</p>
                <label>间隔 <InputNumber aria-label="采集间隔分钟" min={1} max={1440} precision={0}
                    value={minutes} onChange={setMinutes}/> 分钟</label>
                <label>共运行 <InputNumber aria-label="定时采集次数" min={2} max={48} precision={0}
                    value={rounds} onChange={setRounds}/> 次</label>
                <Checkbox checked={background} onChange={e=>setBackground(e.target.checked)}>关闭编辑器后继续采集</Checkbox>
                <p>{background?'后台仅运行一个定时任务。退出浏览器后结束，不自动恢复。':'请保持编辑器打开。'}修改任务或连续 3 轮连接失败会停止。</p>
            </Space>
        </Modal>
    </>
}

const key='yunmiSchedule'
export async function backgroundCommand(action,payload={}) {
    const response=await chrome.runtime.sendMessage({type:key,action,...payload})
    if (!response?.ok) throw Error(response?.error||'后台任务不可用，请重新加载扩展')
}

export function ScheduleStatus() {
    const [job,setJob]=useState(null)
    useEffect(()=>{
        if (!chrome.storage?.session) return
        let active=true
        const update=(changes,area)=>{
            if (area==='session' && changes[key]) setJob(changes[key].newValue)
        }
        chrome.storage.onChanged.addListener(update)
        chrome.storage.session.get(key).then(data=>{if(active)setJob(data[key])}).catch(console.error)
        return ()=>{active=false;chrome.storage.onChanged.removeListener(update)}
    },[])
    if (!job) return null
    const running=job.phase==='running'
    const state=running?'正在采集':job.phase==='waiting'?'下轮 '+new Date(job.next).toLocaleString():job.message
    return <div className="schedule-status" aria-live="polite">
        <span>后台 · {job.name} · {state} · {Math.min(job.round+Number(running),job.rounds)} / {job.rounds} 轮 · 已存 {job.count} 条
            {job.missed>0&&' · 临时失败 '+job.missed+' 轮'}{job.partial>0&&' · 部分跳过 '+job.partial+' 轮'}</span>
        {job.phase==='done'?<Button size="small" onClick={()=>setJob(null)}>收起</Button>:
            <Button size="small" danger onClick={()=>backgroundCommand('stop').catch(e=>message.error(e.message))}>停止后台任务</Button>}
    </div>
}
