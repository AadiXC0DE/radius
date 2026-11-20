import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, realpath, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { RadiusProcess, makeFixture, json, until, sleep, repoRoot, buildFingerprint } from '../lib/isolated-restore-radius-app.mjs'
import { createCaptureDirectory, stopOwnedRecorder } from '../lib/restore-capture-process.mjs'

const enabled = process.env.RADIUS_EMPTY_PROJECT_RESTORE_E2E === '1'
const page = title => 'data:text/html;charset=utf-8,' + encodeURIComponent(`<title>${title}</title><h1>${title}</h1><p>Isolated W07 restore fixture.</p>`)
const scenarios = [
  { name: 'one-tab-one-folder', tabs: 1, folders: 1 },
  { name: 'two-tabs-live-group', tabs: 2, folders: 1 },
  { name: 'ten-tabs-two-folders-pinned-collapsed', tabs: 10, folders: 2, pinned: true, collapsed: true, deleteFolder: true },
  { name: 'hundred-tabs-three-folders', tabs: 100, folders: 3, pinned: true },
  { name: 'fallback-ten-tabs-two-folders', tabs: 10, folders: 2, pinned: true, stableHost: false },
]

function canonical(s) {
  const ids = new Map(s.native.states.map(tab => [tab.id, tab.browserTabId]))
  assert.equal(new Set(ids.values()).size, s.native.ids.length)
  assert([...ids.values()].every(id => Number.isSafeInteger(id) && id > 0))
  const groupByTab = new Map(s.groups.flatMap(group => group.tabIds.map(id => [id, group.id])))
  const layout = structuredClone(s.native.layout)
  const normalize = node => {
    if (node.kind === 'leaf') node.tabId = ids.get(node.tabId)
    else node.children.forEach(normalize)
  }
  layout.slots.forEach(slot => normalize(slot.root))
  return {
    tabs: s.native.states.map(tab => ({ id: ids.get(tab.id), url: tab.url, pinned: tab.pinned === true, group: groupByTab.get(tab.id) ?? null })),
    groups: s.groups.map(group => ({
      id: group.id, savedGroupId: group.savedGroupId ?? null, name: group.name,
      kind: group.kind ?? 'user', projectId: group.projectId ?? null,
      collapsed: group.collapsed, pinned: group.pinned === true, color: group.color,
      createdAt: group.createdAt, members: group.tabIds.map(id => ids.get(id)),
    })),
    activeTabId: ids.get(s.native.activeTabId), layout,
  }
}

async function seed(app, windowId, scenario) {
  await app.renderer(windowId, `window.__browserShellBenchmark.openTabSet(${JSON.stringify({ activeUrl: page('W07 Start'), forceNewActive: false })})`)
  if (scenario.tabs > 1) {
    const { profile } = await app.renderer(windowId, 'window.browserShell.profiles.getCurrentProfile()')
    const created = await app.main(`return e.BrowserWindow.fromId(${windowId}).createBrowserTabs({count:${scenario.tabs - 1},active:false,activeIndex:-1,highlighted:false,lazyBrowserTabs:true,url:'about:blank#w07-background',partition:${JSON.stringify(profile.partition)},resultMode:'webContentsHandleIds',cause:{source:'radius',label:'test.empty-project-restore.seed'}})`)
    assert.equal(created.length, scenario.tabs - 1)
  }
  const initial = await until('native and renderer tab cardinality', async () => {
    const s = await snapshot(app, windowId)
    return s.tabs.length === scenario.tabs && s.native.ids.length === scenario.tabs ? s : null
  })
  if (scenario.tabs > 1) {
    const members = initial.tabs.slice(1, Math.min(scenario.tabs, 4)).map(tab => tab.tabId)
    const groupId = await app.renderer(windowId, `window.__browserShellBenchmark.createGroupWithTab(${members[0]},${JSON.stringify({name:'Live Research', collapsed:Boolean(scenario.collapsed)})})`)
    for (const id of members.slice(1)) await app.renderer(windowId, `window.__browserShellBenchmark.addTabToGroup(${id},${JSON.stringify(groupId)})`)
  }
  if (scenario.pinned) await app.renderer(windowId, `window.webContents.setTabPinned(${initial.tabs[0].tabId},true)`)
  for (let i = 0; i < scenario.folders; i++) {
    const projectPath = join(app.runDir, `Fixture Project ${i + 1}`)
    await mkdir(projectPath)
    const opened = await app.renderer(windowId, `window.__browserShellBenchmark.openTabSet({activeUrl:'radius://chat/',forceNewActive:true})`)
    const tabId = opened.activeTabId
    await app.renderer(windowId, `window.__browserShellBenchmark.attachProjectToNewtab(${JSON.stringify({ browserTabId: tabId, projectPath, projectLabel: `W07 Empty Project ${i + 1}` })})`)
    await until('real project attachment', async () => (await snapshot(app, windowId)).groups.some(g=>g.kind==='project-chat'&&g.tabIds.includes(tabId)))
    await app.renderer(windowId, `window.__browserShellBenchmark.closeTabs([${tabId}])`)
  }
  const selected = scenario.tabs > 4 ? initial.tabs.at(-1).tabId : initial.tabs[0].tabId
  await app.renderer(windowId, `window.__browserShellBenchmark.focusTab(${selected},{settleMs:80})`)
  return until('empty folders and complete native projection', async () => {
    const s = await snapshot(app, windowId)
    return s.groups.filter(g=>g.kind==='project-chat'&&g.tabIds.length===0).length === scenario.folders
      && s.tabs.length === scenario.tabs && s.native.activeTabId === selected ? s : null
  })
}

async function snapshot(app, windowId) {
  return app.renderer(windowId, `(()=>{const b=window.__browserShellBenchmark;const n=window.webContents.getCurrentWindowSnapshot();return {
    native:{ids:n.ids,states:n.states,groups:n.groups,activeTabId:n.activeTabId,layout:n.layout,revision:n.revision,validation:n.validation},
    tabs:b.snapshot(),groups:b.tabGroups(),parity:b.workspaceModelParity(),diagnostics:b.diagnostics(),
  }})()`)
}

async function quit(app) {
  await app.main('setTimeout(()=>e.app.quit(),100);return true')
  await app.waitForCleanExit()
}

async function presentOnLeasedDisplay(app, windowId) {
  const displayId = Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)
  assert(displayId > 0, 'Video requires the pooled virtual-display wrapper')
  const observation = JSON.parse(execFileSync(join(repoRoot, '.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run'), ['--inspect-display', String(displayId)], { encoding: 'utf8' }))
  const display = await app.main(`return e.screen.getAllDisplays().find(d=>d.id===${displayId})`)
  assert(display, 'Leased display is absent in the exact Electron process')
  assert.deepEqual(display.bounds, observation.bounds, 'Fresh AppKit/Quartz and Electron geometry must agree')
  const bounds = { x: display.bounds.x + 40, y: display.bounds.y + 40, width: 1280, height: 840 }
  assert(bounds.x + bounds.width <= display.bounds.x + display.bounds.width)
  assert(bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  await json(join(app.runDir, `display-${app.generation}.json`), { observation, display, bounds })
  const actual = await app.main(`const w=e.BrowserWindow.fromId(${windowId});w.setBounds(${JSON.stringify(bounds)});return w.getBounds()`)
  assert.deepEqual(actual, bounds, 'Target must be positioned before it is shown')
  await app.main(`e.BrowserWindow.fromId(${windowId}).showInactive();return true`)
  await json(join(app.runDir, 'running.json'), { pid: app.child.pid, display, bounds })
}

async function startCapture(app, windowId) {
  const root = process.env.RADIUS_RESTORE_CAPTURE_DIR
  if (!root) return null
  const output = await createCaptureDirectory(root, app.runDir, app.generation)
  assert(process.env.RADIUS_RESTORE_CAPTURE_EXEC, 'Provide a reviewed leased-display capture adapter')
  await presentOnLeasedDisplay(app, windowId)
  const log = createWriteStream(join(output, 'recorder.log'))
  const child = spawn(process.env.RADIUS_RESTORE_CAPTURE_EXEC, [app.runDir, output], { stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false })
  const stopped = new Promise(resolveStop => child.once('close', (code, signal) => log.end(()=>resolveStop({ code, signal }))))
  let stopPromise
  const stop = () => stopPromise ??= (async () => {
    const result = await stopOwnedRecorder({ child, stopped, stopFile: join(output, 'stop') })
    assert.deepEqual(result, { code: 0, signal: null })
    const manifest = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8'))
    assert.equal(manifest.valid, true, JSON.stringify(manifest.failureReasons))
  })()
  try {
    await until('capture ready', async () => {
      if (child.exitCode !== null || child.signalCode !== null) throw Object.assign(new Error('Recorder exited before ready'), { fatal: true })
      return await readFile(join(output, 'ready'), 'utf8')
    }, 10_000)
    await sleep(2500)
    return stop
  } catch (error) {
    try { await stop() } catch { /* Preserve the startup failure after bounded owned cleanup. */ }
    throw error
  }
}

async function demonstrateLiveWindow(app, windowId) {
  const tabs = (await snapshot(app, windowId)).tabs
  if (tabs.length > 1) {
    await app.renderer(windowId, `window.__browserShellBenchmark.focusTab(${tabs.at(-1).tabId},{settleMs:80})`)
    await sleep(1200)
    await app.renderer(windowId, `window.__browserShellBenchmark.focusTab(${tabs.find(tab=>tab.active).tabId},{settleMs:80})`)
  }
  await sleep(1800)
}

async function deleteFolderThroughNativeCommand(app, windowId, groupId) {
  const { geometry } = await app.renderer(windowId, 'window.__browserShellBenchmark.nativeWindowDiagnosticsForTest()')
  assert(geometry?.shellId, 'Use the actual native shell command owner')
  const commandId = randomUUID()
  await app.renderer(windowId, `window.addEventListener('browser-shell:native-command-result',event=>{if(event.detail.commandId===${JSON.stringify(commandId)})window.__w07DeleteResult=event.detail});true`)
  const intent = { protocolVersion: geometry.protocolVersion, shellId: geometry.shellId, commandId,
    sourceRevision: 0, sourceNativeRevision: 0, sourceNativeLayoutRevision: 0,
    action: 'group-command', command: 'close-group', groupId }
  await app.main(`e.BrowserWindow.fromId(${windowId}).webContents.send('native-browser-shell:intent',${JSON.stringify(intent)});return true`)
  const result = await until('real native group-close command completion', () => app.renderer(windowId, 'window.__w07DeleteResult'))
  assert.equal(result.status, 'accepted', JSON.stringify(result))
  await until('deleted project folder removed', async () => !(await snapshot(app, windowId)).groups.some(g=>g.id===groupId))
  // Real selection events cause ordinary native snapshot folds after deletion.
  await demonstrateLiveWindow(app, windowId)
  const after = await snapshot(app, windowId)
  assert(!after.groups.some(g=>g.id===groupId), 'Steady-state native events must not resurrect the deleted sidecar')
  return after
}

for (const scenario of scenarios.filter(s => !process.env.RADIUS_RESTORE_CASE || s.name === process.env.RADIUS_RESTORE_CASE)) test(`full Radius empty-project restore: ${scenario.name}`, {
  skip: !enabled && 'Set RADIUS_EMPTY_PROJECT_RESTORE_E2E=1 with built Radius and exact .41',
  timeout: 180_000,
}, async t => {
  const base = process.env.RADIUS_GROUP_RESTORE_E2E_DIR || join(repoRoot, 'tmp/group-restore-e2e')
  await mkdir(base, { recursive: true })
  const runDir = await mkdtemp(join(base, `empty-project-${scenario.name}-`))
  t.diagnostic(`Retained full-app evidence: ${runDir}`)
  const fixture = await makeFixture(runDir, scenario)
  assert(process.env.RADIUS_ELECTRON_EXEC_PATH, 'Pin the exact .41 executable')
  const electron = await realpath(process.env.RADIUS_ELECTRON_EXEC_PATH)
  const fingerprint = await buildFingerprint()
  const processes = []
  const launch = async () => {
    assert.deepEqual(await buildFingerprint(), fingerprint, 'Frozen build changed')
    const app = new RadiusProcess({ electron, fixture, runDir, generation: processes.length + 1 })
    processes.push(app)
    return app.start()
  }
  await json(join(runDir, 'manifest.json'), { electron, fingerprint, scenario })
  let stopCapture
  try {
    const app = await launch()
    const windowId = (await app.shells())[0].id
    const before = await seed(app, windowId, scenario)
    await json(join(runDir, 'before.json'), before)
    stopCapture = await startCapture(app, windowId)
    if (stopCapture) {
      await demonstrateLiveWindow(app, windowId)
      await stopCapture()
      stopCapture = null
    }
    await quit(app)
    const restored = await launch()
    const restoredWindowId = (await restored.shells())[0].id
    await sleep(750)
    const after = await snapshot(restored, restoredWindowId)
    await json(join(runDir, 'after.json'), after)
    stopCapture = await startCapture(restored, restoredWindowId)
    if (stopCapture) {
      await demonstrateLiveWindow(restored, restoredWindowId)
      await stopCapture()
      stopCapture = null
    }
    assert.deepEqual(canonical(after), canonical(before), 'Empty folders, group metadata, ordered IDs/URLs/pins/membership, active tab and layout must survive full-app restore')
    await quit(restored)
    // A second startup must neither lose nor duplicate detached project folders.
    const again = await launch()
    const second = await snapshot(again, (await again.shells())[0].id)
    await json(join(runDir, 'second-restore.json'), second)
    assert.deepEqual(canonical(second), canonical(before), 'A second full-app restore must be idempotent')
    let afterDelete
    if (scenario.deleteFolder) {
      const folder = second.groups.find(group=>group.kind==='project-chat')
      afterDelete = await deleteFolderThroughNativeCommand(again, (await again.shells())[0].id, folder.id)
      await json(join(runDir, 'after-delete.json'), afterDelete)
    }
    await quit(again)
    if (afterDelete) {
      const final = await launch()
      const state = await snapshot(final, (await final.shells())[0].id)
      await json(join(runDir, 'after-delete-restart.json'), state)
      assert.deepEqual(canonical(state), canonical(afterDelete), 'Explicit folder deletion must survive another full-app restart')
      await quit(final)
    }
    await json(join(runDir, 'result.json'), { passed: true, exits: processes.map(p=>p.exit) })
  } catch (error) {
    await json(join(runDir, 'result.json'), { passed: false, error: error.stack })
    throw error
  } finally {
    try { if (stopCapture) await stopCapture() }
    finally { for (const app of processes) if (!app.exit) await app.cleanupFailure() }
  }
})
