import assert from 'node:assert/strict'
import test from 'node:test'

import type {
  RadiusAutomationRendererRequest,
} from '@sandbox-technologies/radius-cli/protocol'
import {
  RendererTabAutomationService,
  type RendererTabAutomationBinding,
} from '../../src/renderer/features/tabs/runtime/renderer-tab-automation-service.ts'
import type { TabManager } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'
import type {
  TabWorkspaceModel,
  WorkspaceSnapshot,
} from '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'

function snapshot(workspaceRevision: number): WorkspaceSnapshot {
  return {
    workspaceRevision,
    nativeRevision: workspaceRevision,
    nativeLayoutRevision: workspaceRevision,
    orderedTabIds: [],
    displayTabIds: [],
    statesById: new Map(),
    activeTabId: null,
    groups: [],
    sections: [],
    splits: { slots: [], activeSlotId: null, focusedCellId: null },
    cause: null,
  }
}

function request(
  requestId: string,
  verb: string,
): RadiusAutomationRendererRequest {
  return {
    requestId,
    command: { resource: 'tab', verb },
  } as RadiusAutomationRendererRequest
}

async function flushPromises(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

test('automation service owns requests and authoritative workspace publication outside React', async () => {
  let requestListener: ((value: RadiusAutomationRendererRequest) => void) | null = null
  let workspaceListener: ((value: WorkspaceSnapshot) => void) | null = null
  let requestSubscriptions = 0
  let requestUnsubscriptions = 0
  let workspaceSubscriptions = 0
  let workspaceUnsubscriptions = 0
  const publications: Array<Record<string, unknown>> = []
  const responses: Array<Record<string, unknown>> = []
  const executed: string[] = []
  const opens: string[] = []
  const moves: unknown[][] = []
  let currentSnapshot = snapshot(1)
  let adapterBinding: RendererTabAutomationBinding | null = null

  const manager = {} as TabManager
  const workspaceModel = {
    getSnapshot: () => currentSnapshot,
    subscribe: (listener: (value: WorkspaceSnapshot) => void) => {
      workspaceSubscriptions += 1
      workspaceListener = listener
      return () => {
        workspaceUnsubscriptions += 1
        workspaceListener = null
      }
    },
  } as unknown as TabWorkspaceModel
  const transport = {
    onRequest: (listener: (value: RadiusAutomationRendererRequest) => void) => {
      requestSubscriptions += 1
      requestListener = listener
      return () => {
        requestUnsubscriptions += 1
        requestListener = null
      }
    },
    publish: (event: unknown) => publications.push(event as Record<string, unknown>),
    respond: (response: unknown) => responses.push(response as Record<string, unknown>),
  }
  const service = new RendererTabAutomationService({
    createAdapter: (binding) => {
      adapterBinding = binding
      return {
        execute: async (command) => {
          executed.push(command.verb)
          if (command.verb === 'close') {
            throw Object.assign(new Error('blocked'), {
              code: 'TAB_NOT_FOUND',
              details: { tabId: 'tab:4' },
            })
          }
          return { verb: command.verb }
        },
        serializePublishedSnapshot: (value) => ({
          workspaceRevision: value.workspaceRevision,
        }),
      }
    },
    getTransport: () => transport,
    now: () => '2026-09-05T00:00:00.000Z',
  })
  const owner = {}
  const initialBinding: RendererTabAutomationBinding = {
    manager,
    workspaceModel,
    navigate: async () => {},
    openTab: async (url) => {
      opens.push(`old:${url}`)
      return 1
    },
  }

  service.bind(owner, initialBinding)
  assert.deepEqual(publications, [{
    event: 'window.ready',
    payload: { workspaceRevision: 1 },
    timestamp: '2026-09-05T00:00:00.000Z',
  }])

  currentSnapshot = snapshot(2)
  workspaceListener?.(currentSnapshot)
  assert.deepEqual(publications.at(-1), {
    event: 'workspace.changed',
    payload: { workspaceRevision: 2 },
    timestamp: '2026-09-05T00:00:00.000Z',
  })

  service.bind(owner, {
    ...initialBinding,
    moveToSpace: async (...args) => { moves.push(args) },
    openTab: async (url) => {
      opens.push(`new:${url}`)
      return 2
    },
  })
  assert.equal(requestSubscriptions, 1)
  assert.equal(workspaceSubscriptions, 1)
  assert.equal(await adapterBinding?.openTab('https://example.test/', { active: true }), 2)
  assert.deepEqual(opens, ['new:https://example.test/'])
  await (adapterBinding as RendererTabAutomationBinding | null)?.moveToSpace?.({ tabId: 12 }, 'work', 7)
  assert.deepEqual(moves, [[{ tabId: 12 }, 'work', 7]])

  requestListener?.(request('request-1', 'list'))
  requestListener?.(request('request-2', 'close'))
  await flushPromises()
  assert.deepEqual(executed, ['list', 'close'])
  assert.deepEqual(responses, [
    { requestId: 'request-1', value: { verb: 'list' } },
    {
      requestId: 'request-2',
      error: {
        code: 'TAB_NOT_FOUND',
        message: 'blocked',
        details: { tabId: 'tab:4' },
      },
    },
  ])

  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(requestUnsubscriptions, 1)
  assert.equal(workspaceUnsubscriptions, 1)
})

test('automation service fences a response completed after its owner is released', async () => {
  let requestListener: ((value: RadiusAutomationRendererRequest) => void) | null = null
  let resolveExecution: ((value: unknown) => void) | null = null
  const responses: Array<Record<string, unknown>> = []
  const currentSnapshot = snapshot(1)
  const manager = {} as TabManager
  const workspaceModel = {
    getSnapshot: () => currentSnapshot,
    subscribe: () => () => {},
  } as unknown as TabWorkspaceModel
  const service = new RendererTabAutomationService({
    createAdapter: () => ({
      execute: () => new Promise((resolve) => {
        resolveExecution = resolve
      }),
      serializePublishedSnapshot: () => ({}),
    }),
    getTransport: () => ({
      onRequest: (listener) => {
        requestListener = listener
        return () => {
          requestListener = null
        }
      },
      publish: () => {},
      respond: (response) => responses.push(response as unknown as Record<string, unknown>),
    }),
  })
  const owner = {}
  service.bind(owner, {
    manager,
    workspaceModel,
    navigate: async () => {},
    openTab: async () => null,
  })

  requestListener?.(request('request-late', 'list'))
  await flushPromises()
  assert.ok(resolveExecution)
  assert.equal(service.release(owner), true)
  resolveExecution?.({ ok: true })
  await flushPromises()
  assert.deepEqual(responses, [])
})

test('automation service gives the adapter project-aware chat opening through the current binding', async () => {
  // `radius tab open radius://chat/ --project-path` reached CAPABILITY_UNAVAILABLE
  // for weeks because the adapter binding had no openProjectChat.
  const captured: { binding?: { openProjectChat?: (request: never) => Promise<number | null> } } = {}
  const received: Array<{ request: unknown; binding: RendererTabAutomationBinding }> = []
  const workspaceModel = {
    getSnapshot: () => snapshot(1),
    subscribe: () => () => {},
  } as unknown as TabWorkspaceModel
  const service = new RendererTabAutomationService({
    createAdapter: (binding) => {
      captured.binding = binding
      return { execute: async () => null, serializePublishedSnapshot: () => ({}) }
    },
    getTransport: () => ({ onRequest: () => () => {}, publish: () => {}, respond: () => {} }),
    openProjectChat: async (request, binding) => {
      received.push({ request, binding })
      return 12
    },
  })
  const owner = {}
  const binding: RendererTabAutomationBinding = {
    manager: {} as TabManager,
    navigate: async () => {},
    openTab: async () => null,
    workspaceModel,
  }
  service.bind(owner, binding)

  const openProjectChat = captured.binding?.openProjectChat
  assert.ok(openProjectChat)
  const request = { active: true, expectedRevision: 1, keepAnchorActive: false, projectPath: '/p' }
  assert.equal(await openProjectChat(request as never), 12)
  assert.deepEqual(received, [{ request, binding }])

  service.release(owner)
  assert.equal(await openProjectChat(request as never), null)
  assert.equal(received.length, 1)
})
