import { app, BrowserWindow } from 'electron'
import assert from 'node:assert/strict'
import console from 'node:console'
import process from 'node:process'
import { clearTimeout, setTimeout } from 'node:timers'

app.setPath('userData', process.argv[3])
const timeout = setTimeout(() => app.exit(1), 30000)
app.whenReady().then(async () => {
  app.dock?.hide()
  const window = new BrowserWindow({
    show: false, width: 900, height: 700,
    webPreferences: { backgroundThrottling: false, offscreen: true },
  })
  await window.loadURL(process.argv[2])
  window.webContents.debugger.attach('1.3')
  const results = []
  for (const reduced of [false, true]) {
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }],
    })
    for (const confirmAt of [40, 100]) {
      const result = await window.webContents.executeJavaScript(`window.runFirstSubmitMotion(${confirmAt})`)
      results.push(result)
      assert.equal(result.reduced, reduced)
      assert.deepEqual(result.timings, reduced ? [] : [{ duration: 80, delay: 0 }],
        'Exactly one immediate 80ms entrance; none with reduced motion')
      assert.ok(result.sameRow && result.sameBubble, 'Acceptance must preserve the mounted message')
      assert.ok(result.sameAnimations, 'Start-screen cleanup must not restart the message entrance')
      for (const stage of ['before', 'afterConfirmation', 'afterCleanup', 'settled', 'final']) {
        assert.deepEqual(result[stage].transforms, ['none', 'none'], 'No compounded lift or scaled text')
        assert.equal(result[stage].top, result.before.top, 'The message must not jump')
      }
      assert.equal(result.afterConfirmation.opacity, result.before.opacity)
      assert.equal(result.afterCleanup.opacity, result.before.opacity)
      assert.equal(result.settled.opacity, 1)
      assert.equal(result.final.opacity, 1)
    }
  }
  clearTimeout(timeout)
  process.stdout.write(`FIRST_SUBMIT_MOTION=${JSON.stringify(results)}\n`, () => app.exit(0))
}).catch((error) => {
  console.error(error)
  app.exit(1)
})
