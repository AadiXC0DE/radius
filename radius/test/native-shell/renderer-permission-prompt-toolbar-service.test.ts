import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererPermissionPromptToolbarService,
  type RendererPermissionPromptRegistration,
} from '../../src/renderer/features/permissions/renderer-permission-prompt-toolbar-service.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => { resolve = next })
  return { promise, resolve }
}

function registration(
  overrides: Partial<RendererPermissionPromptRegistration> = {},
): RendererPermissionPromptRegistration {
  return {
    tabId: 7,
    cellId: 'cell-7',
    pending: {
      id: 'permission-7',
      kind: 'geolocation',
      host: 'example.test',
      requestingOrigin: 'https://example.test',
    },
    presentAtAnchor: async () => true,
    cancelPending: () => {},
    ...overrides,
  }
}

test('permission toolbar projects only the authoritative target prompt', () => {
  const service = new RendererPermissionPromptToolbarService()
  const owner7 = {}
  const owner8 = {}
  service.update(owner7, registration())
  service.update(owner8, registration({
    tabId: 8,
    cellId: 'cell-8',
    pending: {
      id: 'permission-8',
      kind: 'camera',
      host: 'camera.test',
      requestingOrigin: 'https://camera.test',
    },
  }))

  service.updateTarget(7)
  assert.deepEqual(service.getSnapshot(), {
    cellId: 'cell-7',
    host: 'example.test',
    kind: 'geolocation',
    promptId: 'permission-7',
    revision: 3,
    tabId: 7,
  })

  service.updateTarget(8)
  assert.deepEqual(service.getSnapshot(), {
    cellId: 'cell-8',
    host: 'camera.test',
    kind: 'camera',
    promptId: 'permission-8',
    revision: 4,
    tabId: 8,
  })
})

test('permission toolbar validates prompt identity and suppresses duplicate presentation', async () => {
  const presentation = deferred<boolean>()
  const calls: Array<{
    promptId: string
    source: { tabId: number; cellId: string | null } | undefined
    x: number
  }> = []
  const service = new RendererPermissionPromptToolbarService()
  service.update({}, registration({
    presentAtAnchor: async (promptId, anchorRect, source) => {
      calls.push({ promptId, source, x: anchorRect.x })
      return presentation.promise
    },
  }))
  service.updateTarget(7)

  assert.equal(
    await service.openPopover(7, 'stale', { x: 10, y: 20, width: 24, height: 24 }),
    false,
  )
  const first = service.openPopover(
    7,
    'permission-7',
    { x: 30, y: 20, width: 24, height: 24 },
    'cell-7',
  )
  assert.equal(
    await service.openPopover(
      7,
      'permission-7',
      { x: 40, y: 20, width: 24, height: 24 },
      'cell-7',
    ),
    false,
  )
  presentation.resolve(true)

  assert.equal(await first, true)
  assert.deepEqual(calls, [{
    promptId: 'permission-7',
    source: { tabId: 7, cellId: 'cell-7' },
    x: 30,
  }])
})

test('permission toolbar preserves background prompts when native focus changes', () => {
  let cancelled = 0
  const service = new RendererPermissionPromptToolbarService()
  service.updateTarget(7)
  service.update({}, registration({ cancelPending: () => { cancelled += 1 } }))

  service.updateTarget(8)

  assert.equal(cancelled, 0)
  assert.deepEqual(service.getPrompt(7, 'cell-7'), {
    cellId: 'cell-7',
    host: 'example.test',
    kind: 'geolocation',
    promptId: 'permission-7',
    tabId: 7,
  })
  assert.deepEqual(service.getSnapshot(), {
    cellId: null,
    host: null,
    kind: null,
    promptId: null,
    revision: 2,
    tabId: null,
  })
})

test('permission toolbar does not republish an unchanged registration', () => {
  const service = new RendererPermissionPromptToolbarService()
  const owner = {}
  const current = registration()
  let notifications = 0
  service.subscribe(() => { notifications += 1 })

  service.update(owner, current)
  const revision = service.getSnapshot().revision
  service.update(owner, current)

  assert.equal(service.getSnapshot().revision, revision)
  assert.equal(notifications, 1)
})
