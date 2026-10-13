import assert from 'node:assert/strict'
import { getBrowserFocusIntent, requestBrowserFocus } from '../../src/renderer/features/navigation/lib/browser-focus-intent.ts'
import test from 'node:test'

import {
  RendererOmniboxSessionLifecycleService,
  type RendererOmniboxSessionContentView,
  type RendererOmniboxSessionOwner,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-session-lifecycle.ts'

type TestHost = {
  hiddenPromptIds: string[]
  reportedErrors: unknown[]
  scheduled: Array<() => void>
}

function createService(host: TestHost): RendererOmniboxSessionLifecycleService {
  return new RendererOmniboxSessionLifecycleService({
    hideOverlay: async (promptId) => {
      host.hiddenPromptIds.push(promptId)
      return true
    },
    reportError: (_message, detail) => {
      host.reportedErrors.push(detail)
    },
    schedule: (callback) => {
      host.scheduled.push(callback)
    },
  })
}

function createContentView(webContentsId: number) {
  const events: string[] = []
  const view: RendererOmniboxSessionContentView = {
    blur: () => events.push('blur'),
    focus: () => events.push('focus'),
    focusGuest: () => {
      events.push('focusGuest')
      return true
    },
    getBoundWebContentsId: () => webContentsId,
    isConnected: true,
  }
  return { events, view }
}

function createOwner(options: {
  contentView?: RendererOmniboxSessionContentView | null
  focusPage?: (webContentsId: number | null) => boolean
  tabId: number
  token?: object
  webContentsId?: number
}) {
  const events: string[] = []
  let contentView = options.contentView ?? null
  const owner: RendererOmniboxSessionOwner = {
    token: options.token ?? {},
    tabId: options.tabId,
    webContentsId: options.webContentsId ?? options.tabId,
    blurAddressInput: () => events.push('blur-address'),
    focusPage: options.focusPage,
    getContentViewElement: () => contentView,
    notifyFocusChanged: (promptId, active) => {
      events.push(`focus:${promptId}:${active}`)
    },
    onCleanup: () => events.push('cleanup'),
    onPageFocusRestored: (webContentsId) => {
      events.push(`restored:${webContentsId}`)
    },
    onPageFocusSuspended: (webContentsId) => {
      events.push(`suspended:${webContentsId}`)
    },
  }
  return {
    events,
    owner,
    setContentView: (next: RendererOmniboxSessionContentView | null) => {
      contentView = next
    },
  }
}

function createHost(): TestHost {
  return { hiddenPromptIds: [], reportedErrors: [], scheduled: [] }
}

test('open subscribers synchronously see the active session before focus transfer and can unsubscribe', () => {
  const service = createService(createHost())
  const owner = createOwner({ tabId: 42 })
  let opens = 0
  const unsubscribe = service.subscribeOpened(() => {
    opens += 1
    assert.equal(service.isOpen(), true)
    assert.equal(service.isPageFocusBlocked(), true)
    assert.deepEqual(owner.events, [], 'Dismiss competing UI before address focus changes')
  })
  const session = service.begin(owner.owner)
  assert.equal(opens, 1)
  assert.equal(service.begin(owner.owner).status, 'existing')
  assert.equal(opens, 1, 'Refocusing one prompt does not reopen it')
  unsubscribe()
  service.finish(session.promptId, false)
  const next = service.begin(createOwner({ tabId: 43 }).owner)
  assert.equal(opens, 1)
  service.finish(next.promptId, false)
})

test('page handoff waits for native hide acknowledgement, not just session release', async () => {
  let finishHide!: (value: boolean) => void
  const service = new RendererOmniboxSessionLifecycleService({
    hideOverlay: () => new Promise((resolve) => { finishHide = resolve }),
    reportError() {},
    schedule: (callback) => callback(),
  })
  const closed: boolean[] = []
  const unsubscribe = service.subscribeClosed(() => closed.push(service.isPageFocusBlocked()))
  const owner = createOwner({ tabId: 42 })
  service.begin(owner.owner)
  const navigation = requestBrowserFocus(42, 'page')
  const hiding = service.hide('submitted')
  assert.equal(service.isOpen(), false)
  assert.equal(service.isPageFocusBlocked(), true)
  assert.equal(closed.length, 0)
  finishHide(true)
  await hiding
  assert.deepEqual(closed, [false])
  assert.equal(getBrowserFocusIntent(), navigation)
  unsubscribe()
  const next = service.begin(owner.owner)
  service.finish(next.promptId, false)
  assert.equal(closed.length, 1)
})

test('native-open restoration is delegated with the same intent and no one-shot fallback', () => {
  const host = createHost()
  const service = createService(host)
  let directFocusCalls = 0
  const owner = createOwner({ tabId: 42, focusPage: () => { directFocusCalls += 1; return true } })
  const restored: unknown[] = []
  const unsubscribe = service.subscribePageFocusRestore((intent) => { restored.push(intent); return true })
  const first = service.begin(owner.owner)
  service.finish(first.promptId)
  const restoration = getBrowserFocusIntent()
  host.scheduled.shift()?.()
  assert.deepEqual(restored, [restoration])
  assert.equal(directFocusCalls, 0)
  const second = service.begin(owner.owner)
  service.finish(second.promptId)
  requestBrowserFocus(99, 'page')
  host.scheduled.shift()?.()
  assert.equal(restored.length, 1)
  unsubscribe()
  const third = service.begin(owner.owner)
  service.finish(third.promptId)
  host.scheduled.shift()?.()
  assert.equal(directFocusCalls, 1)
})

test('the same owner and target reuse the one active native prompt', () => {
  const host = createHost()
  const service = createService(host)
  const token = {}
  const firstOwner = createOwner({ tabId: 7, token })
  const replacementCallbacks = createOwner({ tabId: 7, token })

  const first = service.begin(firstOwner.owner)
  const second = service.begin(replacementCallbacks.owner)

  assert.equal(first.status, 'started')
  assert.deepEqual(second, { status: 'existing', promptId: first.promptId })
  assert.equal(firstOwner.events.filter((event) => event.startsWith('focus:')).length, 1)
  assert.deepEqual(replacementCallbacks.events, [])
  assert.deepEqual(host.hiddenPromptIds, [])
})

test('a new owner replaces and cleans the previous prompt exactly once', async () => {
  const host = createHost()
  const service = createService(host)
  const firstOwner = createOwner({ tabId: 1 })
  const secondOwner = createOwner({ tabId: 2 })
  const first = service.begin(firstOwner.owner)

  const second = service.begin(secondOwner.owner)
  await Promise.resolve()

  assert.equal(second.status, 'started')
  assert.equal(service.isCurrentPrompt(first.promptId), false)
  assert.equal(service.isCurrentPrompt(second.promptId), true)
  assert.equal(firstOwner.events.filter((event) => event === 'cleanup').length, 1)
  assert.equal(firstOwner.events.filter((event) => event.endsWith(':false')).length, 1)
  assert.deepEqual(host.hiddenPromptIds, [first.promptId])
})

test('stale completion and subscriptions cannot release a replacement prompt', () => {
  const host = createHost()
  const service = createService(host)
  const first = service.begin(createOwner({ tabId: 1 }).owner)
  const second = service.begin(createOwner({ tabId: 2 }).owner)
  let staleUnsubscribes = 0
  let currentUnsubscribes = 0

  assert.equal(service.setInputSubscription(first.promptId, () => staleUnsubscribes += 1), false)
  assert.equal(staleUnsubscribes, 1)
  assert.equal(service.setInputSubscription(second.promptId, () => currentUnsubscribes += 1), true)
  assert.equal(service.finish(first.promptId), false)
  assert.equal(service.isCurrentPrompt(second.promptId), true)
  assert.equal(currentUnsubscribes, 0)

  assert.equal(service.finish(second.promptId), true)
  assert.equal(currentUnsubscribes, 1)
  assert.equal(service.isOpen(), false)
})

test('page focus restoration is fenced by newer sessions and content-view identity', async () => {
  const host = createHost()
  const service = createService(host)
  const firstView = createContentView(11)
  const firstOwner = createOwner({ contentView: firstView.view, tabId: 11 })
  const first = service.begin(firstOwner.owner)

  assert.deepEqual(firstView.events, ['blur'])
  assert.equal(service.finish(first.promptId), true)
  assert.equal(host.scheduled.length, 1)

  const secondView = createContentView(22)
  const secondOwner = createOwner({ contentView: secondView.view, tabId: 22 })
  const second = service.begin(secondOwner.owner)
  host.scheduled.shift()?.()
  assert.deepEqual(firstView.events, ['blur'])

  assert.equal(service.finish(second.promptId), true)
  secondOwner.setContentView(firstView.view)
  host.scheduled.shift()?.()
  assert.deepEqual(secondView.events, ['blur'])

  const thirdView = createContentView(33)
  const thirdOwner = createOwner({ contentView: thirdView.view, tabId: 33 })
  const third = service.begin(thirdOwner.owner)
  assert.equal(service.finish(third.promptId), true)
  host.scheduled.shift()?.()
  assert.deepEqual(thirdView.events, ['blur', 'focusGuest'])
  assert.ok(thirdOwner.events.includes('restored:33'))
})

test('page focus restoration uses exact holder identity without a DOM contentview', () => {
  const host = createHost()
  const service = createService(host)
  const focusedIds: Array<number | null> = []
  const owner = createOwner({
    contentView: null,
    focusPage: (webContentsId) => {
      focusedIds.push(webContentsId)
      return webContentsId === 44
    },
    tabId: 44,
  })
  const session = service.begin(owner.owner)

  assert.equal(session.status, 'started')
  assert.ok(owner.events.includes('suspended:44'))
  assert.equal(service.finish(session.promptId), true)
  host.scheduled.shift()?.()

  assert.deepEqual(focusedIds, [44])
  assert.ok(owner.events.includes('restored:44'))
})

test('a delayed old hide cannot restore page focus after a replacement session finishes', async () => {
  const scheduled: Array<() => void> = []
  let resolveFirstHide: (() => void) | null = null
  let hideCount = 0
  const service = new RendererOmniboxSessionLifecycleService({
    hideOverlay: async () => {
      hideCount += 1
      if (hideCount === 1) {
        await new Promise<void>((resolve) => { resolveFirstHide = resolve })
      }
      return true
    },
    reportError: () => {},
    schedule: (callback) => { scheduled.push(callback) },
  })
  const firstView = createContentView(1)
  const secondView = createContentView(2)
  const first = service.begin(createOwner({ contentView: firstView.view, tabId: 1 }).owner)
  const firstHide = service.hide('replace')
  const second = service.begin(createOwner({ contentView: secondView.view, tabId: 2 }).owner)
  assert.equal(service.finish(second.promptId), true)

  resolveFirstHide?.()
  await firstHide
  for (const callback of scheduled) callback()

  assert.equal(service.isCurrentPrompt(first.promptId), false)
  assert.deepEqual(firstView.events, ['blur'])
  assert.deepEqual(secondView.events, ['blur', 'focusGuest'])
})

test('only the current owner can externally release a native prompt', async () => {
  const host = createHost()
  const service = createService(host)
  const token = {}
  const owner = createOwner({ tabId: 9, token })
  const session = service.begin(owner.owner)

  assert.equal(service.releaseOwner({}, 'not-owner'), false)
  assert.equal(service.isCurrentPrompt(session.promptId), true)
  assert.equal(service.releaseOwner(token, 'cancel'), true)
  await Promise.resolve()

  assert.equal(service.isOpen(), false)
  assert.deepEqual(host.hiddenPromptIds, [session.promptId])
})
test('newer chrome focus cancels a queued page restoration', () => {
  const host = createHost()
  const service = createService(host)
  const content = createContentView(1)
  const session = service.begin(createOwner({ contentView: content.view, tabId: 1 }).owner)
  service.finish(session.promptId)
  requestBrowserFocus(1, 'browser-chrome')
  for (const callback of host.scheduled) callback()
  assert.deepEqual(content.events, ['blur'])
})

test('explicit surface replacement cleans up without queuing page focus', () => {
  const host = createHost()
  const service = createService(host)
  const content = createContentView(1)
  const session = service.begin(createOwner({ contentView: content.view, tabId: 1 }).owner)
  assert.equal(service.finish(session.promptId, false), true)
  assert.equal(service.isOpen(), false)
  assert.deepEqual(host.scheduled, [])
  assert.deepEqual(content.events, ['blur'])
})
