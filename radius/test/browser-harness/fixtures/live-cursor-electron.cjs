/* eslint-disable @typescript-eslint/no-require-imports -- Owned Electron integration fixture. */
/* global require, process, __dirname, setTimeout, clearTimeout */
const { app, BrowserWindow, screen, nativeImage } = require('electron')
const { execFileSync, spawn } = require('node:child_process')
const { readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const assert = require('node:assert/strict')
const { performance } = require('node:perf_hooks')
const output = process.env.RADIUS_CURSOR_OUTPUT
const radius = resolve(__dirname, '../../..')
const { probe } = require(join(output, 'probe.node'))
const { BrowserPageSession, chatTextColor, chatBubbleColor, PROFILE_COLOR_PALETTE, buildProfileFrameStyle,
  planDragInput, shouldAnimateBrowserHarnessCursorInput,
  withBrowserCursorActivity, publishBrowserCursorActivity,
  sanitizeNativeBrowserShellState, registerNativeBrowserShellHandlers, getNativeBrowserShellCursorPresentation,
  registerBrowserHarnessCursorTurn, unregisterBrowserHarnessCursorTurn, updateBrowserHarnessCursorActivity,
  updateBrowserHarnessCursorEvents,
  hideBrowserHarnessCursorForLease, NATIVE_BROWSER_SHELL_SHOW_CHANNEL, NATIVE_BROWSER_SHELL_UPDATE_CHANNEL,
  NATIVE_BROWSER_SHELL_HIDE_CHANNEL } = require(join(output, 'runtime.cjs'))
const fixture = JSON.parse(readFileSync(join(radius, 'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
const report = { passed: false, cases: [], globalInputUsed: false, versions: process.versions }
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
app.setPath('userData', join(output, 'owned-profile'))
app.on('window-all-closed', () => {})
const lease = { requestId: 'owned-test', turnId: 'owned-test-turn', token: 'fixture-only' }
let win
async function main() {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  win = new BrowserWindow({ x: display.bounds.x + 40, y: display.bounds.y + 40, width: 1100, height: 760,
    show: false, frame: false, vibrancy: 'under-window', transparent: true,
    visualEffectState: 'followWindow', backgroundColor: '#00000000',
    webPreferences: { nodeIntegration: true, contextIsolation: false, contentviewTag: true },
    browserTabSessionOptions: { maxTabs: 1 }, browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'one', tabs: [{
      id: 'one', url: 'data:text/html,' + encodeURIComponent('<body style="background:#fff;color:#222;font:20px system-ui;margin:70px"><h1>Live browser cursor</h1><p>Pointer and action tag follow the window theme.</p><button style="margin-top:40px;padding:20px">Test input</button><script>window.clicks=0;document.addEventListener("click",()=>window.clicks++)</script>'),
    }] } })
  await win.loadURL('data:text/html,<title>Owned cursor host</title>')
  // Compare against the actual chat stylesheet, including its theme variables.
  const chatCss = readFileSync(join(radius, 'src/renderer/shared/styles/browser-shell.css'), 'utf8')
  const brandCss = readFileSync(join(radius, '../packages/brand/src/css/radius.css'), 'utf8')
  await win.webContents.executeJavaScript(`{
    const style = document.createElement('style');
    style.textContent = ${JSON.stringify(chatCss + '\n' + brandCss)};
    document.head.append(style);
    document.documentElement.dataset.page = 'chat';
    const message = document.createElement('span');
    message.id = 'sent-message';
    message.style.color = 'var(--chat-user-bubble-text)';
    message.textContent = 'Sent message';
    document.body.append(message);
  }`)
  await win.webContents.executeJavaScript('void window.webContents.getAll({ adopt: true })')
  for (let i = 0; i < 200 && (!win.getBrowserTabs()[0]?.webContents || win.getBrowserTabs()[0].loading); i++) await delay(10)
  const tab = win.getBrowserTabs()[0], id = tab.webContentsHandleId
  const state = sanitizeNativeBrowserShellState({ ...fixture, shellId: 'live-cursor', revision: 1, nativeRevision: 1, nativeLayoutRevision: 1,
    activeTabId: id, sidebarWidth: 250, sidebarCollapsed: false, dark: false, chatTextColor: chatTextColor(false), tabGroups: [], tabSections: [],
    tabs: [{ ...fixture.tabs[0], tabId: id, title: 'Live cursor test', url: tab.url, active: true, pinned: false }],
    splitLayout: { slots: [{ id: 'one', root: { kind: 'leaf', id: 'cell', tabId: id } }], activeSlotId: 'one', focusedCellId: 'cell' },
    singlePaneLayout: { enabled: true, layoutRevision: 1, targetWebContentsId: id }, splitPaneToolbars: [] })
  const handle = win.getNativeWindowHandle()
  const inspect = () => JSON.parse(probe(handle, 'inspect'))
  const invoke = (channel, payload) => win.webContents.executeJavaScript(
    `require('electron').ipcRenderer.invoke(${JSON.stringify(channel)}, ${JSON.stringify(payload)})`)
  const refreshTheme = registerNativeBrowserShellHandlers({ spacesForSender: () => state.spaces,
    spaceAccentForSender: () => state.accentColor })
  assert(await invoke(NATIVE_BROWSER_SHELL_SHOW_CHANNEL, state))
  win.showInactive()
  await delay(100)
  const presentation = getNativeBrowserShellCursorPresentation(tab.webContents.id)
  assert.equal(presentation.window.id, win.id)
  const viewport = presentation.viewport
  assert(viewport)
  report.viewport = viewport
  const setViewport = () => assert(win.setBrowserTabViewports([{ webContentsHandleId: id, bounds: viewport,
    visible: true, cornerRadii: [12, 12, 12, 12] }]))
  setViewport()
  const bounds = win.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y && bounds.x + bounds.width <= display.bounds.x + display.bounds.width)
  tab.webContents.setBackgroundThrottling(false)
  writeFileSync(join(output, 'page.png'), (await tab.webContents.capturePage()).toPNG())
  const captureRegion = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`
  execFileSync('/usr/sbin/screencapture', ['-x', '-R', captureRegion, join(output, 'before.png')])
  registerBrowserHarnessCursorTurn(lease, win.webContents)
  const emit = (kind, payload) => updateBrowserHarnessCursorEvents(lease, [{ turnId: lease.turnId, kind, payload }])
  emit('tool.started', { toolName: 'browser_run', args: { title: 'Inspect page controls' } })
  assert.equal(inspect().cursorPresent, false, 'Tool text alone does not create an overlay')
  const page = new BrowserPageSession(tab.webContents)
  const readOnly = await withBrowserCursorActivity(() => {}, () => page.observe(1000),
    () => { throw new Error('No control lease for read-only fixture') })
  assert(readOnly.text.includes('Live browser cursor'), 'Read-only observation remains available without a lease')
  report.cases.push({ name: 'read-only-observation-without-control', text: readOnly.text })
  if (process.env.RADIUS_CURSOR_DRAG_LABEL_AUDIT === '1') {
    state.accentColor = '#7DAFEF'; state.revision++
    refreshTheme()
    let recorded
    if (process.env.RADIUS_CURSOR_RECORDER) {
      const recorder = spawn(process.env.RADIUS_CURSOR_RECORDER, ['--display-id', String(display.id),
        '--output-dir', join(output, 'capture'), '--duration', '28', '--fps', '100', '--codec', 'hevc'],
      { stdio: ['ignore', 'pipe', 'pipe'] })
      let log = ''
      recorder.stdout.on('data', data => { log += data }); recorder.stderr.on('data', data => { log += data })
      recorded = new Promise(resolve => {
        recorder.once('error', error => resolve({ error: String(error), log }))
        recorder.once('exit', code => resolve({ code, log }))
      })
      await delay(1500)
    }
    try {
      await require('./live-cursor-drag-label.cjs')({ win, tab, page, handle, inspect, probe, emit,
        lease, state, viewport, output, report, runtime: require(join(output, 'runtime.cjs')) })
    } finally {
      // Keep the app and display alive until ScreenCaptureKit flushes the movie.
      if (recorded) {
        const recording = await recorded
        writeFileSync(join(output, 'capture.log'), recording.log)
        assert.equal(recording.code, 0, recording.error || recording.log)
      }
    }
    assert.equal(win.isFocused(), false)
    assert.notEqual(inspect().foregroundPID, process.pid)
    report.passed = true
    return
  }
  const runInput = run => withBrowserCursorActivity((targetId, activity) => updateBrowserHarnessCursorActivity(lease, targetId, activity), run,
    undefined, shouldAnimateBrowserHarnessCursorInput)
  if (process.env.RADIUS_CHAT_THEME_ONLY !== '1') {
  await tab.webContents.executeJavaScript(`window.inputEvents = []; for (const type of ['mousemove', 'mousedown', 'mouseup', 'wheel'])
    document.addEventListener(type, event => window.inputEvents.push({ type, x: event.clientX, y: event.clientY }))`)
  for (const color of ['#7DAFEF', '#E8590C']) {
    state.accentColor = color; state.revision++
    refreshTheme()
    const fill = chatBubbleColor(color, state.dark, state.privateWindow)
    if (inspect().cursorPresent) assert.equal(inspect().accent, fill, 'Theme changes repaint without another browser action')
    let inFlight, arrivalMs
    await withBrowserCursorActivity((targetId, activity) => updateBrowserHarnessCursorActivity(lease, targetId, activity, 'Inspect page controls'), async () => {
      publishBrowserCursorActivity(tab.webContents.id, { action: 'read' })
      await page.dispatchMouseMove({ x: 80, y: 240 })
      const eventsBefore = await tab.webContents.executeJavaScript('window.inputEvents.length')
      const startedAt = performance.now()
      const move = page.dispatchMouseMove({ x: 340, y: 280 })
      await delay(100)
      inFlight = inspect()
      assert(inFlight.animating, `The native pointer travels while browser input waits: ${JSON.stringify({ inFlight,
        animate: shouldAnimateBrowserHarnessCursorInput(tab.webContents.id),
        animationSettings: require('electron').systemPreferences.getAnimationSettings() })}`)
      assert(inFlight.points.at(-1).t > 500, 'Native bridge accepts the full Cua trajectory')
      assert.equal(await tab.webContents.executeJavaScript('window.inputEvents.length'), eventsBefore, 'No page input before native arrival')
      assert.equal(inFlight.pressed, false, 'Travel does not show a premature button press')
      emit('tool.started', { toolName: 'browser_run', args: { title: 'Follow cursor motion' } })
      refreshTheme()
      assert.equal(inspect().motionStartedAt, inFlight.motionStartedAt, 'Labels and themes do not restart native travel')
      assert.equal(inspect().motionId, inFlight.motionId)
      await move
      arrivalMs = performance.now() - startedAt
      assert(arrivalMs >= inFlight.points.at(-1).t - 30 && arrivalMs < 1450, `Native arrival, not fallback timeout: ${arrivalMs}`)
      assert.equal(inspect().animating, false)
      assert.equal(await tab.webContents.executeJavaScript('window.inputEvents.length'), eventsBefore + 1)
      emit('tool.started', { toolName: 'browser_run', args: { title: 'Inspect page controls' } })
      await page.dispatchMouseClick({ x: 340, y: 280 })
      await page.axSnapshot()
    })
    // Repeated native viewport synchronization must preserve the overlay plane.
    for (let i = 0; i < 6; i++) setViewport()
    const observed = inspect()
    assert(observed.cursorPresent && observed.clickThrough)
    assert.equal(observed.accent, fill)
    assert.equal(observed.label, 'Inspect page controls')
    const path = join(output, `cursor-${color.slice(1)}.png`)
    execFileSync('/usr/sbin/screencapture', ['-x', '-R', captureRegion, path])
    const capture = nativeImage.createFromPath(path)
    const size = capture.getSize(), scale = size.width / bounds.width, bitmap = capture.toBitmap()
    const rgb = [parseInt(fill.slice(1, 3), 16), parseInt(fill.slice(3, 5), 16), parseInt(fill.slice(5), 16)]
    const countColor = (x, y, w, h) => {
      let count = 0
      for (let py = Math.floor(y * scale); py < Math.ceil((y + h) * scale); py++) {
        for (let px = Math.floor(x * scale); px < Math.ceil((x + w) * scale); px++) {
          const at = (py * size.width + px) * 4
          if (Math.abs(bitmap[at] - rgb[2]) < 6 && Math.abs(bitmap[at + 1] - rgb[1]) < 6 && Math.abs(bitmap[at + 2] - rgb[0]) < 6) count++
        }
      }
      return count
    }
    const pointerPixels = countColor(viewport.x + 336, viewport.y + 276, 30, 30)
    const tagPixels = countColor(viewport.x + 354, viewport.y + 306, 145, 22)
    // A cursor over a blank native backing is not a passing layering test.
    // Require the actual page heading to be painted in the window capture.
    let pageTextPixels = 0
    for (let py = Math.floor((viewport.y + 70) * scale); py < (viewport.y + 115) * scale; py++) {
      for (let px = Math.floor((viewport.x + 70) * scale); px < (viewport.x + 470) * scale; px++) {
        const at = (py * size.width + px) * 4
        if (bitmap[at] < 65 && bitmap[at + 1] < 65 && bitmap[at + 2] < 65) pageTextPixels++
      }
    }
    assert(pageTextPixels > 1000, `Webpage must remain visibly painted below the cursor: ${pageTextPixels}`)
    assert(pointerPixels > 30, `Pointer must visibly match ${color}: ${pointerPixels}`)
    assert(tagPixels > 200, `Action tag must visibly match ${color}: ${tagPixels}`)
    const beforeClicks = await tab.webContents.executeJavaScript('window.clicks')
    probe(handle, 'click')
    await delay(80)
    assert.equal(await tab.webContents.executeJavaScript('window.clicks'), beforeClicks + 1, 'Native pointer must not intercept page input')
    report.cases.push({ color, fill, pointerPixels, tagPixels, pageTextPixels, screenshot: path,
      travelDurationMs: inFlight.points.at(-1).t, arrivalMs, playbackClockPreserved: true, ...observed })
  }
  await tab.webContents.executeJavaScript('window.inputEvents = []')
  probe(handle, 'trace-start')
  const dragStartedAt = performance.now()
  const drag = runInput(() => page.dispatchDrag({ path: [{ x: 700, y: 500 }, { x: 100, y: 100 }, { x: 300, y: 200 }, { x: 340, y: 280 }] }))
  await delay(100)
  const dragFlight = inspect()
  assert(dragFlight.animating)
  assert.equal(await tab.webContents.executeJavaScript('window.inputEvents.length'), 0, 'Drag waits before moving or pressing at its start')
  await drag
  const dragMs = performance.now() - dragStartedAt
  const dragPath = [{ x: 700, y: 500 }, { x: 100, y: 100 }, { x: 300, y: 200 }, { x: 340, y: 280 }]
  const heldDuration = dragPath.slice(1).reduce((ms, point, i) => ms + planDragInput(dragPath[i], point).at(-1).t, 0)
  assert(dragMs >= heldDuration, 'Drag input is paced even when every CDP dispatch is fast')
  // Slow input delivery intentionally stretches the clock. Verify actual
  // native tracking rather than assuming a fixed CDP overhead budget.
  const heldFrames = JSON.parse(probe(handle, 'trace-read')).filter(frame => frame.pressed)
  assert(heldFrames.length > 4 && heldFrames.every(frame => frame.duration === 0 || frame.elapsed >= frame.duration),
    'Held input tracks immediately, without a second native travel animation')
  assert.equal(inspect().animating, false)
  assert.equal(inspect().points.length, 1)
  assert.equal(inspect().pressed, false)
  report.cases.push({ name: 'drag-arrival-and-immediate-tracking', dragMs, travelDurationMs: dragFlight.points.at(-1).t })

  // Cancellation stops held input and production cleanup releases the button.
  await runInput(() => page.dispatchMouseMove({ x: 100, y: 100 }))
  await runInput(() => page.dispatchMouseButton({ x: 100, y: 100, type: 'mousePressed' }))
  await tab.webContents.executeJavaScript('window.inputEvents = []')
  let revoked = false
  const cancelled = withBrowserCursorActivity((targetId, activity) => updateBrowserHarnessCursorActivity(lease, targetId, activity),
    () => page.dispatchMouseMove({ x: 760, y: 620 }, undefined, 'left'),
    () => { if (revoked) throw new Error('Fixture control revoked') }, shouldAnimateBrowserHarnessCursorInput)
  const rejected = assert.rejects(cancelled, /Fixture control revoked/)
  await delay(100)
  revoked = true
  await rejected
  const stopped = await tab.webContents.executeJavaScript('window.inputEvents.slice()')
  assert(stopped.length > 1 && stopped.at(-1).x < 760)
  assert.equal(stopped.at(-1).type, 'mouseup')
  assert.deepEqual({x:stopped.at(-1).x,y:stopped.at(-1).y}, {x:stopped.at(-2).x,y:stopped.at(-2).y})
  assert.equal(inspect().pressed, false)
  await delay(60)
  assert.equal(await tab.webContents.executeJavaScript('window.inputEvents.length'), stopped.length)
  report.cases.push({ name: 'cancelled-drag-stops-input', eventsBeforeCancellation: stopped.length, finalPoint: stopped.at(-1) })

  const hiddenMove = runInput(() => page.dispatchMouseMove({ x: 700, y: 500 }))
  await delay(100)
  assert(inspect().animating)
  let hideEvent = false
  win.once('hide', () => { hideEvent = true })
  win.hide()
  const hiddenAt = performance.now()
  report.hiddenImmediately = { hideEvent, visible: win.isVisible(), cursorPresent: inspect().cursorPresent,
    viewport: getNativeBrowserShellCursorPresentation(tab.webContents.id)?.viewport }
  await hiddenMove
  report.hiddenAfterWait = { hideEvent, visible: win.isVisible(), cursorPresent: inspect().cursorPresent, elapsed: performance.now() - hiddenAt }
  assert(performance.now() - hiddenAt < 300, 'Hiding the window releases pending arrival')
  assert.equal(inspect().cursorPresent, false)
  await runInput(() => page.dispatchMouseClick({ x: 340, y: 280 }))
  win.showInactive()
  win.setBounds(bounds)
  report.cases.push({ name: 'hidden-window-fallback', delayMs: performance.now() - hiddenAt })
  emit('tool.started', { toolName: 'browser_run', args: { title: 'Rename task to Share the recording' } })
  emit('tool.completed', { toolName: 'browser_run', label: 'Renamed task' })
  emit('tool.started', { toolName: 'tab.checkpoint', label: 'Checkpoint receipt' })
  emit('tool.completed', { toolName: 'tab.checkpoint' })
  await delay(120)
  assert.equal(inspect().label, 'Rename task to Share the recording', 'Tool completion and receipts retain the description')
  emit('tool.started', { toolName: 'browser_run', args: { title: 'Check completed tasks' } })
  updateBrowserHarnessCursorActivity(lease, tab.webContents.id, { action: 'read' }, 'Stale tool title')
  assert.equal(inspect().label, 'Check completed tasks')
  const beforeAssistant = inspect()
  emit('message.started', { role: 'assistant' })
  emit('message.delta', { role: 'assistant', text: 'The task has been renamed.' })
  updateBrowserHarnessCursorActivity(lease, tab.webContents.id, { action: 'read' }, 'Stale tool title')
  assert.equal(inspect().label, 'Check completed tasks', 'Assistant text retains the last task description')
  assert.equal(inspect().motionStartedAt, beforeAssistant.motionStartedAt)
  emit('tool.started', { toolName: 'browser_run', args: { title: 'Verify active tasks' } })
  assert.equal(inspect().label, 'Verify active tasks', 'The next task replaces the retained description')
  assert.equal(inspect().accent, chatBubbleColor(state.accentColor, state.dark, state.privateWindow))
  report.cases.push({ name: 'canonical-label-lifecycle', ...inspect() })
  } else {
    emit('tool.started', { toolName: 'browser_run', args: { title: 'Verify active tasks' } })
    await runInput(() => page.dispatchMouseMove({ x: 340, y: 280 }))
  }
  // Put a real CSS chat bubble next to the native pointer, so the same capture
  // shows both renderers. Compare the composited CSS color, including private
  // chat's translucent bubble, instead of repeating the native mixing formula.
  await tab.webContents.executeJavaScript(`{
    const style = document.createElement('style');
    style.textContent = ${JSON.stringify(chatCss + '\n' + brandCss)};
    document.head.append(style);
    document.documentElement.dataset.page = 'chat';
    document.body.style.cssText = 'margin:0;background:var(--chat-canvas);color:var(--chat-user-bubble-text)';
    document.body.innerHTML = '<h1 style="position:absolute;left:70px;top:70px;font:24px system-ui">Sent message and agent pointer</h1><p id="theme-name" style="position:absolute;left:70px;top:115px;font:14px system-ui"></p><div id="sent-message" style="position:absolute;left:510px;top:285px;border-radius:10px;padding:14px 18px;background:var(--chat-user-bubble-bg);color:var(--chat-user-bubble-text);font-size:11px">Verify active tasks</div>';
  }`)
  for (const mode of ['light', 'dark', 'private']) for (const profile of PROFILE_COLOR_PALETTE) {
    const dark = mode !== 'light'
    const chat = await tab.webContents.executeJavaScript(`{
      document.documentElement.classList.toggle('dark', ${dark});
      document.documentElement.dataset.privateBrowsing = ${JSON.stringify(String(mode === 'private'))};
      for (const [key, value] of Object.entries(${JSON.stringify(buildProfileFrameStyle(profile.hex, ''))}))
        document.documentElement.style.setProperty(key, value);
      document.getElementById('theme-name').textContent = ${JSON.stringify(`${profile.label} · ${mode}`)};
      const style = getComputedStyle(document.getElementById('sent-message'));
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d');
      context.fillStyle = getComputedStyle(document.body).backgroundColor; context.fillRect(0, 0, 1, 1);
      context.fillStyle = style.backgroundColor; context.fillRect(0, 0, 1, 1);
      ({ color: style.color, family: style.fontFamily, weight: style.fontWeight,
        fill: Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3) });
    }`)
    state.dark = dark; state.revision++
    state.privateWindow = mode === 'private'
    state.accentColor = profile.hex
    state.chatTextColor = chatTextColor(dark, mode === 'private')
    const before = inspect()
    assert(await invoke(NATIVE_BROWSER_SHELL_UPDATE_CHANNEL, state))
    const observed = inspect()
    const chatHex = '#' + chat.color.match(/\d+/g).slice(0, 3).map(value => Number(value).toString(16).padStart(2, '0')).join('').toUpperCase()
    assert.equal(observed.textColor, chatHex, `${mode}: label follows sent-message foreground`)
    assert.equal(chat.family, 'system-ui')
    assert.equal(chat.weight, '400')
    assert.equal(observed.fontSize, 11)
    assert.equal(observed.regularSystemFont, true)
    assert.equal(observed.motionStartedAt, before.motionStartedAt)
    const nativeFill = observed.accent.slice(1).match(/../g).map(value => parseInt(value, 16))
    assert(nativeFill.every((value, i) => Math.abs(value - chat.fill[i]) <= 1),
      `${profile.id}/${mode}: native fill ${observed.accent} matches composited chat CSS ${chat.fill}`)
    const screenshot = join(output, `theme-${profile.id}-${mode}.png`)
    await tab.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    const dominantFill = (capture, x, y, w, h) => {
      const size = capture.getSize(), scale = size.width / bounds.width, bitmap = capture.toBitmap()
      const colors = new Map()
      for (let py = Math.floor((viewport.y + y) * scale); py < (viewport.y + y + h) * scale; py++) {
        for (let px = Math.floor((viewport.x + x) * scale); px < (viewport.x + x + w) * scale; px++) {
          const at = (py * size.width + px) * 4
          const key = [bitmap[at + 2], bitmap[at + 1], bitmap[at]].join(',')
          colors.set(key, (colors.get(key) ?? 0) + 1)
        }
      }
      return [...colors].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number)
    }
    let labelPixels, bubblePixels, painted = false
    // WindowServer can return an unpainted frame just after hide/show. Equal
    // black samples are not evidence of matching UI: require the expected fill.
    for (let attempt = 0; attempt < 10; attempt++) {
      execFileSync('/usr/sbin/screencapture', ['-x', '-o', '-l', String(observed.windowID), screenshot])
      const capture = nativeImage.createFromPath(screenshot)
      labelPixels = dominantFill(capture, 358, 310, 96, 14)
      bubblePixels = dominantFill(capture, 518, 290, 110, 30)
      painted = labelPixels.every((value, i) => Math.abs(value - nativeFill[i]) < 6
        && Math.abs(value - bubblePixels[i]) <= 2)
      if (painted) break
      await delay(50)
    }
    assert(painted,
      `${profile.id}/${mode}: native label ${labelPixels} and CSS bubble ${bubblePixels} match in the screen capture`)
    report.cases.push({ name: `sent-message-theme-${profile.id}-${mode}`, chat, screenshot, labelPixels, bubblePixels, ...observed })
  }
  if (process.env.RADIUS_CHAT_THEME_ONLY === '1') {
    assert.equal(win.isFocused(), false)
    report.passed = true
    return
  }
  probe(handle, 'reduce-motion')
  const reducedAt = performance.now()
  await runInput(async () => {
    await page.dispatchMouseMove({ x: 100, y: 100 })
    await page.dispatchMouseMove({ x: 760, y: 620 })
  })
  assert(performance.now() - reducedAt < 300, 'Reduced Motion acknowledges without waiting for Cua travel')
  assert.equal(inspect().reducedMotion, true)
  assert.equal(inspect().animating, false)
  assert.equal(inspect().points.length, 1)
  report.cases.push({ name: 'reduced-motion-arrival', durationMs: performance.now() - reducedAt })
  await tab.webContents.executeJavaScript('window.inputEvents = []')
  const reducedDragAt = performance.now()
  await runInput(() => page.dispatchDrag({ path: [{ x: 100, y: 100 }, { x: 760, y: 620 }] }))
  const reducedEvents = await tab.webContents.executeJavaScript('window.inputEvents.slice()')
  assert.equal(reducedEvents.length, 4, 'Reduced Motion sends only the original move, press, move and release')
  assert(performance.now() - reducedDragAt < 300, 'Reduced Motion bypasses held-input pacing too')
  assert.equal(inspect().pressed, false)
  report.cases.push({ name: 'reduced-motion-drag', durationMs: performance.now() - reducedDragAt, events: reducedEvents })
  state.browserContentHidden = true; state.revision++
  assert(await invoke(NATIVE_BROWSER_SHELL_UPDATE_CHANNEL, state))
  assert.equal(inspect().cursorPresent, false)
  state.browserContentHidden = false; state.revision++
  assert(await invoke(NATIVE_BROWSER_SHELL_UPDATE_CHANNEL, state))
  assert.equal(inspect().cursorPresent, true)
  hideBrowserHarnessCursorForLease(lease)
  assert.equal(inspect().cursorPresent, false)
  updateBrowserHarnessCursorActivity(lease, tab.webContents.id, { action: 'read' }, 'Reading page')
  assert.equal(inspect().cursorPresent, true)
  unregisterBrowserHarnessCursorTurn(lease)
  assert.equal(inspect().cursorPresent, false)
  emit('tool.started', { toolName: 'browser_run', args: { title: 'Late description' } })
  emit('message.delta', { role: 'assistant', text: 'Late text' })
  updateBrowserHarnessCursorActivity(lease, tab.webContents.id, { action: 'read' })
  assert.equal(inspect().cursorPresent, false, 'Ended turns cannot resurrect the overlay')
  assert.notEqual(inspect().foregroundPID, process.pid, 'Fixture must never take foreground focus')
  assert.equal(win.isFocused(), false)
  assert(await invoke(NATIVE_BROWSER_SHELL_HIDE_CHANNEL, state.shellId))
  report.passed = true
}
const timer = setTimeout(() => finish(new Error('Cursor fixture timed out')), 35_000)
function finish(error) {
  clearTimeout(timer)
  if (error) report.error = error.stack || String(error)
  unregisterBrowserHarnessCursorTurn(lease)
  if (win && !win.isDestroyed()) win.destroy()
  writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
}
app.whenReady().then(main).then(() => finish(), finish)
