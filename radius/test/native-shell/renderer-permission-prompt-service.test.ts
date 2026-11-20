import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererPermissionPromptService,
} from '../../src/renderer/features/permissions/renderer-permission-prompt-service.ts'
import {
  RendererPermissionPromptSession,
  type RendererPermissionPromptCancel,
  type RendererPermissionPromptPresentationHost,
  type RendererPermissionPromptRequest,
  type RendererPermissionPromptTarget,
} from '../../src/renderer/features/permissions/renderer-permission-prompt-session.ts'
import {
  RendererPermissionPromptToolbarService,
} from '../../src/renderer/features/permissions/renderer-permission-prompt-toolbar-service.ts'
import type {
  PermissionPopoverDecision,
  PermissionPopoverRequest,
} from '../../src/shared/permissions/contracts.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => { resolve = next })
  return { promise, resolve }
}

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

class PromptTarget implements RendererPermissionPromptTarget {
  readonly isDestroyed = false
  readonly prompts = {
    onRequest: (handler: (event: RendererPermissionPromptRequest) => void) => {
      this.handler = handler
      return () => {
        if (this.handler === handler) this.handler = null
      }
    },
    // The engine's prompts namespace is an event target; its cancels arrive here.
    addEventListener: (type: string, listener: (event: RendererPermissionPromptRequest) => void) => {
      if (type === 'cancel') this.cancelListeners.add(listener as (event: RendererPermissionPromptCancel) => void)
    },
    removeEventListener: (type: string, listener: (event: RendererPermissionPromptRequest) => void) => {
      if (type === 'cancel') this.cancelListeners.delete(listener as (event: RendererPermissionPromptCancel) => void)
    },
  }
  private handler: ((event: RendererPermissionPromptRequest) => void) | null = null
  private readonly cancelListeners = new Set<(event: RendererPermissionPromptCancel) => void>()

  constructor(
    readonly id: number,
    readonly url: string,
  ) {}

  emit(event: RendererPermissionPromptRequest): void {
    this.handler?.(event)
  }

  cancel(event: RendererPermissionPromptCancel): void {
    for (const listener of [...this.cancelListeners]) listener(event)
  }

  get subscribed(): boolean {
    return this.handler !== null || this.cancelListeners.size > 0
  }
}

function prompt(
  id: string,
  kind: string,
  respond: (response: unknown) => Promise<void>,
): RendererPermissionPromptRequest {
  return {
    id,
    kind,
    origin: 'https://example.test',
    payload: {
      requestingOrigin: 'https://example.test',
      browserSurface: {
        type: 'permission-prompt',
        ownerTabId: 7,
        ownerWindowId: 2,
      },
    },
    defaultAction: 'deny',
    timeoutMs: 30_000,
    respond,
  }
}

test('window permission service observes a native pane and resolves through its Chromium prompt', async () => {
  const presentation = deferred<PermissionPopoverDecision>()
  const presented: PermissionPopoverRequest[] = []
  const responses: unknown[] = []
  const host: RendererPermissionPromptPresentationHost = {
    hide: () => {},
    now: () => 100,
    show: (request) => {
      presented.push(request)
      return presentation.promise
    },
  }
  const toolbar = new RendererPermissionPromptToolbarService()
  const service = new RendererPermissionPromptService(
    toolbar,
    () => new RendererPermissionPromptSession(host),
  )
  const target = new PromptTarget(7, 'https://example.test/page')

  service.updateTargets([{ tabId: 7, cellId: 'cell-7', webContents: target }])
  service.start()
  toolbar.updateTarget(7)
  target.emit(prompt('permission-7', 'permission-geolocation', async (response) => {
    responses.push(response)
  }))
  await flush()

  const pendingSnapshot = toolbar.getSnapshot()
  assert.deepEqual({ ...pendingSnapshot, revision: undefined }, {
    cellId: 'cell-7',
    host: 'example.test',
    kind: 'geolocation',
    promptId: 'permission-7',
    revision: undefined,
    tabId: 7,
  })
  assert.ok(pendingSnapshot.revision > 0)

  const opened = toolbar.openPopover(
    7,
    'permission-7',
    { x: 20.4, y: 30.6, width: 24.2, height: 23.8 },
    'cell-7',
  )
  assert.deepEqual(presented, [{
    sourceTabId: 7,
    sourceCellId: 'cell-7',
    sourcePromptId: 'permission-7',
    host: 'example.test',
    kind: 'geolocation',
    anchorRect: { x: 20, y: 31, width: 24, height: 24 },
    browserSurface: {
      type: 'permission-prompt',
      permissionKind: 'geolocation',
      ownerTabId: 7,
      ownerWindowId: 2,
      anchorHint: 'permission-chip',
      defaultWidth: 320,
      defaultHeight: 180,
      minWidth: 260,
      minHeight: 120,
      maxWidth: 440,
      maxHeight: 320,
      focusMode: 'popover',
      closeOnBlur: true,
      closeOnEscape: true,
    },
  }])
  presentation.resolve('allow')

  assert.equal(await opened, true)
  assert.deepEqual(responses, [{ decision: 'grant', persist: true }])
  assert.equal(toolbar.getSnapshot().promptId, null)
  service.stop()
  assert.equal(target.subscribed, false)
})

test('reconciling the same native targets is publication-idempotent', () => {
  const toolbar = new RendererPermissionPromptToolbarService()
  const service = new RendererPermissionPromptService(
    toolbar,
    () => new RendererPermissionPromptSession({
      hide: () => {},
      now: () => 100,
      show: async () => 'dismiss',
    }),
  )
  const target = new PromptTarget(7, 'https://example.test')
  const targets = [{ tabId: 7, cellId: 'cell-7', webContents: target }]
  let notifications = 0
  toolbar.subscribe(() => { notifications += 1 })

  service.updateTargets(targets)
  service.start()
  const revision = toolbar.getSnapshot().revision
  const notificationCount = notifications
  for (let index = 0; index < 10; index += 1) service.updateTargets(targets)

  assert.equal(toolbar.getSnapshot().revision, revision)
  assert.equal(notifications, notificationCount)
  service.stop()
})

test('target replacement denies the old prompt and keeps the new target authoritative', async () => {
  const responses: unknown[] = []
  const toolbar = new RendererPermissionPromptToolbarService()
  const host: RendererPermissionPromptPresentationHost = {
    hide: () => {},
    now: () => 100,
    show: async () => 'dismiss',
  }
  const service = new RendererPermissionPromptService(
    toolbar,
    () => new RendererPermissionPromptSession(host),
  )
  const first = new PromptTarget(7, 'https://first.test')
  const replacement = new PromptTarget(8, 'https://replacement.test')
  service.start()
  service.updateTargets([{ tabId: 7, cellId: null, webContents: first }])
  toolbar.updateTarget(7)
  first.emit(prompt('shared-id', 'permission-camera', async (response) => {
    responses.push(response)
  }))
  await flush()

  service.updateTargets([{ tabId: 7, cellId: 'cell-7', webContents: replacement }])
  await flush()

  assert.equal(first.subscribed, false)
  assert.equal(replacement.subscribed, true)
  assert.deepEqual(responses, [{ decision: 'deny' }])
  assert.equal(toolbar.getSnapshot().promptId, null)
  service.stop()
})

test('split panes retain independent prompts even when Chromium prompt ids match', async () => {
  const toolbar = new RendererPermissionPromptToolbarService()
  const host: RendererPermissionPromptPresentationHost = {
    hide: () => {},
    now: () => 100,
    show: async () => 'not-now',
  }
  const service = new RendererPermissionPromptService(
    toolbar,
    () => new RendererPermissionPromptSession(host),
  )
  const left = new PromptTarget(7, 'https://left.test')
  const right = new PromptTarget(8, 'https://right.test')
  service.updateTargets([
    { tabId: 7, cellId: 'cell-left', webContents: left },
    { tabId: 8, cellId: 'cell-right', webContents: right },
  ])
  service.start()
  left.emit(prompt('same-id', 'permission-geolocation', async () => {}))
  right.emit({
    ...prompt('same-id', 'permission-microphone', async () => {}),
    origin: 'https://right.test',
    payload: { requestingOrigin: 'https://right.test' },
  })
  await flush()

  assert.equal(toolbar.getPrompt(7, 'cell-left')?.kind, 'geolocation')
  assert.equal(toolbar.getPrompt(8, 'cell-right')?.kind, 'microphone')
  toolbar.updateTarget(8)
  assert.equal(toolbar.getSnapshot().host, 'right.test')
  service.stop()
})

test('display capture remains a transient auto-granted browser gate', async () => {
  const responses: unknown[] = []
  let shows = 0
  const session = new RendererPermissionPromptSession({
    hide: () => {},
    now: () => 100,
    show: async () => {
      shows += 1
      return 'dismiss'
    },
  })
  const target = new PromptTarget(7, 'https://example.test')
  session.updateTarget(target)
  session.start()
  target.emit(prompt('capture-1', 'permission-display-capture', async (response) => {
    responses.push(response)
  }))
  await flush()

  assert.deepEqual(responses, [{ decision: 'grant', persist: false }])
  assert.equal(session.getSnapshot(), null)
  assert.equal(shows, 0)
  session.stop()
})

test('a prompt the engine cancels closes its popover without answering or remembering anything', async () => {
  const presentation = deferred<PermissionPopoverDecision>()
  const responses: unknown[] = []
  const settings: unknown[] = []
  let shown = 0
  let hidden = 0
  const host: RendererPermissionPromptPresentationHost = {
    hide: () => { hidden += 1 },
    now: () => 100,
    show: () => {
      shown += 1
      return presentation.promise
    },
  }
  const toolbar = new RendererPermissionPromptToolbarService()
  const service = new RendererPermissionPromptService(
    toolbar,
    () => new RendererPermissionPromptSession(host),
  )
  const target = Object.assign(new PromptTarget(7, 'https://example.test/page'), {
    contentSettings: {
      get: async () => 'ask',
      set: async (...args: unknown[]) => { settings.push(args) },
    },
  })
  service.updateTargets([{ tabId: 7, cellId: 'cell-7', webContents: target }])
  service.start()
  toolbar.updateTarget(7)
  target.emit(prompt('permission-7', 'permission-geolocation', async (response) => {
    responses.push(response)
  }))
  await flush()
  const opened = toolbar.openPopover(7, 'permission-7', { x: 20, y: 30, width: 24, height: 24 }, 'cell-7')
  await flush()
  assert.equal(shown, 1)

  // Another prompt's cancel is not this popover's.
  target.cancel({ id: 'permission-other', kind: 'permission-notifications', reason: 'timeout' })
  assert.equal(hidden, 0)
  assert.equal(toolbar.getSnapshot().promptId, 'permission-7')

  // The engine's own time limit: the page is already denied.
  target.cancel({ id: 'permission-7', kind: 'permission-geolocation', reason: 'timeout' })
  assert.equal(hidden, 1)
  assert.equal(toolbar.getSnapshot().promptId, null)

  // Whatever the popover reports afterwards (here a click that raced the
  // cancel), nothing is sent to the engine and no site decision is stored for
  // a request that is over.
  presentation.resolve('allow')
  assert.equal(await opened, false)
  await flush()
  assert.deepEqual(responses, [])
  assert.deepEqual(settings, [])

  // A cancel that arrives twice, or after the prompt is gone, does nothing.
  target.cancel({ id: 'permission-7', kind: 'permission-geolocation', reason: 'timeout' })
  assert.equal(hidden, 1)

  // The next request from the page is prompted for as usual.
  target.emit(prompt('permission-8', 'permission-geolocation', async (response) => {
    responses.push(response)
  }))
  await flush()
  assert.equal(toolbar.getSnapshot().promptId, 'permission-8')
  service.stop()
  assert.equal(target.subscribed, false)
})

test('a prompt cancelled before its popover opened is withdrawn', async () => {
  let hidden = 0
  const host: RendererPermissionPromptPresentationHost = {
    hide: () => { hidden += 1 },
    now: () => 100,
    show: async () => 'allow',
  }
  const toolbar = new RendererPermissionPromptToolbarService()
  const service = new RendererPermissionPromptService(
    toolbar,
    () => new RendererPermissionPromptSession(host),
  )
  const target = new PromptTarget(7, 'https://example.test/page')
  const responses: unknown[] = []
  service.updateTargets([{ tabId: 7, cellId: 'cell-7', webContents: target }])
  service.start()
  toolbar.updateTarget(7)
  target.emit(prompt('permission-7', 'permission-notifications', async (response) => {
    responses.push(response)
  }))
  await flush()
  assert.equal(toolbar.getSnapshot().promptId, 'permission-7')

  target.cancel({ id: 'permission-7', kind: 'permission-notifications', reason: 'navigation' })
  assert.equal(toolbar.getSnapshot().promptId, null)
  // It opened no popover, so there is none of its own to hide.
  assert.equal(hidden, 0)
  // The chip is gone, so there is nothing left to open or answer.
  assert.equal(await toolbar.openPopover(7, 'permission-7', { x: 1, y: 1, width: 10, height: 10 }, 'cell-7'), false)
  assert.deepEqual(responses, [])
  service.stop()
})

test('a cancel in one pane leaves the popover another pane has open', async () => {
  const presentation = deferred<PermissionPopoverDecision>()
  const responses: Array<{ pane: string; response: unknown }> = []
  let hidden = 0
  // One host per window: hiding closes whichever popover the window has open.
  const host: RendererPermissionPromptPresentationHost = {
    hide: () => { hidden += 1 },
    now: () => 100,
    show: () => presentation.promise,
  }
  const toolbar = new RendererPermissionPromptToolbarService()
  const service = new RendererPermissionPromptService(
    toolbar,
    () => new RendererPermissionPromptSession(host),
  )
  const left = new PromptTarget(7, 'https://left.test')
  const right = new PromptTarget(8, 'https://right.test')
  service.updateTargets([
    { tabId: 7, cellId: 'cell-left', webContents: left },
    { tabId: 8, cellId: 'cell-right', webContents: right },
  ])
  service.start()
  left.emit(prompt('left-prompt', 'permission-geolocation', async (response) => {
    responses.push({ pane: 'left', response })
  }))
  right.emit({
    ...prompt('right-prompt', 'permission-microphone', async (response) => {
      responses.push({ pane: 'right', response })
    }),
    origin: 'https://right.test',
    payload: { requestingOrigin: 'https://right.test' },
  })
  await flush()
  // Only the right pane's popover is opened; the left prompt stays a chip.
  toolbar.updateTarget(8)
  const opened = toolbar.openPopover(8, 'right-prompt', { x: 1, y: 1, width: 10, height: 10 }, 'cell-right')
  await flush()

  // The engine times the left prompt out.
  left.cancel({ id: 'left-prompt', kind: 'permission-geolocation', reason: 'timeout' })
  assert.equal(hidden, 0)
  assert.equal(toolbar.getPrompt(7, 'cell-left'), null)
  assert.equal(toolbar.getPrompt(8, 'cell-right')?.kind, 'microphone')

  // The right pane's request is still live and is answered by its own popover.
  presentation.resolve('allow')
  assert.equal(await opened, true)
  assert.deepEqual(responses, [{ pane: 'right', response: { decision: 'grant', persist: true } }])
  service.stop()
})
