/* global AbortSignal, WebSocket, clearTimeout, fetch, process, setTimeout */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { RadiusProcess, makeFixture, json, repoRoot } from '../lib/isolated-restore-radius-app.mjs'

// Opt-in full built Radius acceptance: windows stay hidden, no account or input.
// RADIUS_PRESENTATION_HOST_CDP_E2E=1 RADIUS_ELECTRON_EXEC_PATH=/exact/Electron \\
//   node --test test/profiles/presentation-host-cdp-target-radius-e2e.test.mjs
const enabled = process.env.RADIUS_PRESENTATION_HOST_CDP_E2E === '1'

// What Playwright's connectOverCDP does to every page target before it returns.
function answers(target, timeout = 10_000) {
  return new Promise(resolveAnswer => {
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    const finish = answered => { clearTimeout(timer); ws.close(); resolveAnswer(answered) }
    const timer = setTimeout(() => finish(false), timeout)
    ws.addEventListener('error', () => finish(false))
    ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.enable' })), { once: true })
    ws.addEventListener('message', event => { if (JSON.parse(event.data).id === 1) finish(true) })
  })
}

test('every CDP page target of a running Radius answers', {
  skip: !enabled && 'Set RADIUS_PRESENTATION_HOST_CDP_E2E=1 with built Radius and its exact pinned Electron', timeout: 180_000,
}, async t => {
  const base = join(repoRoot, 'tmp/presentation-host-cdp-e2e')
  await mkdir(base, { recursive: true })
  const runDir = await mkdtemp(join(base, 'run-'))
  t.diagnostic(`Retained full-app evidence: ${runDir}`)
  assert(process.env.RADIUS_ELECTRON_EXEC_PATH, 'Use an exact runtime, never a mutable selector')
  const electron = await realpath(process.env.RADIUS_ELECTRON_EXEC_PATH)
  const app = new RadiusProcess({ electron, fixture: await makeFixture(runDir), runDir, generation: 1 })
  try {
    await app.start()
    // The presentation host is the only window whose WebContents never loads.
    const hosts = await app.main('return e.BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && w.webContents.getURL() === "").length')
    assert(hosts > 0, 'The stable presentation host must exist, or this test proves nothing')
    const response = await fetch(`http://127.0.0.1:${app.ports.cdp}/json/list`, { signal: AbortSignal.timeout(5_000) })
    const targets = await response.json()
    await json(join(runDir, 'targets.json'), targets)
    const pages = targets.filter(target => target.type === 'page')
    assert(pages.length > 0, 'The shell must be a page target')
    assert.deepEqual(pages.filter(target => !target.url), [], 'A WebContents with no document must not be a page target')
    assert.equal(targets.filter(target => target.type === 'other' && !target.url).length, hosts,
      'Each presentation host must be an "other" target')
    const silent = []
    for (const target of pages) if (!await answers(target)) silent.push(target.url)
    assert.deepEqual(silent, [], 'A page target that never answers makes connectOverCDP time out')
    await app.main('setTimeout(()=>e.app.quit(),100);return true')
    await app.waitForCleanExit()
  } finally {
    if (!app.exit) await app.cleanupFailure()
  }
})
