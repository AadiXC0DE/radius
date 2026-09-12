// Run with the exact candidate Electron, not Node. Uses only disposable data.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'radius-save-lifecycle-')))
app.commandLine.appendSwitch('use-mock-keychain')
const bridge = require('../../native/macos-password-save-prompt/build/Release/password_save_prompt_bridge.node')
const payload = JSON.stringify({
  origin: 'https://example.test', host: 'example.test', username: 'disposable-test',
  isUpdate: false, overlayRect: { x: 0, y: 0, width: 640, height: 420 },
  appearance: 'light',
})
const windows = new Set()
const results = []
const deadline = setTimeout(() => {
  console.error('NATIVE_SAVE_TIMEOUT')
  app.exit(2)
}, 45000)

async function until(predicate, label) {
  for (let n = 0; n < 100; n++) {
    if (predicate()) return
    await delay(25)
  }
  throw new Error(`Timed out: ${label}`)
}

async function createWindow(title) {
  const win = new BrowserWindow({ title, width: 640, height: 460, show: false })
  windows.add(win)
  win.on('closed', () => windows.delete(win))
  await win.loadURL('data:text/html,<title>Password lifecycle fixture</title><p>Disposable native prompt test</p>')
  return win
}

async function focus(win) {
  if (process.platform === 'darwin') app.show()
  if (win.isMinimized()) win.restore()
  win.show()
  app.focus({ steal: true })
  win.focus()
  await until(() => win.isFocused() && win.isVisible(), 'owner focus')
  await delay(150)
}

function show(win, id) {
  const calls = []
  const shown = bridge.showPasswordSavePrompt(id, win.getNativeWindowHandle(), payload,
    decision => calls.push(decision))
  return { shown, calls }
}

async function dismissCase(name, action) {
  const win = await createWindow(name)
  await focus(win)
  const id = `native-save-${name}`
  const { shown, calls } = show(win, id)
  assert.equal(shown, true, `${name}: foreground positive show control`)
  await delay(100)
  assert.deepEqual(calls, [], `${name}: show must not resolve itself`)
  await action(win)
  await until(() => calls.length > 0, `${name}: native dismiss callback`)
  assert.deepEqual(calls, ['dismiss'])
  assert.equal(bridge.hidePasswordSavePrompt(id), false, 'native session disposed')
  if (!win.isDestroyed()) {
    await focus(win)
    await delay(100)
    assert.equal(bridge.hidePasswordSavePrompt(id), false, 'no resurrection')
    win.destroy()
  }
  await delay(50)
  assert.deepEqual(calls, ['dismiss'], `${name}: exactly one terminal result`)
  results.push({ name, pass: true })
}

app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  console.log('NATIVE_SAVE_IDENTITY', JSON.stringify({ execPath: process.execPath, versions: process.versions }))
  const other = await createWindow('Other owner')
  await dismissCase('window-switch', async () => { await focus(other) })
  await dismissCase('window-hide', async win => { win.hide() })
  await dismissCase('window-minimize', async win => { win.minimize() })
  await dismissCase('window-close', async win => { win.destroy() })
  if (process.platform === 'darwin') {
    await dismissCase('app-background', async () => { app.hide() })
  }

  const late = await createWindow('Late owner')
  await focus(late)
  await focus(other)
  const background = show(late, 'native-save-late')
  assert.equal(background.shown, false, 'already-backgrounded owner cannot show')
  assert.deepEqual(background.calls, [])
  assert.equal(bridge.hidePasswordSavePrompt('native-save-late'), false)
  results.push({ name: 'late-background-show', pass: true })

  await focus(late)
  const replaced = show(late, 'native-save-replace')
  const replacement = show(late, 'native-save-replace')
  assert.equal(replaced.shown, true)
  assert.equal(replacement.shown, true)
  await until(() => replaced.calls.length === 1, 'replacement disposes prior session')
  assert.deepEqual(replaced.calls, ['dismiss'])
  assert.deepEqual(replacement.calls, [])
  assert.equal(bridge.hidePasswordSavePrompt('native-save-replace'), true)
  await until(() => replacement.calls.length === 1, 'explicit dismiss')
  assert.deepEqual(replacement.calls, ['dismiss'])
  await delay(100)
  assert.deepEqual(replaced.calls, ['dismiss'])
  results.push({ name: 'replacement-and-explicit-dismiss', pass: true })

  console.log('NATIVE_SAVE_RESULTS', JSON.stringify(results))
  clearTimeout(deadline)
  for (const win of windows) win.destroy()
  app.quit()
}).catch(error => {
  console.error(error)
  app.exit(1)
})
