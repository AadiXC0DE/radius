import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  RendererInternalPageProfileService,
} from '../../src/renderer/features/profiles/renderer-internal-page-profile-service.ts'

test('internal-page profile state follows the active native WebContents outside React', () => {
  const sent: Array<{ channel: string; payload: unknown }> = []
  const scheduled: Array<() => void> = []
  const cancelled: unknown[] = []
  let sourceListener: (() => void) | null = null
  let profileListener: (() => void) | null = null
  let readyListener: ((request: { browserTabId: number }) => void) | null = null
  let sourceReleases = 0
  let profileReleases = 0
  let readyReleases = 0
  let activeTabId: number | null = 7
  let currentProfile = {
    id: 'profile-1',
    color: 'blue',
    offTheRecord: false,
  }
  const webContents = {
    id: 7,
    internalPages: {
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload })
      },
    },
  }
  const snapshot = () => ({
    activeTabId,
    tabSlots: [],
    getWebContentsById: (tabId: number) => tabId === 7 ? webContents : null,
  } as unknown as NativeBrowserShellTabsSourceSnapshot)
  const service = new RendererInternalPageProfileService(
    {
      getSnapshot: () => ({ currentProfile }),
      subscribe: (listener) => {
        profileListener = listener
        return () => { profileReleases += 1 }
      },
    },
    {
      available: () => true,
      subscribeReady: (listener) => {
        readyListener = listener
        return () => { readyReleases += 1 }
      },
    },
    {
      cancel: (timer) => { cancelled.push(timer) },
      schedule: (callback) => {
        scheduled.push(callback)
        return callback as unknown as ReturnType<typeof setTimeout>
      },
    },
  )
  const owner = {}
  service.bind(owner, {
    getSnapshot: snapshot,
    subscribe: (listener) => {
      sourceListener = listener
      return () => { sourceReleases += 1 }
    },
  })

  assert.equal(sent.length, 1)
  assert.equal(sent[0]?.channel, 'profiles:updated')
  assert.deepEqual(sent[0]?.payload, {
    profileId: 'profile-1',
    colorId: 'blue',
    colorHex: '#7DAFEF',
    offTheRecord: false,
  })

  sourceListener?.()
  assert.equal(sent.length, 1)
  readyListener?.({ browserTabId: 7 })
  assert.equal(sent.length, 2)

  currentProfile = {
    id: 'profile-private',
    color: 'purple',
    offTheRecord: true,
  }
  profileListener?.()
  assert.equal(sent.length, 3)
  assert.equal((sent.at(-1)?.payload as { offTheRecord?: boolean }).offTheRecord, true)

  activeTabId = null
  sourceListener?.()
  for (const callback of scheduled.splice(0)) callback()
  assert.equal(sent.length, 3)

  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(sourceReleases, 1)
  assert.equal(profileReleases, 1)
  assert.equal(readyReleases, 1)
  assert.ok(cancelled.length > 0)
})

test('a new unfocused split terminal receives profile state on creation and after late readiness', () => {
  const sent: Array<{ id: number; colorHex: string }> = []
  const scheduled = new Map<ReturnType<typeof setTimeout>, () => void>()
  let sourceChanged = () => {}, profileChanged = () => {}
  let ready: (request: { browserTabId: number }) => void = () => {}
  let visibleIds = [1]
  let currentProfile = { id: 'work', color: 'blue', offTheRecord: false }
  const contents = [1, 2, 3].map(id => ({ id, internalPages: {
    send: (_channel: string, payload: { colorHex: string }) => sent.push({ id, colorHex: payload.colorHex }),
  } }))
  const service = new RendererInternalPageProfileService(
    { getSnapshot: () => ({ currentProfile }), subscribe: listener => { profileChanged = listener; return () => {} } },
    { available: () => true, subscribeReady: listener => { ready = listener; return () => {} } },
    { cancel: timer => { scheduled.delete(timer) }, schedule: callback => {
      const timer = callback as unknown as ReturnType<typeof setTimeout>
      scheduled.set(timer, () => { scheduled.delete(timer); callback() })
      return timer
    } },
  )
  const owner = {}
  service.bind(owner, {
    getSnapshot: () => ({ activeTabId: 1,
      tabSlots: [{ active: true, leaves: visibleIds.map(tabId => ({ tabId })) }],
      getWebContentsById: (id: number) => contents.find(wc => wc.id === id) ?? null,
    } as unknown as NativeBrowserShellTabsSourceSnapshot),
    subscribe: listener => { sourceChanged = listener; return () => {} },
  })
  try {
    sent.length = 0
    visibleIds = [1, 2]
    sourceChanged()
    assert.ok(sent.some(message => message.id === 2 && message.colorHex === '#7DAFEF'),
      'creating a split must initialize its unfocused terminal without a tab switch')
    for (const callback of [...scheduled.values()]) callback()
    sent.length = 0
    ready({ browserTabId: 2 })
    assert.ok(sent.some(message => message.id === 2 && message.colorHex === '#7DAFEF'),
      'page readiness must recover initial messages missed while its bundle loaded')
    sent.length = 0
    currentProfile = { ...currentProfile, color: 'purple' }
    profileChanged()
    assert.deepEqual(sent.map(message => message.id), [1, 2], 'every visible pane follows profile changes')
    assert.equal(sent[0].colorHex, sent[1].colorHex)
    assert.notEqual(sent[1].colorHex, '#7DAFEF')
    visibleIds = [1]
    sourceChanged()
    sent.length = 0
    ready({ browserTabId: 2 })
    for (const callback of [...scheduled.values()]) callback()
    assert.ok(sent.every(message => message.id === 1), 'hidden or removed panes do not receive stale retries')
  } finally { service.release(owner) }
  assert.equal(scheduled.size, 0)
})
