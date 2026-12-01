// Register only the extension ID explicitly supplied by the local user.
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const id=process.argv[2],browser=process.argv[3]||'chrome'
if(!/^[a-p]{32}$/.test(id||'')||!['chrome','chromium','edge'].includes(browser)){
    console.error('Usage: node native/register.cjs <extension-id> [chrome|chromium|edge]');process.exit(1)
}
const root=path.join(os.homedir(),'.yunmi-native')
fs.mkdirSync(root,{recursive:true,mode:0o700})
const host=path.resolve(__dirname,'host.cjs')
const origin='chrome-extension://'+id+'/'
const quote=s=>"'"+s.replace(/'/g,"'\\''")+"'"
let launcher
if(process.platform==='win32'){
    // Chrome's Windows launcher supports command wrappers; verify on target Windows before release.
    if([process.execPath,host].some(s=>/[%!\r\n"]/.test(s)))throw new Error('Unsupported path characters for Windows command wrapper')
    launcher=path.join(root,'yunmi-host.cmd')
    fs.writeFileSync(launcher,'@echo off\r\n"'+process.execPath+'" "'+host+'" %*\r\n')
}else{
    launcher=path.join(root,'yunmi-host')
    fs.writeFileSync(launcher,'#!/bin/sh\nexec '+quote(process.execPath)+' '+quote(host)+' "$@"\n',{mode:0o700})
    fs.chmodSync(launcher,0o700)
}
const name='com.yunmi.collector'
let dir
if(process.platform==='win32')dir=root
else if(process.platform==='darwin')dir=path.join(os.homedir(),'Library','Application Support',({chrome:'Google/Chrome',chromium:'Chromium',edge:'Microsoft Edge'})[browser],'NativeMessagingHosts')
else if(process.platform==='linux')dir=path.join(process.env.XDG_CONFIG_HOME||path.join(os.homedir(),'.config'),({chrome:'google-chrome',chromium:'chromium',edge:'microsoft-edge'})[browser],'NativeMessagingHosts')
else throw new Error('Unsupported platform')
fs.mkdirSync(dir,{recursive:true})
const manifest=path.join(dir,name+'.json')
fs.writeFileSync(manifest,JSON.stringify({name,description:'Yunmi local collector',path:launcher,type:'stdio',allowed_origins:[origin]},null,2))
fs.writeFileSync(path.join(root,'origin.json'),JSON.stringify({origin}),{mode:0o600})
if(process.platform==='win32'){
    const vendor=({chrome:'Google\\Chrome',chromium:'Chromium',edge:'Microsoft\\Edge'})[browser]
    execFileSync('reg.exe',['ADD','HKCU\\Software\\'+vendor+'\\NativeMessagingHosts\\'+name,'/ve','/t','REG_SZ','/d',manifest,'/f'],{stdio:'inherit'})
}
console.log('Registered '+manifest+' for '+origin)
