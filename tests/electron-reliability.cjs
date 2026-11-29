// Real Chromium integration using only local, controlled pages.
const {app,BrowserWindow} = require('electron')
const {Run} = require('../src/run.js')
const http = require('node:http')
const assert = require('node:assert/strict')
let server, win
app.whenReady().then(async () => {
    let hits = 0
    server = http.createServer((req,res) => {
        if (req.url === '/slow') {
            hits++
            return setTimeout(() => {res.writeHead(200,{'Content-Type':'text/html'});res.end('<p id="target">ready</p>')},11000)
        }
        res.writeHead(200,{'Content-Type':'text/html'})
        res.end('<p id="target">ready</p>')
    })
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
    const url = 'http://127.0.0.1:' + server.address().port
    win = new BrowserWindow({show:false,webPreferences:{contextIsolation:true,nodeIntegration:false}})
    const run = new Run({steps:[]},'', 'integration')
    run.log = () => {}
    run.view = {webContents:win.webContents}
    let waiting = run.waitFinish(3)
    await win.loadURL(url+'/slow')
    assert.equal(await waiting,undefined)
    assert.equal(hits,1)
    assert.equal(await run.exec('document.querySelector("#target").textContent'),'ready')
    waiting = run.waitFinish(3)
    await win.loadURL(url+'/fast')
    await new Promise(resolve => setTimeout(resolve,100))
    win.webContents.reload()
    assert.equal(await waiting,undefined)
    assert.equal(await run.exec('document.querySelector("#target").textContent'),'ready')
    await assert.rejects(run.exec('throw new Error("fixture failure")'),/fixture failure/)
    console.log('PASS: slow navigation, refresh, extraction, execution error')
    win.destroy(); server.close(); app.exit(0)
}).catch(error => { console.error(error); if(win&&!win.isDestroyed()) win.destroy(); if(server) server.close(); app.exit(1) })
