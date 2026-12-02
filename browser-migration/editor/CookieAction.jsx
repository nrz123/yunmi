import React from 'react'
import { Collapse, Input, Checkbox, Button, Table, InputNumber, Select, message } from 'antd'
import { DeleteOutlined, PlusOutlined, VerticalAlignTopOutlined, VerticalAlignBottomOutlined } from '@ant-design/icons'
import {download,chooseFile} from './bridge.js'
const { Option } = Select
const { Panel } = Collapse
class CookieAction extends React.Component {
    constructor(props) {
        super(props)
        this.state = {}
    }
    render() {
        return (
            <div style={{ margin: '30px' }}>
                <Input value={'设置会话-' + this.props.s.key} />
                <Collapse defaultActiveKey={['1']}>
                    <Panel header="配置字段" key="1">
                        <Checkbox checked={this.props.s.Slice} onChange={e => {
                            this.props.s.Slice = e.target.checked
                            this.setState({})
                        }}>集群并行采集</Checkbox><br />
                        <Checkbox disabled={Boolean(this.props.profileId)&&!this.props.s.Clear} checked={this.props.s.Clear} onChange={e => {
                            this.props.s.Clear = e.target.checked
                            this.setState({})
                        }}>清空缓存</Checkbox><br />
                        <div style={{ marginTop: '20px' }}>
                            {this.props.s.List.map(cookies => <div style={{ position: 'relative' }}>
                                <Table rowClassName="CookieActionRow" locale={{ emptyText: '' }} style={{ width: '100%', marginTop: '0px' }} pagination={{
                                    position: ['none', 'bottomLeft'],
                                    pageSize: 5
                                }} scroll={{ x: 600 }} columns={[
                                    {
                                        title: 'url',
                                        dataIndex: 'url',
                                        key: 'url',
                                        ellipsis: true,
                                        width: 300,
                                    },
                                    {
                                        title: 'name',
                                        dataIndex: 'name',
                                        key: 'name',
                                        ellipsis: true,
                                        width: 200,
                                    },
                                    {
                                        title: 'value',
                                        dataIndex: 'value',
                                        key: 'value',
                                        ellipsis: true,
                                        width: 200,
                                    },
                                    {
                                        title: 'domain',
                                        dataIndex: 'domain',
                                        key: 'domain',
                                        ellipsis: true,
                                        width: 200,
                                    },
                                    {
                                        title: 'path',
                                        dataIndex: 'path',
                                        key: 'path',
                                        ellipsis: true,
                                        width: 200,
                                    },
                                    {
                                        title: 'expirationDate',
                                        dataIndex: 'expirationDate',
                                        key: 'expirationDate',
                                        ellipsis: true,
                                        width: 200,
                                    },
                                    {
                                        title: 'hostOnly',
                                        dataIndex: 'hostOnly',
                                        key: 'hostOnly',
                                        ellipsis: true,
                                        width: 90,
                                    },
                                    {
                                        title: 'httpOnly',
                                        dataIndex: 'httpOnly',
                                        key: 'httpOnly',
                                        ellipsis: true,
                                        width: 90,
                                    },
                                    {
                                        title: 'secure',
                                        dataIndex: 'secure',
                                        key: 'secure',
                                        ellipsis: true,
                                        width: 90,
                                    },
                                    {
                                        title: 'sameSite',
                                        dataIndex: 'sameSite',
                                        key: 'sameSite',
                                        ellipsis: true,
                                        width: 200,
                                    },
                                    {
                                        title: 'session',
                                        dataIndex: 'session',
                                        key: 'session',
                                        ellipsis: true,
                                        width: 200,
                                    },
                                    {
                                        title: '编辑',
                                        dataIndex: 'edit',
                                        key: 'edit',
                                        ellipsis: true,
                                        width: 100,
                                    },
                                ]} dataSource={cookies.map(x => {
                                    return {
                                        url: <Input value={x.url} onChange={e => {
                                            x.url = e.target.value
                                            this.setState({})
                                        }}></Input>,
                                        name: <Input value={x.name} onChange={e => {
                                            x.name = e.target.value
                                            this.setState({})
                                        }}></Input>,
                                        value: <Input value={x.value} onChange={e => {
                                            x.value = e.target.value
                                            this.setState({})
                                        }}></Input>,
                                        domain: <Input value={x.domain} onChange={e => {
                                            x.domain = e.target.value
                                            this.setState({})
                                        }}></Input>,
                                        path: <Input value={x.path} onChange={e => {
                                            x.path = e.target.value
                                            this.setState({})
                                        }}></Input>,
                                        expirationDate: <InputNumber style={{ width: '100%' }} min={0} value={x.expirationDate} onChange={value => {
                                            x.expirationDate = value
                                            this.setState({})
                                        }}></InputNumber>,
                                        hostOnly: <Checkbox checked={x.hostOnly} onChange={e => {
                                            x.hostOnly = e.target.checked
                                            this.setState({})
                                        }}></Checkbox>,
                                        httpOnly: <Checkbox checked={x.httpOnly} onChange={e => {
                                            x.httpOnly = e.target.checked
                                            this.setState({})
                                        }}></Checkbox>,
                                        secure: <Checkbox checked={x.secure} onChange={e => {
                                            x.secure = e.target.checked
                                            this.setState({})
                                        }}></Checkbox>,
                                        session: <Checkbox checked={x.session} onChange={e => {
                                            x.session = e.target.checked
                                            this.setState({})
                                        }}></Checkbox>,
                                        sameSite: <Select style={{ width: '100%' }} value={x.sameSite} onChange={value => {
                                            x.sameSite = value
                                            this.setState({})
                                        }}>
                                            <Option value="unspecified">unspecified</Option>
                                            <Option value="no_restriction">no_restriction</Option>
                                            <Option value="lax">lax</Option>
                                            <Option value="strict">strict</Option>
                                        </Select>,
                                        edit: <div>
                                            <DeleteOutlined onClick={() => {
                                                let index = cookies.indexOf(x)
                                                cookies.splice(index, 1)
                                                this.setState({})
                                            }} style={{ fontSize: '24px' }} />
                                        </div>,
                                    }
                                })}>
                                </Table>
                                <PlusOutlined style={{
                                    position: 'absolute',
                                    fontSize: '24px',
                                    right: '120px',
                                    bottom: '20px'
                                }} onClick={() => {
                                    cookies.push({})
                                    this.setState({})
                                }} />
                                <VerticalAlignBottomOutlined style={{
                                    position: 'absolute',
                                    fontSize: '24px',
                                    right: '80px',
                                    bottom: '20px'
                                }} onClick={() => {
                                    download(cookies,'cookies.json')
                                }} />
                                <VerticalAlignTopOutlined style={{
                                    position: 'absolute',
                                    fontSize: '24px',
                                    right: '40px',
                                    bottom: '20px'
                                }} onClick={() => {
                                    chooseFile().then(rows=>{if(!Array.isArray(rows))return;cookies.splice(0,cookies.length,...rows);this.setState({})})
                                }} />
                                <DeleteOutlined style={{
                                    position: 'absolute',
                                    fontSize: '24px',
                                    right: '0px',
                                    bottom: '20px'
                                }} onClick={() => {
                                    let index = this.props.s.List.indexOf(cookies)
                                    this.props.s.List.splice(index, 1)
                                    this.setState({})
                                }} />
                            </div>)}
                        </div>
                        <div style={{}}>
                            <Button aria-label="添加当前网页会话" loading={this.props.busy} disabled={this.props.busy||Boolean(this.props.profileId)} icon={<PlusOutlined style={{
                                fontSize: '24px',
                            }} />} onClick={async () => {
                                await this.props.cookie()
                            }} style={{
                                width: '100%',
                            }}>添加当前网页会话</Button>
                            <Button disabled={this.props.busy} style={{width:'100%',marginTop:8}} onClick={this.props.openProfiles}>使用专用浏览器会话</Button>
                            {this.props.profileId&&<p>已绑定专用会话，任务直接使用其登录状态。请移除旧 Cookie 组并取消清空缓存；空会话节点会执行其子流程。</p>}
                            <Button aria-label="添加空会话" disabled={this.props.busy} style={{width:'100%',marginTop:8}} onClick={()=>this.props.emptySession()}>添加空会话（无需 Cookie）</Button>
                            {this.props.diagnostic&&<div style={{marginTop:12}}><strong>会话诊断（仅统计，不含 Cookie 值）</strong><pre aria-label="会话诊断" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(this.props.diagnostic,null,2)}</pre></div>}
                            <p style={{fontSize:12,color:'#667085',marginTop:8}}>仅在主动点击后，经授权读取与当前网页 URL 匹配的 Cookie（包括适用的父域名 Cookie）。会话可能包含登录凭据，保存或导出的任务请妥善保管，不要分享给他人。</p>
                        </div>
                    </Panel>
                </Collapse>
            </div>
        )
    }
}
export default CookieAction