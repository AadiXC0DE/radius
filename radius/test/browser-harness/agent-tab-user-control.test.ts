import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as contract from '../../src/shared/tabs/agent-tabs'
import * as leases from '../../src/main/features/browser-harness/rpc/browser-harness-control-lease'
import * as turns from '../../src/main/features/browser-harness/rpc/browser-harness-turn-registry'
import * as chatSurface from '../../src/main/features/browser-harness/session/chat-surface-url'
import { AgentTabsOwnershipStore } from '../../src/renderer/features/tabs/agent-tabs/agent-tabs-ownership-store'
import { AgentTabsRendererService, type AgentTabsRuntime } from '../../src/renderer/features/tabs/agent-tabs/agent-tabs-renderer-service'
import type { WebContents } from 'electron'

const require = createRequire(import.meta.url)

function loadSource<T>(path: string, dependencies: Record<string, unknown>): T {
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, process, console, setTimeout, clearTimeout,
    require: (name: string) => name in dependencies ? dependencies[name] : require(name),
  })
  return exports as T
}

async function fixture() {
  const ownership = new AgentTabsOwnershipStore()
  const tabs = [71, 72, 73].map(tabId => ({ tabId, browserTabId: tabId,
    browserWindowId: 1, title: `Tab ${tabId}`, url: `https://example.test/${tabId}`,
    active: tabId === 71, pinned: false, favicons: [],
  })) as AgentTabsRuntime['browser']['tabs']
  const closed: number[] = []
  const renderer = new AgentTabsRendererService(() => ({
    browser: { tabs }, tabGroups: [],
    materializeTab: async (id: number) => ({ id, url: `https://example.test/${id}` }),
    closeTab: async (id: number) => { closed.push(id) },
  } as unknown as AgentTabsRuntime), ownership)
  type Handler = (event: { sender: WebContents }, request: contract.AgentTabUserControlRequest) => Promise<contract.AgentTabUserControlResponse>
  let handler!: Handler
  const ipcMain = Object.assign(new EventEmitter(), { handle: (channel: string, callback: Handler) => {
    assert.equal(channel, contract.AGENT_TABS_USER_CONTROL_CHANNEL)
    handler = callback
  } })
  let resumeRelease!: () => void
  const releaseGate = new Promise<void>(resolve => { resumeRelease = resolve })
  const host = { id: 1, isDestroyed: () => false,
    send: (channel: string, command: contract.AgentTabsCommand) => {
      assert.equal(channel, contract.AGENT_TABS_COMMAND_CHANNEL)
      void (async () => {
        if (command.kind === 'releaseOwner') await releaseGate
        const reply = await renderer.handleCommand(command)
        ipcMain.emit(contract.agentTabsReplyChannel(command.requestId), { sender: host }, reply)
      })()
    },
  } as unknown as WebContents
  const controller = loadSource<typeof import('../../src/main/features/browser-harness/agent-tabs/agent-tabs-controller')>(
    '../../src/main/features/browser-harness/agent-tabs/agent-tabs-controller.ts', {
      electron: { ipcMain }, '@shared/tabs/agent-tabs': contract,
      '../rpc/browser-harness-turn-registry.ts': turns, '../session/chat-surface-url.ts': chatSurface,
    },
  ).agentTabsController
  const removedCursors: string[] = []
  const main = loadSource<typeof import('../../src/main/features/browser-harness/agent-tabs/agent-tab-user-control')>(
    '../../src/main/features/browser-harness/agent-tabs/agent-tab-user-control.ts', {
      electron: { ipcMain }, '@shared/tabs/agent-tabs': contract,
      './agent-tabs-controller': { agentTabsController: controller },
      '../rpc/browser-harness-turn-registry': turns,
      '../rpc/browser-harness-control-lease': leases,
      '../cursor/browser-harness-cursor': { unregisterBrowserHarnessCursorTurn: (lease: contract.AgentTabUserControlRequest['controlLease']) => {
        removedCursors.push(lease.turnId)
        turns.unregisterBrowserHarnessTurn(lease)
      } },
    },
  )
  const cancelled: string[] = []
  main.registerAgentTabUserControl(request => {
    assert.equal(leases.isBrowserHarnessControlLeaseActive(lease), false,
      'Browser input must be revoked before runtime cancellation')
    cancelled.push(`${request.requestId}:${request.turnId}`)
  })
  const lease = leases.createBrowserHarnessControlLease({ requestId: 'control-test', turnId: 'control-test-turn' })
  const other = leases.createBrowserHarnessControlLease({ requestId: 'unrelated-test', turnId: 'unrelated-test-turn' })
  turns.registerBrowserHarnessTurn(lease, host)
  turns.registerBrowserHarnessTurn(other, host)
  assert.equal((await controller.claim({ controlLease: lease }, { tabId: '71' })).ok, true)
  assert.equal((await controller.claim({ controlLease: lease }, { tabId: '72' })).ok, true)
  assert.equal((await controller.claim({ controlLease: other }, { tabId: '73' })).ok, true)
  return { ownership, cancelled, removedCursors, closed, lease, other, host, handler, resumeRelease,
    cleanup() {
      resumeRelease()
      for (const value of [lease, other]) {
        leases.releaseBrowserHarnessControlLease(value)
        turns.unregisterBrowserHarnessTurn(value)
      }
    },
  }
}

for (const action of ['take-control', 'stop'] as const) {
  test(`${action} revokes browser input before cleanup and releases only the controlling turn`, async () => {
    const f = await fixture()
    try {
      const pending = f.handler({ sender: f.host }, { controlLease: f.lease, action })
      assert.throws(() => leases.assertBrowserHarnessControlLeaseActive(f.lease, 'browser_run'), /user took control/)
      assert.equal(leases.reactivateBrowserHarnessControlLease(f.lease), false)
      assert.deepEqual(f.cancelled, action === 'stop' ? ['control-test:control-test-turn'] : [])
      assert.deepEqual(f.removedCursors, [f.lease.turnId])
      assert.equal(leases.isBrowserHarnessControlLeaseActive(f.other), true)
      f.resumeRelease()
      assert.equal((await pending).ok, true)
      assert.deepEqual([...f.ownership.claimedTabIds()], [73])
      assert.deepEqual(f.closed, [], 'Taking control leaves the pages open')
      assert.equal((await f.handler({ sender: f.host }, { controlLease: f.lease, action })).ok, false,
        'Repeated or stale requests cannot cancel a replacement run')
    } finally { f.cleanup() }
  })
}

test('a foreign renderer or invalid lease cannot take over or stop a run', async () => {
  const f = await fixture()
  try {
    for (const action of ['take-control', 'stop'] as const) {
      assert.equal((await f.handler({ sender: { id: 999 } as WebContents }, { controlLease: f.lease, action })).ok, false)
      assert.equal((await f.handler({ sender: f.host }, { controlLease: { ...f.lease, token: 'wrong' }, action })).ok, false)
    }
    assert.equal(leases.isBrowserHarnessControlLeaseActive(f.lease), true)
    assert.deepEqual(f.cancelled, [])
    assert.deepEqual(f.removedCursors, [])
    assert.deepEqual([...f.ownership.claimedTabIds()], [71, 72, 73])
  } finally { f.cleanup() }
})
