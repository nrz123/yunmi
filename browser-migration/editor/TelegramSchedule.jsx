import React,{useState} from 'react'
import {Button,InputNumber,Modal,Space} from 'antd'

export default function TelegramSchedule({busy,start}) {
    const [open,setOpen]=useState(false)
    const [minutes,setMinutes]=useState(15)
    const [rounds,setRounds]=useState(4)
    return <>
        <Button disabled={busy} onClick={()=>setOpen(true)}>定时采集</Button>
        <Modal title="Telegram 定时采集" open={open} onCancel={()=>setOpen(false)}
            okText="确认范围" cancelText="取消" onOk={()=>{setOpen(false);start({minutes,rounds})}}>
            <Space direction="vertical">
                <p>确认后立即运行一次，后续从上次完成时开始计时。仅支持纯 Telegram 增量任务，每轮单独保存。</p>
                <label>间隔 <InputNumber aria-label="采集间隔分钟" min={1} max={1440} precision={0}
                    value={minutes} onChange={setMinutes}/> 分钟</label>
                <label>共运行 <InputNumber aria-label="定时采集次数" min={2} max={48} precision={0}
                    value={rounds} onChange={setRounds}/> 次</label>
                <p>请保持此编辑器打开。关闭窗口、点击“停止运行”、任务配置更改或采集出错后停止。浏览器休眠可能延迟下一轮。</p>
            </Space>
        </Modal>
    </>
}
