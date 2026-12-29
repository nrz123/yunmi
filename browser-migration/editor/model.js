import {defaults,validate,unbind} from '../telegram/schema.cjs'
export const labels={NavigateAction:'打开网页',CookieAction:'会话列表',EnterTextAction:'输入文本',ClickAction:'点击元素',ExtractDataAction:'提取数据',LoopAction:'元素列表',BranchAction:'条件判断',WaitAction:'延时等待',EditAction:'编辑元素',PageAction:'操作页面',QuitAction:'结束流程',TelegramAction:'Telegram 消息'}
export const groups=new Set(['NavigateAction','CookieAction','EnterTextAction','LoopAction','BranchAction','WaitAction'])
export const key=()=>crypto.randomUUID()
export function newNode(type,extra={}){
 if(!labels[type])throw Error('未知节点')
 return {nodeName:type,key:key(),List:[],...(type==='TelegramAction'?defaults():{}),...(groups.has(type)?{steps:[]}:{}),...(type==='WaitAction'?{LoopTime:1,WaitSeconds:0}:type==='PageAction'?{Type:'Scroll'}:type==='QuitAction'?{Type:'Break'}:{}),...extra}
}
export function find(root,id,parent=null){
 if(id==null)return null
 if(root.key===id)return {node:root,parent}
 for(const child of root.steps||[]){const result=find(child,id,root);if(result)return result}
 return null
}
export function add(root,id,node,mode='auto'){
 const target=find(root,id)
 if(mode==='root'||!target){root.steps.push(node);return}
 if(mode==='child'||(mode==='auto'&&groups.has(target.node.nodeName))){if(!groups.has(target.node.nodeName))throw Error('此节点不能包含子节点');(target.node.steps??=[]).push(node)}
 else {if(!target.parent)throw Error('不能移动根节点');const i=target.parent.steps.indexOf(target.node);target.parent.steps.splice(i+(mode==='before'?0:1),0,node)}
}
export function remove(root,id){const t=find(root,id);if(t?.parent){t.parent.steps.splice(t.parent.steps.indexOf(t.node),1);return t.parent.key??t.parent.steps[0]?.key??null}return id}
export function move(root,id,delta){const t=find(root,id);if(!t?.parent)return;const list=t.parent.steps,i=list.indexOf(t.node),j=i+delta;if(j>=0&&j<list.length)[list[i],list[j]]=[list[j],list[i]]}
export function wrap(root,id,wrapper){
 const target=find(root,id)
 if(!target?.parent)throw Error('请先选择要包裹的流程节点')
 if(!groups.has(wrapper.nodeName))throw Error('只能使用容器节点作为外层节点')
 if(wrapper.key===id||find(target.node,wrapper.key))throw Error('不能将节点包裹进自身')
 const index=target.parent.steps.indexOf(target.node)
 if(index<0)throw Error('流程节点位置已变化，请重新选择')
 wrapper.steps=[target.node,...(wrapper.steps||[])]
 target.parent.steps.splice(index,1,wrapper)
 return wrapper
}
export function relocate(root,id,targetId,mode){
 const source=find(root,id),target=find(root,targetId)
 if(!source?.parent||!target||id===targetId||find(source.node,targetId))throw Error('不能将节点移入自身或其子节点')
 if(mode==='child'&&!groups.has(target.node.nodeName))throw Error('此节点不能包含子节点')
 source.parent.steps.splice(source.parent.steps.indexOf(source.node),1)
 add(root,targetId,source.node,mode)
}
export function ancestors(root,id){
 const path=[]
 function visit(node){if(node.key===id)return true;for(const child of node.steps||[]){path.push(node);if(visit(child))return true;path.pop()}return false}
 return visit(root)?path:[]
}
export function operation(selection,type,value,header,inRow=false){
 const {absXPaths=[],relXPaths=[],loopXPath,useLoop}=selection||{}
 const paths=useLoop?relXPaths:absXPaths
 if(!paths.length)throw Error('请选择元素')
 if(!['extract','video'].includes(type)&&paths.length!==1)throw Error('请只选择一个元素')
 if(useLoop&&!inRow&&['branch','text','repeat'].includes(type))throw Error('此操作需要单个绝对定位元素')
 if(useLoop&&absXPaths.length)throw Error('请分别添加全局字段和循环字段')
 let selected
 if(['extract','video'].includes(type))selected=newNode('ExtractDataAction',{List:paths.map((XPath,i)=>({
    key:key(),name:header(),type:type==='video'?'VIDEO':'Text',XPath,
    ...(useLoop && type==='extract' && selection.fieldHints?.[i]?{hint:selection.fieldHints[i]}:{})
 }))})
 else if(type==='text')selected=newNode('EnterTextAction',{XPath:paths[0],List:[{value}]})
 else if(type==='branch')selected=newNode('BranchAction',{XPath:paths[0]})
 else if(['click','repeat'].includes(type))selected=newNode('ClickAction',{XPath:paths[0]})
 else throw Error('未知操作')
 let node=selected
 if(type==='repeat')node=newNode('WaitAction',{LoopTime:50,WaitSeconds:0,steps:[node]})
 if(useLoop&&!inRow)node=newNode('LoopAction',{List:[{value:loopXPath}],steps:[node]})
 return {node,selected}
}
export function normalize(raw){
 const root=typeof raw==='string'?JSON.parse(raw):structuredClone(raw)
 if(!root||!Array.isArray(root.steps))throw Error('无效任务格式')
 const seen=new Set()
 const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
 function visit(nodes,depth=0){
  if(depth>32||!Array.isArray(nodes))throw Error('任务结构不合法')
  for(const n of nodes){
   if(!record(n)||!Object.hasOwn(labels,n.nodeName))throw Error('存在无效流程节点')
   n.key??=key()
   if(typeof n.key!=='string'||!n.key||seen.has(n.key))throw Error('节点标识无效或重复')
   seen.add(n.key)
   if(seen.size>500)throw Error('任务节点超过 500 个')
   n.List??=[]
   const validItem=n.nodeName==='CookieAction' ? group=>Array.isArray(group)&&group.every(record) : record
   if(!Array.isArray(n.List)||!n.List.every(validItem))throw Error(labels[n.nodeName]+'的列表格式错误')
   if(n.nodeName==='ExtractDataAction')for(const field of n.List){
    if(field.regs!=null&&(!Array.isArray(field.regs)||!field.regs.every(record)))throw Error('字段替换规则格式错误')
   }
   if(n.nodeName==='TelegramAction')validate(n,false)
   if(groups.has(n.nodeName))n.steps??=[]
   if(n.steps!=null)visit(n.steps,depth+1)
  }
 }
 visit(root.steps);return root
}

export function portable(task) {
 const copy=structuredClone(task)
 delete copy.profileId
 return unbind(copy)
}
