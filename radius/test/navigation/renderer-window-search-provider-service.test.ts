import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererWindowSearchProviderService,
  type RendererSearchProviderWebContents,
} from '../../src/renderer/features/navigation/services/renderer-window-search-provider-service.ts'
import type {
  NativeSearchEnginesInfo,
  SearchProvider,
} from '../../src/shared/navigation/intent.ts'

const FALLBACK_A: SearchProvider = {
  id: 'fallback-a',
  name: 'Fallback A',
  searchUrlTemplate: 'https://fallback-a.example/?q={searchTerms}',
}

const FALLBACK_B: SearchProvider = {
  id: 'fallback-b',
  name: 'Fallback B',
  searchUrlTemplate: 'https://fallback-b.example/?q={searchTerms}',
}

const EMPTY_INFO: NativeSearchEnginesInfo = {
  actives: [],
  defaults: [],
  extensions: [],
  others: [],
}

const DUCKDUCKGO_INFO: NativeSearchEnginesInfo = {
  ...EMPTY_INFO,
  defaults: [{
    default: true,
    displayName: 'DuckDuckGo',
    keyword: 'duckduckgo.com',
    url: 'https://duckduckgo.com/?q={searchTerms}',
  }],
}

function deferred<T>() {
  let reject!: (reason?: unknown) => void
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

async function settle(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

function createWebContents(
  getEngines: () => Promise<NativeSearchEnginesInfo | undefined>,
) {
  const listeners = new Set<(event: Event) => void>()
  let getCount = 0
  let startCount = 0
  let stopCount = 0
  const webContents: RendererSearchProviderWebContents = {
    addEventListener: (type, listener) => {
      if (type === 'search-engines-changed') listeners.add(listener)
    },
    removeEventListener: (type, listener) => {
      if (type === 'search-engines-changed') listeners.delete(listener)
    },
    search: {
      getEngines: () => {
        getCount += 1
        return getEngines()
      },
      startListening: () => { startCount += 1 },
      stopListening: () => { stopCount += 1 },
    },
  }
  return {
    emit: (info?: NativeSearchEnginesInfo) => {
      const event = { info } as Event & { info?: NativeSearchEnginesInfo }
      for (const listener of listeners) listener(event)
    },
    get getCount() { return getCount },
    get listenerCount() { return listeners.size },
    get startCount() { return startCount },
    get stopCount() { return stopCount },
    webContents,
  }
}

test('publishes the fallback immediately, then replaces it with the native provider', async () => {
  const initial = deferred<NativeSearchEnginesInfo | undefined>()
  const native = createWebContents(() => initial.promise)
  const service = new RendererWindowSearchProviderService()
  const owner = {}
  const revisions: number[] = []
  service.subscribe(() => revisions.push(service.getSnapshot().revision))

  assert.equal(service.update(owner, {
    fallbackProvider: FALLBACK_A,
    webContents: native.webContents,
  }), FALLBACK_A)
  assert.equal(service.getProvider(owner), FALLBACK_A)
  assert.equal(native.startCount, 1)
  assert.equal(native.listenerCount, 1)
  assert.equal(native.getCount, 1)

  initial.resolve(DUCKDUCKGO_INFO)
  await settle()

  assert.deepEqual(service.getProvider(owner), {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    searchUrlTemplate: 'https://duckduckgo.com/?q={searchTerms}',
  })
  assert.deepEqual(revisions, [1, 2])

  assert.equal(service.release(owner), true)
  assert.equal(native.listenerCount, 0)
  assert.equal(native.stopCount, 1)
  assert.equal(service.getProvider(owner), null)
})

test('shares native observation while retaining an independent fallback per owner', async () => {
  const native = createWebContents(async () => EMPTY_INFO)
  const service = new RendererWindowSearchProviderService()
  const ownerA = {}
  const ownerB = {}

  service.update(ownerA, {
    fallbackProvider: FALLBACK_A,
    webContents: native.webContents,
  })
  service.update(ownerB, {
    fallbackProvider: FALLBACK_B,
    webContents: native.webContents,
  })
  await settle()

  assert.equal(native.startCount, 1)
  assert.equal(native.listenerCount, 1)
  assert.deepEqual(service.getProvider(ownerA), FALLBACK_A)
  assert.deepEqual(service.getProvider(ownerB), FALLBACK_B)

  const readsBeforeEvent = native.getCount
  native.emit(DUCKDUCKGO_INFO)
  assert.deepEqual(service.getProvider(ownerA), service.getProvider(ownerB))
  assert.equal(native.getCount, readsBeforeEvent)

  native.emit(EMPTY_INFO)
  assert.deepEqual(service.getProvider(ownerA), FALLBACK_A)
  assert.deepEqual(service.getProvider(ownerB), FALLBACK_B)

  service.release(ownerA)
  assert.equal(native.stopCount, 0)
  assert.equal(native.listenerCount, 1)
  service.release(ownerB)
  assert.equal(native.stopCount, 1)
  assert.equal(native.listenerCount, 0)
})

test('reference-counts native listening across independent window services', () => {
  const native = createWebContents(async () => EMPTY_INFO)
  const firstService = new RendererWindowSearchProviderService()
  const secondService = new RendererWindowSearchProviderService()
  const firstOwner = {}
  const secondOwner = {}

  firstService.update(firstOwner, {
    fallbackProvider: FALLBACK_A,
    webContents: native.webContents,
  })
  secondService.update(secondOwner, {
    fallbackProvider: FALLBACK_B,
    webContents: native.webContents,
  })

  assert.equal(native.startCount, 1)
  assert.equal(native.listenerCount, 2)
  firstService.release(firstOwner)
  assert.equal(native.stopCount, 0)
  secondService.release(secondOwner)
  assert.equal(native.stopCount, 1)
})

test('re-resolves an empty native snapshot when the owner fallback changes', async () => {
  const native = createWebContents(async () => EMPTY_INFO)
  const service = new RendererWindowSearchProviderService()
  const owner = {}

  service.update(owner, {
    fallbackProvider: FALLBACK_A,
    webContents: native.webContents,
  })
  await settle()
  assert.deepEqual(service.getProvider(owner), FALLBACK_A)

  assert.deepEqual(service.update(owner, {
    fallbackProvider: FALLBACK_B,
    webContents: native.webContents,
  }), FALLBACK_B)
  await settle()

  assert.deepEqual(service.getProvider(owner), FALLBACK_B)
  assert.equal(native.getCount, 2)
  assert.equal(native.startCount, 1)
  assert.equal(native.listenerCount, 1)
})

test('refetches events without snapshots and falls back when the refresh fails', async () => {
  const refreshFailure = deferred<NativeSearchEnginesInfo | undefined>()
  let nextRead: Promise<NativeSearchEnginesInfo | undefined> = Promise.resolve(DUCKDUCKGO_INFO)
  const native = createWebContents(() => nextRead)
  const service = new RendererWindowSearchProviderService()
  const owner = {}

  service.update(owner, {
    fallbackProvider: FALLBACK_A,
    webContents: native.webContents,
  })
  await settle()
  assert.equal(service.getProvider(owner)?.id, 'duckduckgo')

  nextRead = refreshFailure.promise
  native.emit()
  assert.equal(native.getCount, 2)
  refreshFailure.reject(new Error('native search snapshot unavailable'))
  await settle()

  assert.equal(service.getProvider(owner), FALLBACK_A)
})

test('ignores an obsolete native read after the owner retargets', async () => {
  const staleRead = deferred<NativeSearchEnginesInfo | undefined>()
  const first = createWebContents(() => staleRead.promise)
  const second = createWebContents(async () => EMPTY_INFO)
  const service = new RendererWindowSearchProviderService()
  const owner = {}

  service.update(owner, {
    fallbackProvider: FALLBACK_A,
    webContents: first.webContents,
  })
  service.update(owner, {
    fallbackProvider: FALLBACK_B,
    webContents: second.webContents,
  })
  await settle()

  assert.equal(first.stopCount, 1)
  assert.equal(first.listenerCount, 0)
  assert.equal(service.getProvider(owner), FALLBACK_B)

  staleRead.resolve(DUCKDUCKGO_INFO)
  await settle()
  assert.equal(service.getProvider(owner), FALLBACK_B)
})

test('uses the fallback without subscribing when the native search API is unavailable', () => {
  const service = new RendererWindowSearchProviderService()
  const owner = {}
  const webContents: RendererSearchProviderWebContents = {}

  assert.equal(service.update(owner, {
    fallbackProvider: FALLBACK_A,
    webContents,
  }), FALLBACK_A)
  assert.equal(service.getProvider(owner), FALLBACK_A)
  assert.equal(service.release(owner), true)
  assert.equal(service.release(owner), false)
})
