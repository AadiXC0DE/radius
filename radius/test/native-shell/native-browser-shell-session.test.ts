import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getRendererNativeBrowserShellId,
  NativeBrowserShellSession,
  NativeBrowserShellSessionController,
  type NativeBrowserShellTransport,
} from '../../src/renderer/features/native-shell/native-browser-shell-session.ts'
import {
  NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
  type NativeBrowserShellCommandResult,
  type NativeBrowserShellIntent,
  type NativeBrowserShellState,
} from '../../src/shared/native-shell/contracts.ts'

test('renderer native shell identity is stable outside React lifecycle', () => {
  const first = getRendererNativeBrowserShellId()
  const second = getRendererNativeBrowserShellId()
  assert.equal(second, first)
  assert.match(first, /^native-browser-shell:/)
})

function makeState(
  overrides: Partial<NativeBrowserShellState> = {},
): NativeBrowserShellState {
  return {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    revision: 1,
    nativeRevision: 2,
    nativeLayoutRevision: 3,
    shellId: 'native-session-test',
    profileName: 'Profile',
    accentColor: '#3366ff',
    dark: false,
    sidebarCollapsed: false,
    activeTabId: null,
    sidebarWidth: 220,
    sidebarMinimumWidth: 180,
    contentFullscreen: false,
    contentFullscreenWebContentsId: null,
    browserContentHidden: false,
    singlePaneLayout: {
      layoutRevision: 1,
      enabled: false,
      targetWebContentsId: null,
      bookmarksVisible: false,
      extensionToolbarVisible: false,
      terminalActionVisible: false,
      terminalActionEnabled: false,
      diffActionVisible: false,
      siteMenuVisible: false,
    },
    splitPaneToolbars: [],
    addressBarPresentation: {
      tabId: null,
      url: '',
      displayTitle: null,
      displaySubtitle: null,
      displayPathLabel: null,
      displayPathLabelTrailingSlash: false,
      loading: false,
      loadProgress: 1,
      zoomPercent: null,
      zoomSequence: null,
      zoomCommand: null,
      zoomOccurredAtMs: null,
    },
    nativeSplitControlEnabled: false,
    projectsCollapsed: false,
    tabs: [],
    tabGroups: [],
    tabSections: [],
    splitLayout: {
      slots: [],
      activeSlotId: null,
      focusedCellId: null,
    },
    ...overrides,
  }
}

function makeIntent(
  commandId: string,
  revisions: { workspace?: number; native?: number; layout?: number } = {},
): NativeBrowserShellIntent {
  return {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId,
    sourceRevision: revisions.workspace ?? 1,
    sourceNativeRevision: revisions.native ?? 2,
    sourceNativeLayoutRevision: revisions.layout ?? 3,
    shellId: 'native-session-test',
    action: 'new-tab',
  }
}

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

async function flushPromises(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

class FakeNativeBrowserShellTransport implements NativeBrowserShellTransport {
  readonly acknowledgements: NativeBrowserShellCommandResult[] = []
  readonly hiddenShellIds: string[] = []
  readonly shownStates: NativeBrowserShellState[] = []
  readonly updatedStates: NativeBrowserShellState[] = []
  listener: ((intent: NativeBrowserShellIntent) => void) | null = null
  showResult: Promise<boolean> = Promise.resolve(true)
  updateResult: Promise<boolean> = Promise.resolve(true)
  unsubscribeCount = 0

  acknowledgeCommand = async (result: NativeBrowserShellCommandResult): Promise<boolean> => {
    this.acknowledgements.push(result)
    return true
  }

  hide = async (shellId: string): Promise<boolean> => {
    this.hiddenShellIds.push(shellId)
    return true
  }

  onIntent = (listener: (intent: NativeBrowserShellIntent) => void): (() => void) => {
    this.listener = listener
    return () => {
      this.unsubscribeCount += 1
      if (this.listener === listener) this.listener = null
    }
  }

  show = (state: NativeBrowserShellState): Promise<boolean> => {
    this.shownStates.push(state)
    return this.showResult
  }

  update = (state: NativeBrowserShellState): Promise<boolean> => {
    this.updatedStates.push(state)
    return this.updateResult
  }

  emit(intent: NativeBrowserShellIntent): void {
    this.listener?.(intent)
  }
}

test('native shell session publishes the latest authoritative snapshot after attachment', async () => {
  const transport = new FakeNativeBrowserShellTransport()
  const pendingShow = deferred<boolean>()
  transport.showResult = pendingShow.promise
  let state = makeState()
  let willHideCount = 0
  const session = new NativeBrowserShellSession(transport, {
    shellId: state.shellId,
    getState: () => state,
    onIntent: async () => ({
      status: 'accepted',
      acceptedRevision: null,
      acceptedLayoutRevision: null,
      message: null,
    }),
    onUnavailable: () => assert.fail('session unexpectedly became unavailable'),
    onWillHide: () => { willHideCount += 1 },
  })

  session.start()
  state = makeState({ revision: 4, nativeRevision: 5, nativeLayoutRevision: 6 })
  session.publishState()
  assert.equal(transport.updatedStates.length, 0)

  pendingShow.resolve(true)
  await flushPromises()
  assert.equal(transport.shownStates[0]?.revision, 1)
  assert.equal(transport.updatedStates.at(-1)?.revision, 4)

  session.stop()
  await flushPromises()
  assert.deepEqual(transport.hiddenShellIds, ['native-session-test'])
  assert.equal(transport.unsubscribeCount, 1)
  assert.equal(willHideCount, 1)
})

test('native shell session rejects future intents and de-duplicates committed commands', async () => {
  const transport = new FakeNativeBrowserShellTransport()
  const state = makeState()
  const dispatched: string[] = []
  const session = new NativeBrowserShellSession(transport, {
    shellId: state.shellId,
    getState: () => state,
    onIntent: async (intent) => {
      dispatched.push(intent.commandId)
      return {
        status: 'accepted',
        acceptedRevision: 7,
        acceptedLayoutRevision: 8,
        message: null,
      }
    },
    onUnavailable: () => assert.fail('session unexpectedly became unavailable'),
  })

  session.start()
  await flushPromises()
  transport.emit(makeIntent('future', { native: state.nativeRevision + 1 }))
  transport.emit(makeIntent('accepted'))
  transport.emit(makeIntent('accepted'))
  await flushPromises()

  assert.deepEqual(dispatched, ['accepted'])
  assert.equal(transport.acknowledgements.length, 2)
  assert.deepEqual(
    transport.acknowledgements.map(({ commandId, status }) => ({ commandId, status })),
    [
      { commandId: 'future', status: 'rejected' },
      { commandId: 'accepted', status: 'accepted' },
    ],
  )
  assert.equal(transport.acknowledgements[1]?.acceptedRevision, 7)
  assert.equal(transport.acknowledgements[1]?.acceptedLayoutRevision, 8)
  session.stop()
})

test('native shell session reports dispatch and transport failures through one boundary', async () => {
  const transport = new FakeNativeBrowserShellTransport()
  const state = makeState()
  const unavailable: string[] = []
  const session = new NativeBrowserShellSession(transport, {
    shellId: state.shellId,
    getState: () => state,
    onIntent: async () => {
      throw new Error('mutation failed')
    },
    onUnavailable: (reason) => unavailable.push(reason),
  })

  session.start()
  await flushPromises()
  transport.emit(makeIntent('failure'))
  await flushPromises()
  assert.equal(transport.acknowledgements[0]?.status, 'failed')
  assert.equal(transport.acknowledgements[0]?.message, 'mutation failed')

  transport.updateResult = Promise.reject(new Error('native update failed'))
  state.revision += 1
  session.publishState()
  await flushPromises()
  session.publishState()
  await flushPromises()
  assert.deepEqual(unavailable, ['native update failed'])
  session.stop()
})

test('unchanged snapshots never cross IPC, but toolbar and revision changes do', async () => {
  const transport = new FakeNativeBrowserShellTransport()
  let state = makeState()
  const session = new NativeBrowserShellSession(transport, {
    shellId: state.shellId, getState: () => state,
    onIntent: async () => ({ status: 'accepted', acceptedRevision: null, acceptedLayoutRevision: null, message: null }),
    onUnavailable: reason => assert.fail(reason),
  })
  session.start(); await flushPromises()
  for (let i = 0; i < 120; i++) { state = { ...state }; session.publishState() }
  assert.equal(transport.updatedStates.length, 0)
  state = { ...state, profileName: 'Renamed Space' }
  session.publishState()
  assert.equal(transport.updatedStates.length, 1, 'leading update is immediate')
  await flushPromises()
  state = { ...state, nativeRevision: state.nativeRevision + 1 }
  session.publishState(); await flushPromises()
  assert.equal(transport.updatedStates.length, 2)
  session.stop()
})

test('an in-flight update coalesces to the latest state without delaying commands', async () => {
  const transport = new FakeNativeBrowserShellTransport()
  let state = makeState()
  let commands = 0
  const session = new NativeBrowserShellSession(transport, {
    shellId: state.shellId, getState: () => state,
    onIntent: async () => { commands++; return { status: 'accepted', acceptedRevision: null, acceptedLayoutRevision: null, message: null } },
    onUnavailable: reason => assert.fail(reason),
  })
  session.start(); await flushPromises()
  const pending = deferred<boolean>()
  transport.updateResult = pending.promise
  for (let revision = 2; revision <= 50; revision++) {
    state = { ...state, revision }; session.publishState()
  }
  assert.deepEqual(transport.updatedStates.map(value => value.revision), [2])
  transport.emit(makeIntent('while-updating'))
  await flushPromises()
  assert.equal(commands, 1)
  assert.equal(transport.acknowledgements.length, 1)
  transport.updateResult = Promise.resolve(true)
  pending.resolve(true); await flushPromises()
  assert.deepEqual(transport.updatedStates.map(value => value.revision), [2, 50])
  session.stop()
})

test('teardown discards queued state and rejects stale completion', async () => {
  const transport = new FakeNativeBrowserShellTransport()
  let state = makeState()
  const session = new NativeBrowserShellSession(transport, {
    shellId: state.shellId, getState: () => state,
    onIntent: async () => ({ status: 'accepted', acceptedRevision: null, acceptedLayoutRevision: null, message: null }),
    onUnavailable: reason => assert.fail(reason),
  })
  session.start(); await flushPromises()
  const pending = deferred<boolean>(); transport.updateResult = pending.promise
  state = { ...state, revision: 2 }; session.publishState()
  state = { ...state, revision: 3 }; session.publishState()
  session.stop(); pending.resolve(false); await flushPromises()
  assert.equal(transport.updatedStates.length, 1)
  transport.updateResult = Promise.resolve(true)
  session.start(); await flushPromises()
  assert.equal(transport.shownStates.at(-1)?.revision, 3)
  session.stop()
})

test('renderer-window controller keeps one session for ordinary publication changes', async () => {
  const transport = new FakeNativeBrowserShellTransport()
  const controller = new NativeBrowserShellSessionController(transport)
  const handled: string[] = []
  let state = makeState()

  controller.update({
    state,
    onIntent: async (intent) => {
      handled.push(`first:${intent.commandId}`)
      return {
        status: 'accepted',
        acceptedRevision: null,
        acceptedLayoutRevision: null,
        message: null,
      }
    },
    onUnavailable: () => assert.fail('controller unexpectedly became unavailable'),
  })
  await flushPromises()

  state = makeState({ revision: 4 })
  controller.update({
    state,
    onIntent: async (intent) => {
      handled.push(`latest:${intent.commandId}`)
      return {
        status: 'accepted',
        acceptedRevision: null,
        acceptedLayoutRevision: null,
        message: null,
      }
    },
    onUnavailable: () => assert.fail('controller unexpectedly became unavailable'),
  })
  transport.emit(makeIntent('updated-callback', { workspace: 4 }))
  await flushPromises()

  assert.equal(transport.shownStates.length, 1)
  assert.equal(transport.updatedStates.at(-1)?.revision, 4)
  assert.deepEqual(handled, ['latest:updated-callback'])

  controller.stop()
  await flushPromises()
  assert.deepEqual(transport.hiddenShellIds, ['native-session-test'])
})

test('renderer-window controller replaces the session only when shell identity changes', async () => {
  const transport = new FakeNativeBrowserShellTransport()
  const controller = new NativeBrowserShellSessionController(transport)
  const binding = {
    state: makeState(),
    onIntent: async () => ({
      status: 'accepted' as const,
      acceptedRevision: null,
      acceptedLayoutRevision: null,
      message: null,
    }),
    onUnavailable: () => assert.fail('controller unexpectedly became unavailable'),
  }

  controller.update(binding)
  await flushPromises()
  controller.update({
    ...binding,
    state: makeState({ shellId: 'native-session-test-2' }),
  })
  await flushPromises()

  assert.equal(transport.shownStates.length, 2)
  assert.deepEqual(transport.hiddenShellIds, ['native-session-test'])
  assert.equal(transport.unsubscribeCount, 1)

  controller.stop()
})
