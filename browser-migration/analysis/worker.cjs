const {parentPort,workerData}=require('node:worker_threads')
const {buildGraph}=require('./graph.cjs')
try{parentPort.postMessage({ok:true,graph:buildGraph(workerData.model,workerData.sources,workerData.options)})}
catch(e){parentPort.postMessage({ok:false,error:String(e.message||e).slice(0,300)})}
