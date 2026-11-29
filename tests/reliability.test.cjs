const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')

function fixture() {
    let now = 0, seq = 0
    const timers = new Map()
    const clock = {
        setTimeout(fn, ms, ...args) { const id = ++seq; timers.set(id, { at: now + ms, fn: () => fn(...args) }); return id },
        clearTimeout(id) { timers.delete(id) },
        tick(ms) {
            const end = now + ms
            for (;;) {
                const next = [...timers].sort((a,b) => a[1].at - b[1].at)[0]
                if (!next || next[1].at > end) break
                timers.delete(next[0]); now = next[1].at; next[1].fn()
            }
            now = end
        }
    }
    const module = { exports: {} }
    const requireMock = name => name === 'electron' ? {} : name === 'urlencode' ? { encode: encodeURIComponent } : require(name)
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/run.js'),'utf8'), {
        module, exports: module.exports, require: requireMock, Buffer,
        Date: { now: () => now }, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout
    })
    const run = new module.exports.Run({ steps: [] }, '', 'test')
    run.log = () => {}
    const wc = new EventEmitter()
    wc.isDestroyed = () => false
    wc.setWindowOpenHandler = () => {}
    wc.isLoadingMainFrame = () => false
    wc.reloadCount = 0
    wc.reload = () => wc.reloadCount++
    run.view = { webContents: wc }
    return { run, wc, clock, timers }
}

test('slow navigation does not reload at ten seconds', async () => {
    const {run,wc,clock,timers} = fixture()
    const pending = run.waitFinish(3)
    wc.emit('did-start-loading')
    clock.tick(15000)
    assert.equal(wc.reloadCount,0)
    wc.emit('dom-ready')
    clock.tick(1000)
    assert.equal(await pending,undefined)
    assert.equal(timers.size,0)
})

test('refresh resets quiet window without extending total deadline', async () => {
    const {run,wc,clock,timers} = fixture()
    const pending = run.waitFinish(3)
    wc.emit('did-start-loading')
    for(let i=0;i<70;i++) {
        wc.emit('dom-ready'); clock.tick(400)
        wc.emit('did-start-loading'); clock.tick(500)
    }
    assert.equal(await pending,'timeout')
    assert.equal(wc.reloadCount,0)
    assert.equal(timers.size,0)
    assert.equal(wc.listenerCount('dom-ready'),0)
})

test('one refresh recovers before deadline', async () => {
    const {run,wc,clock} = fixture()
    const pending = run.waitFinish(3)
    wc.emit('did-start-loading'); wc.emit('dom-ready')
    clock.tick(500); wc.emit('did-start-loading')
    clock.tick(5000); wc.emit('dom-ready'); clock.tick(1000)
    assert.equal(await pending,undefined)
})

test('main frame error is distinguished from no-navigation timeout', async () => {
    const {run,wc,clock} = fixture()
    const pending = run.waitFinish(3)
    wc.emit('did-start-loading')
    wc.emit('did-fail-load',null,-105,'DNS failure','http://fixture.invalid',true)
    clock.tick(1000)
    assert.equal(await pending,-105)
})

test('no navigation has a bounded wait', async () => {
    const {run,clock} = fixture()
    const pending = run.waitFinish(3)
    clock.tick(3000)
    assert.equal(await pending,'timeout')
})

test('execution rejection is propagated and listeners removed', async () => {
    const {run,wc,timers} = fixture()
    wc.executeJavaScript = () => Promise.reject(new Error('context destroyed'))
    await assert.rejects(run.exec('example'), /context destroyed/)
    assert.equal(timers.size,0)
    assert.equal(wc.listenerCount('ipc-message'),0)
})

test('hung execution rejects rather than returning undefined', async () => {
    const {run,wc,clock,timers} = fixture()
    wc.executeJavaScript = () => new Promise(() => {})
    const pending = run.exec('example')
    const check = assert.rejects(pending,/EXEC_TIMEOUT/)
    clock.tick(12000)
    await check
    assert.equal(timers.size,0)
})

test('successful execution returns result', async () => {
    const {run,wc,timers} = fixture()
    wc.executeJavaScript = () => Promise.resolve('result')
    assert.equal(await run.exec('example'),'result')
    assert.equal(timers.size,0)
})

test('cancellation cleans up outstanding operations', async () => {
    const {run,wc,timers} = fixture()
    wc.executeJavaScript = () => new Promise(() => {})
    const wait = run.waitFinish(3)
    const check = assert.rejects(run.exec('example'),/EXEC_CANCELLED/)
    run.stop()
    await check
    assert.equal(await wait,'cancelled')
    assert.equal(timers.size,0)
})
