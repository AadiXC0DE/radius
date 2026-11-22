import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { RadiusProcess, makeFixture, json, until, repoRoot } from '../lib/isolated-restore-radius-app.mjs'

// Real application menu -> main dispatcher -> renderer registry -> native
// activation. Key matching/remapping/registration are covered separately by
// terminal-split-shortcut-registration.test.ts; no global input is synthesized.
test('split pane commands keep native active tab, layout focus and renderer projection aligned', {
  skip: process.env.RADIUS_SPLIT_PANE_FOCUS_E2E !== '1',
  timeout: 180_000,
}, async t => {
  assert(process.env.RADIUS_ELECTRON_EXEC_PATH, 'Pin the manifest-matching Electron executable')
  const displayId = Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)
  assert(displayId > 0, 'Run through the pooled virtual-display wrapper')
  const base = join(repoRoot, 'tmp/split-pane-focus-e2e')
  await mkdir(base, { recursive: true })
  const runDir = await mkdtemp(join(base, 'run-'))
  t.diagnostic(`Runtime evidence: ${runDir}`)
  const app = new RadiusProcess({
    electron: await realpath(process.env.RADIUS_ELECTRON_EXEC_PATH),
    fixture: await makeFixture(runDir, { stableHost: false }), runDir, generation: 1,
  })
  const samples = []
  try {
    await app.start()
    const [{ id: windowId }] = await app.shells()
    const observation = JSON.parse(execFileSync(join(repoRoot,
      '.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run'),
    ['--inspect-display', String(displayId)], { encoding: 'utf8' }))
    const display = await app.main(`return e.screen.getAllDisplays().find(d => d.id === ${displayId})`)
    assert.deepEqual(display.bounds, observation.bounds)
    const bounds = { x: display.bounds.x + 40, y: display.bounds.y + 40, width: 1200, height: 800 }
    const actual = await app.main(`const w=e.BrowserWindow.fromId(${windowId});
      w.setBounds(${JSON.stringify(bounds)}); return w.getBounds()`)
    assert.deepEqual(actual, bounds)
    await app.main(`e.BrowserWindow.fromId(${windowId}).showInactive(); return true`)

    const page = 'data:text/html,' + encodeURIComponent('<title>Pane focus fixture</title><input value="keep this draft"><h1>Pane focus</h1>')
    await app.renderer(windowId, `window.__browserShellBenchmark.openTabSet({activeUrl:${JSON.stringify(page)},forceNewActive:false})`)
    const split = await app.renderer(windowId, 'window.__browserShellBenchmark.splitActiveWithNewTabs(2)')
    assert.equal(split.leaves.length, 3)
    const ids = split.leaves.map(leaf => leaf.tabId)
    const snapshot = () => app.renderer(windowId, `(() => {
      const n=window.webContents.getCurrentWindowSnapshot();
      const leaves=node=>node.kind==='leaf'?[node]:node.children.flatMap(leaves);
      const slot=n.layout.slots.find(s=>s.id===n.layout.activeSlotId);
      return { activeTabId:n.activeTabId, focusedCellId:n.layout.focusedCellId,
        slotId:n.layout.activeSlotId, leaves:slot?leaves(slot.root):[], valid:n.validation.valid,
        projected:window.__browserShellBenchmark.snapshot().filter(t=>t.active).map(t=>t.tabId) };
    })()`)
    const menu = async direction => app.main(`const walk=menu=>menu.items.flatMap(i=>[i,...(i.submenu?walk(i.submenu):[])]);
      const item=walk(e.Menu.getApplicationMenu()).find(i=>i.label===${JSON.stringify(`Focus ${direction} Split Pane`)});
      if(!item)throw Error('Missing pane command'); item.click(); return true`)
    const check = async expected => {
      const state = await until(`all focus owners select pane ${expected}`, async () => {
        const state = await snapshot()
        return state.activeTabId === expected && state.projected.length === 1 && state.projected[0] === expected
          && state.leaves.find(leaf => leaf.id === state.focusedCellId)?.tabId === expected ? state : null
      })
      assert.equal(state.valid, true)
      assert.deepEqual(state.leaves.map(leaf => leaf.tabId), ids)
      samples.push(state)
    }
    await check(ids[2])
    for (let cycle = 0; cycle < 5; cycle++) {
      for (const index of [1, 0, 0]) { await menu('Previous'); await check(ids[index]) }
      for (const index of [1, 2, 2]) { await menu('Next'); await check(ids[index]) }
    }
    assert.equal(new Set(samples.map(s => s.slotId)).size, 1, 'Focus never restructures the split')
    // Exercise the renderer's authoritative fullscreen-event boundary without
    // entering a macOS fullscreen Space or synthesizing input on the desktop.
    // Let the last menu-key dedup window expire so it cannot hide a bad guard.
    await app.renderer(windowId, 'new Promise(resolve => setTimeout(resolve, 300))')
    const fullscreen = async enabled => app.renderer(windowId, `(() => {
      window.dispatchEvent(new CustomEvent('browser-shell:contentview-html-fullscreen-change', {
        detail: { webContentsId: ${ids[2]}, fullscreen: ${enabled}, source: 'split-pane-e2e' },
      }));
      return document.documentElement.dataset.contentviewHtmlFullscreen === 'true';
    })()`)
    const pageShortcut = () => app.renderer(windowId, `window.dispatchEvent(new CustomEvent('browser-shell:website-keybinding', {
      detail: { accelerator: 'Control+Alt+Left', defaultPrevented: false },
    }))`)
    assert.equal(await fullscreen(true), true, 'Fullscreen controller must accept the visible owner')
    await pageShortcut()
    await app.renderer(windowId, 'new Promise(resolve => setTimeout(resolve, 100))')
    await check(ids[2])
    assert.equal(await fullscreen(false), false)
    await pageShortcut()
    await check(ids[1])
    await json(join(runDir, 'result.json'), { passed: true, fullscreenPageForwarding: true, samples })
    await app.main('setTimeout(()=>e.app.quit(),100);return true')
    await app.waitForCleanExit()
  } finally {
    if (!app.exit) await app.cleanupFailure()
  }
})
