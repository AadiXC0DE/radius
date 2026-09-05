import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { describeFocusDebugTarget, recordFocusDebug } from '@renderer/features/navigation/lib/focus-debug-log'
import {
  getBrowserFocusIntent,
  isCurrentBrowserFocusIntent,
  recordBrowserGuestFocus,
  requestBrowserFocus,
  subscribeBrowserFocusIntent,
} from '@renderer/features/navigation/lib/browser-focus-intent'
import {
  resolveActiveGuestFocusMode,
  shouldFocusActiveGuest,
} from '@renderer/features/tabs/lib/active-guest-focus'

const source = readFileSync(new URL('../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts', import.meta.url), 'utf8')

function callbackSource(name: string, nextMarker: string): string {
  const start = source.indexOf(`  const ${name} = React.useCallback(`)
  const end = source.indexOf(nextMarker, start)
  assert.ok(start >= 0 && end > start)
  return ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
}

function prepareRuntime() {
  const pending = { current: null as unknown }
  const attempts: unknown[] = []
  let finishNavigation: () => void = () => {}
  const navigation = new Promise<void>((resolve) => { finishNavigation = resolve })
  const listeners = new Map<string, (event: unknown) => void>()
  class Element {
    constructor(readonly tagName: string) {}
    closest(selector: string) {
      return selector === 'contentview' && this.tagName === 'CONTENTVIEW' ? this : null
    }
  }
  const activeContentView = Object.assign(new Element('CONTENTVIEW'), { getBoundWebContentsId: () => 42 })
  const document = {
    body: new Element('BODY'),
    documentElement: new Element('HTML'),
    addEventListener: (name: string, listener: (event: unknown) => void) => listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
  }
  const context = vm.createContext({
    recordFocusDebug,
    describeFocusDebugTarget,
    React: { useCallback: (callback: unknown) => callback, useEffect: (effect: () => void) => effect() },
    Element,
    document,
    requestBrowserFocus,
    getBrowserFocusIntent,
    isCurrentBrowserFocusIntent,
    resolveActiveGuestFocusMode,
    shouldFocusActiveGuest,
    activeTabId: 42,
    activeTabIdRef: { current: 42 },
    tabSlotsRef: { current: { focusedCellId: 'active' } },
    activeGuestFocusRequestIdRef: { current: 0 },
    pendingActiveGuestFocusRequestRef: pending,
    activeContentViewRegistry: { getActive: () => activeContentView },
    tryFocusActiveContentView: (request: unknown) => { attempts.push(request) },
    recordBenchmarkEvent() {},
    getTargetWebContents: () => ({ id: 42, executeJavaScript: () => navigation, loadURL() {} }),
    resolveTargetUrl: (value: string) => value,
    resolveInternalPageAlias: (value: string) => value,
    withCurrentNewtabPresentation: (value: string) => value,
    toUserFacingInternalPageUrl: (value: string) => value,
    currentNewtabPresentationSeedRef: { current: null },
    clearAutoLastTabReplacement() {},
    setBrowser() {},
    initialUrl: 'radius://chat',
  })
  vm.runInContext(callbackSource('scheduleActiveContentViewFocus', '\n  React.useEffect('), context)
  vm.runInContext(callbackSource('loadAddress', '\n  const replaceAddressInPlace'), context)
  const pointerEffectStart = source.indexOf('  React.useEffect(() => {\n    const onPointerDown =')
  const pointerEffectEnd = source.indexOf('\n  const focusActiveTabSurface', pointerEffectStart)
  assert.ok(pointerEffectStart >= 0 && pointerEffectEnd > pointerEffectStart)
  const cleanup = vm.runInContext(ts.transpileModule(source.slice(pointerEffectStart, pointerEffectEnd), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, context) as () => void
  const dispatch = (type: string, tagName: string) => {
    const target = tagName === 'BODY' ? document.body
      : tagName === 'HTML' ? document.documentElement
        : tagName === 'CONTENTVIEW' ? activeContentView
          : new Element(tagName === 'OTHER_CONTENTVIEW' ? 'CONTENTVIEW' : tagName)
    listeners.get(type)?.({ target })
  }
  return { context, pending, attempts, finishNavigation, dispatch, cleanup, listeners }
}

function prepareGuestHandoff() {
  const intent = requestBrowserFocus(42, 'chat-composer')
  const request = { intent, requestId: 1, focusMode: 'chat-composer', reason: 'explicit-active-tab-focus', targetTabId: 42, targetCellId: null, targetUrl: 'radius://chat' }
  const pending = { current: request as unknown }
  const deliveries: unknown[] = []
  const diagnostics: Array<{ event: string; data: Record<string, unknown> }> = []
  let ready = false
  const element = { getBoundWebContentsId: () => 42 }
  const context = vm.createContext({
    recordFocusDebug: (event: string, data: Record<string, unknown>) => { diagnostics.push({ event, data }) },
    describeFocusDebugTarget,
    getBrowserFocusIntent,
    React: { useCallback: (callback: unknown) => callback },
    request,
    isCurrentBrowserFocusIntent,
    activeGuestFocusRequestIdRef: { current: 1 },
    pendingActiveGuestFocusRequestRef: pending,
    activeGuestFocusAttemptRequestIdRef: { current: null },
    activeTabIdRef: { current: 42 },
    tabSlotsRef: { current: { focusedCellId: 'active' } },
    activeContentViewRegistry: { getActive: () => element },
    asTerminalFocusTarget: (target: unknown) => target,
    focusTerminalContentView: () => false,
    focusNativeContentView: () => {
      if (!ready) return false
      recordBrowserGuestFocus(42)
      return true
    },
    managerRef: { current: { list: () => [{ id: 42 }] } },
    publishBrowserFocusIntent: (_target: unknown, focusIntent: unknown) => deliveries.push(focusIntent),
    recordBenchmarkDuration() {},
    recordBenchmarkEvent() {},
    window: { performance: { now: () => 0 } },
  })
  vm.runInContext(callbackSource('tryFocusActiveContentView', '\n  const scheduleActiveContentViewFocus'), context)
  return { pending, request, deliveries, diagnostics, makeReady: () => { ready = true }, attempt: () => vm.runInContext('tryFocusActiveContentView(request)', context) }
}

test('guest diagnostics correlate failed and successful handoffs without logging URLs', async () => {
  const handoff = prepareGuestHandoff()
  await handoff.attempt()
  handoff.makeReady()
  await handoff.attempt()
  const completed = handoff.diagnostics.filter(({ event }) => event === 'guest.native-focus-after')
  assert.deepEqual(completed.map(({ data }) => data.focusedGuest), [false, true])
  assert.equal(completed[0].data.requestId, handoff.request.requestId)
  assert.equal(completed[1].data.intent, handoff.request.intent)
  assert.doesNotMatch(JSON.stringify(handoff.diagnostics), /radius:\/\/chat/)
})

test('Cmd+E remains pending until native guest focus actually succeeds', async () => {
  const handoff = prepareGuestHandoff()
  assert.equal(await handoff.attempt(), false)
  assert.equal(handoff.pending.current, handoff.request)
  assert.equal(handoff.deliveries.length, 0)
  handoff.makeReady()
  assert.equal(await handoff.attempt(), true)
  assert.equal(handoff.pending.current, null)
  assert.deepEqual(handoff.deliveries, [handoff.request.intent])
})

test('a newer search cancels Cmd+E while native guest focus is unavailable', async () => {
  const handoff = prepareGuestHandoff()
  await handoff.attempt()
  const search = requestBrowserFocus(42, 'address-bar')
  handoff.makeReady()
  await handoff.attempt()
  assert.equal(handoff.pending.current, null)
  assert.equal(handoff.deliveries.length, 0)
  assert.equal(getBrowserFocusIntent(), search)
})

test('stale native navigation completion cannot override newer search ownership', async () => {
  const runtime = prepareRuntime()
  const completion = vm.runInContext("loadAddress('https://example.com', { navigationMode: 'replace' })", runtime.context)
  const search = requestBrowserFocus(42, 'address-bar')
  runtime.finishNavigation()
  await completion
  assert.deepEqual(getBrowserFocusIntent(), search)
  assert.equal(runtime.attempts.length, 0)
})

test('current native navigation completion fulfills its original intent', async () => {
  const runtime = prepareRuntime()
  const completion = vm.runInContext("loadAddress('https://example.com', { navigationMode: 'replace' })", runtime.context)
  const intent = getBrowserFocusIntent()
  runtime.finishNavigation()
  await completion
  assert.deepEqual(getBrowserFocusIntent(), intent)
  assert.equal(runtime.attempts.length, 1)
})

test('stale requests cannot clear newer pending guest focus', () => {
  const runtime = prepareRuntime()
  runtime.context.staleIntent = requestBrowserFocus(42, 'page')
  requestBrowserFocus(42, 'address-bar')
  const pending = { marker: 'newer request' }
  runtime.pending.current = pending
  vm.runInContext("scheduleActiveContentViewFocus({ intent: staleIntent, reason: 'active-tab-navigation', targetTabId: 42, targetUrl: 'https://example.com' })", runtime.context)
  assert.equal(runtime.pending.current, pending)
  assert.equal(runtime.attempts.length, 0)
})

test('observed chat navigation recovers the guest without creating newer focus ownership', () => {
  const runtime = prepareRuntime()
  const intent = requestBrowserFocus(42, 'chat-composer')
  vm.runInContext("scheduleActiveContentViewFocus({ reason: 'observed-active-tab-navigation', targetTabId: 42, targetUrl: 'radius://chat' })", runtime.context)
  assert.equal(getBrowserFocusIntent(), intent)
  assert.equal(runtime.attempts.length, 1)
  assert.equal((runtime.attempts[0] as { intent: unknown }).intent, intent)
})

test('completed page focus does not block later guest-initiated navigation recovery', () => {
  const runtime = prepareRuntime()
  vm.runInContext("scheduleActiveContentViewFocus({ reason: 'active-tab-navigation', targetTabId: 42, targetUrl: 'https://example.com/first' })", runtime.context)
  const intent = getBrowserFocusIntent()
  assert.equal(runtime.attempts.length, 1)
  runtime.pending.current = null

  for (const path of ['link', 'redirect', 'location']) {
    runtime.context.targetUrl = `https://example.com/${path}`
    vm.runInContext("scheduleActiveContentViewFocus({ reason: 'observed-active-tab-navigation', targetTabId: 42, targetUrl })", runtime.context)
    runtime.pending.current = null
    assert.equal(getBrowserFocusIntent(), intent)
  }
  assert.equal(runtime.attempts.length, 4)
  for (const attempt of runtime.attempts) {
    assert.equal((attempt as { intent: unknown }).intent, intent)
  }
})

test('observed navigation never supersedes search, sidechat, or another tab owner', () => {
  const runtime = prepareRuntime()
  const owners = [
    [42, 'address-bar'],
    [null, 'sidechat'],
    [99, 'page'],
    [null, 'chat-composer'],
  ] as const
  for (const [targetTabId, target] of owners) {
    const intent = requestBrowserFocus(targetTabId, target)
    vm.runInContext("scheduleActiveContentViewFocus({ reason: 'observed-active-tab-navigation', targetTabId: 42, targetUrl: 'https://example.com' })", runtime.context)
    assert.equal(getBrowserFocusIntent(), intent)
    assert.equal(runtime.attempts.length, 0)
  }
})

test('browser-control clicks cannot authorize navigation focus recovery', () => {
  for (const owner of ['page', 'sidechat', 'chat-composer'] as const) {
    for (const tagName of ['BUTTON', 'TEXTAREA', 'INPUT', 'DIV', 'BODY', 'OTHER_CONTENTVIEW']) {
      const runtime = prepareRuntime()
      requestBrowserFocus(42, owner)
      runtime.dispatch('pointerdown', tagName)
      const intent = getBrowserFocusIntent()
      assert.equal(intent?.target, 'browser-chrome')
      vm.runInContext("scheduleActiveContentViewFocus({ reason: 'observed-active-tab-navigation', targetTabId: 42, targetUrl: 'https://example.com/redirect' })", runtime.context)
      assert.equal(runtime.attempts.length, 0)
      assert.equal(getBrowserFocusIntent(), intent)
      runtime.cleanup()
      assert.equal(runtime.listeners.size, 0)
    }
  }
})

test('keyboard focus in browser controls revokes completed guest ownership', () => {
  const runtime = prepareRuntime()
  requestBrowserFocus(42, 'chat-composer')
  runtime.dispatch('focusin', 'BUTTON')
  assert.equal(getBrowserFocusIntent()?.target, 'browser-chrome')
  vm.runInContext("scheduleActiveContentViewFocus({ reason: 'observed-active-tab-navigation', targetTabId: 42, targetUrl: 'radius://chat/?id=conversation' })", runtime.context)
  assert.equal(runtime.attempts.length, 0)
})

test('keyboard focus in another contentview cannot authorize active-page recovery', () => {
  const runtime = prepareRuntime()
  requestBrowserFocus(42, 'page')
  runtime.dispatch('focusin', 'OTHER_CONTENTVIEW')
  assert.equal(getBrowserFocusIntent()?.target, 'browser-chrome')
  vm.runInContext("scheduleActiveContentViewFocus({ reason: 'observed-active-tab-navigation', targetTabId: 42, targetUrl: 'https://example.com/redirect' })", runtime.context)
  assert.equal(runtime.attempts.length, 0)
})

test('host focus tracking preserves explicit sidechat and omnibar requests', () => {
  const runtime = prepareRuntime()
  for (const target of ['sidechat', 'address-bar'] as const) {
    const intent = requestBrowserFocus(42, target)
    runtime.dispatch('focusin', 'INPUT')
    assert.equal(getBrowserFocusIntent(), intent)
  }
})

test('contentview and body focus notifications preserve explicit Cmd+E', () => {
  const runtime = prepareRuntime()
  vm.runInContext("scheduleActiveContentViewFocus({ reason: 'explicit-active-tab-focus', targetTabId: 42, targetUrl: 'radius://chat' })", runtime.context)
  const intent = getBrowserFocusIntent()
  const pending = runtime.pending.current
  for (const tagName of ['CONTENTVIEW', 'BODY', 'HTML']) runtime.dispatch('focusin', tagName)
  assert.equal(getBrowserFocusIntent(), intent)
  assert.equal(runtime.pending.current, pending)
})

test('explicit Cmd+E still acquires the composer after browser-control interaction', () => {
  const runtime = prepareRuntime()
  runtime.dispatch('pointerdown', 'BUTTON')
  vm.runInContext("scheduleActiveContentViewFocus({ reason: 'explicit-active-tab-focus', targetTabId: 42, targetUrl: 'radius://chat' })", runtime.context)
  assert.equal(getBrowserFocusIntent()?.target, 'chat-composer')
  assert.equal(runtime.attempts.length, 1)
})

test('a contentview pointer press restores page ownership after host interaction', () => {
  const runtime = prepareRuntime()
  runtime.dispatch('pointerdown', 'BUTTON')
  runtime.dispatch('pointerdown', 'CONTENTVIEW')
  assert.equal(getBrowserFocusIntent()?.target, 'page')
  vm.runInContext("scheduleActiveContentViewFocus({ reason: 'observed-active-tab-navigation', targetTabId: 42, targetUrl: 'https://example.com/link' })", runtime.context)
  assert.equal(runtime.attempts.length, 1)
})

test('native guest focus restores host-cancelled ownership even in the already-active cell', () => {
  const runtime = prepareRuntime()
  runtime.dispatch('pointerdown', 'BUTTON')
  const splitSource = readFileSync(new URL('../../src/renderer/features/shell/components/browser-split-cell.tsx', import.meta.url), 'utf8')
  const start = splitSource.indexOf('  const requestFocus = React.useCallback(')
  const end = splitSource.indexOf('\n  const closeSplit', start)
  assert.ok(start >= 0 && end > start)
  let cellFocusCalls = 0
  vm.runInNewContext(ts.transpileModule(splitSource.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText + '\nrequestFocus()', {
    React: { useCallback: (callback: unknown) => callback },
    latestLeafTabIdRef: { current: 42 },
    recordBrowserGuestFocus,
    focusLatestCell: () => { cellFocusCalls += 1 },
  })
  assert.equal(cellFocusCalls, 1)
  assert.equal(getBrowserFocusIntent()?.target, 'page')
  vm.runInContext("scheduleActiveContentViewFocus({ reason: 'observed-active-tab-navigation', targetTabId: 42, targetUrl: 'https://example.com/link' })", runtime.context)
  assert.equal(runtime.attempts.length, 1)
})

test('browser-control interaction cancels a guest handoff awaiting readiness', async () => {
  const runtime = prepareRuntime()
  const handoff = prepareGuestHandoff()
  await handoff.attempt()
  runtime.dispatch('pointerdown', 'BUTTON')
  handoff.makeReady()
  await handoff.attempt()
  assert.equal(handoff.pending.current, null)
  assert.equal(handoff.deliveries.length, 0)
})

test('observed navigation preserves an explicit guest handoff still awaiting readiness', () => {
  const runtime = prepareRuntime()
  vm.runInContext("scheduleActiveContentViewFocus({ reason: 'explicit-active-tab-focus', targetTabId: 42, targetUrl: 'radius://chat' })", runtime.context)
  const pending = runtime.pending.current
  const intent = getBrowserFocusIntent()
  assert.ok(pending)
  vm.runInContext("scheduleActiveContentViewFocus({ reason: 'observed-active-tab-navigation', targetTabId: 42, targetUrl: 'radius://chat/?id=conversation' })", runtime.context)
  assert.equal(runtime.pending.current, pending)
  assert.equal(getBrowserFocusIntent(), intent)
  assert.equal(runtime.attempts.length, 1)
})

test('cold and grouped creation reserve ownership before awaiting native acknowledgements', () => {
  const create = callbackSource('createActiveTab', '\n  const createOrAdoptActiveTab')
  assert.match(create, /const focusIntent = [\s\S]*requestBrowserFocus\([\s\S]*await workspaceModel\.createActiveTab/)
  assert.match(create, /focusIntent && isCurrentBrowserFocusIntent\(focusIntent\) &&[\s\S]*scheduleBlankTabAddressBarFocus/)
  assert.match(create, /else if \(focusIntent && isCurrentBrowserFocusIntent\(focusIntent\)\)[\s\S]*scheduleActiveContentViewFocus/)
  const grouped = callbackSource('addTabToGroupRight', '\n  const addTab =')
  assert.match(grouped, /const focusIntent = requestBrowserFocus\([\s\S]*await createActiveTab/)
  assert.match(grouped, /if \(!isCurrentBrowserFocusIntent\(focusIntent\)\)\s*return tabId;\s*cancelActiveAddressBarForTabLifecycle/)
})

test('sidechat focus consumes its request before the native acknowledgement arrives', async () => {
  const chatSource = readFileSync(new URL('../../src/renderer/features/chat/components/chat-surface.tsx', import.meta.url), 'utf8')
  const start = chatSource.indexOf('  const focusChatInput = React.useCallback(')
  const end = chatSource.indexOf('\n  React.useEffect(', start)
  assert.ok(start >= 0 && end > start)
  const dom = { focus() {} }
  let focusCalls = 0
  let onWindowFocus: (() => void) | null = null
  let acknowledge: (focused: boolean) => void = () => {}
  const acknowledgement = new Promise<boolean>((resolve) => { acknowledge = resolve })
  const context = vm.createContext({
    recordFocusDebug,
    React: { useCallback: (callback: unknown) => callback },
    getBrowserFocusIntent,
    requestBrowserFocus,
    isCurrentBrowserFocusIntent,
    subscribeBrowserFocusIntent,
    pendingChatInputFocusCleanupRef: { current: null },
    pendingChatInputFocusAttemptRef: { current: null },
    inputShellRef: { current: null },
    editorRef: { current: { view: { dom, focus: () => { focusCalls += 1 } } } },
    document: { hasFocus: () => true, activeElement: dom },
    window: {
      addEventListener: (_event: string, callback: () => void) => { onWindowFocus = callback },
      removeEventListener: () => { onWindowFocus = null },
      browserShell: { focusBrowserShellHost: () => acknowledgement },
    },
  })
  vm.runInContext(ts.transpileModule(chatSource.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText + '\nfocusChatInput()', context)
  const notifyFocus = onWindowFocus as (() => void) | null
  assert.ok(notifyFocus)
  notifyFocus()
  acknowledge(true)
  await acknowledgement
  assert.equal(focusCalls, 1)
})
