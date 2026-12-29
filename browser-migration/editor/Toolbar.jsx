import React from 'react'
import {Button,Dropdown,Input} from 'antd'
import {DownOutlined} from '@ant-design/icons'
import TelegramSchedule from './TelegramSchedule.jsx'

function Menu({title,items,disabled}) {
    const menu=Object.entries(items).filter(([,fn])=>fn).map(([label,onClick])=>({label,key:label,onClick}))
    return <Dropdown trigger={['click']} disabled={disabled} menu={{items:menu}}>
        <Button aria-label={title}>{title} <DownOutlined/></Button>
    </Dropdown>
}

export default function Toolbar({busy,running,stop,run,schedule,name,setName,save,tasks,tools,openData}) {
    return <header>
        <Menu title="任务" disabled={busy} items={tasks}/>
        <Input aria-label="任务名" value={name} disabled={busy} onChange={e=>setName(e.target.value)}/>
        <Button aria-label="保存" onClick={save} disabled={busy}>保存</Button>
        <Menu title="数据" items={{采集数据管理:()=>openData('data'),数据分析:()=>openData('analysis')}}/>
        <Menu title="工具" disabled={busy} items={tools}/>
        <div className="run-control">
            {running ? <Button danger type="primary" onClick={stop}>停止运行</Button>
                : schedule ? <TelegramSchedule busy={busy} start={run}/>
                : <Button type="primary" disabled={busy} onClick={()=>run()}>运行任务</Button>}
        </div>
    </header>
}
