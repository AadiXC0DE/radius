import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { CHAT_PAGE } from '../../src/shared/internal-pages/contracts/chat'
import {
  CONTENT_VIEW_PAGE_READY_EVENT,
  useContentViewPage,
} from '../../src/renderer/lib/internal-pages/use-content-view-page'
import type { ContentViewPageBridge } from '../../src/renderer/lib/internal-pages/types'

const repoRoot = resolve(import.meta.dirname, '../..')

type ProbeState = ReturnType<typeof useContentViewPage<typeof CHAT_PAGE>>

function setTestWindow(windowValue: unknown): void {
  ;(globalThis as { window?: unknown }).window = windowValue
}

function setTestDocument(documentValue: unknown): void {
  ;(globalThis as { document?: unknown }).document = documentValue
}

function readLatestProbeState(latest: ProbeState | null): ProbeState {
  assert.ok(latest)
  return latest
}

function createBridge() {
  const posted: Array<{ channel: string; payload: unknown }> = []
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  const bridge: ContentViewPageBridge = {
    info: {
      scheme: 'radius',
      url: 'radius://chat/',
      path: '/chat',
      pattern: '/chat',
      params: {},
      query: {},
      allowedEmbedderChannels: ['chat:snapshot'],
      allowedPageChannels: ['chat:attach-project', 'newtab:start-chat'],
    },
    postMessage(channel, payload) {
      posted.push({ channel, payload })
    },
    onMessage(channel, listener) {
      const bucket = listeners.get(channel) ?? new Set<(payload: unknown) => void>()
      bucket.add(listener)
      listeners.set(channel, bucket)
      return () => bucket.delete(listener)
    },
    offMessage(channel, listener) {
      listeners.get(channel)?.delete(listener)
    },
  }
  return { bridge, posted }
}

test('Radius Core contentview bridge announces readiness after installing window.contentViewPage', () => {
  const dom = new JSDOM('<!doctype html><head></head><body></body>', {
    url: 'radius://chat/',
    runScripts: 'outside-only',
  })
  const meta = dom.window.document.createElement('meta')
  meta.setAttribute('name', 'electron-contentview-page-config')
  meta.setAttribute('content', JSON.stringify({
    pattern: '/chat',
    params: {},
    allowedEmbedderChannels: ['chat:snapshot'],
    allowedPageChannels: ['chat:attach-project', 'newtab:start-chat'],
  }))
  dom.window.document.head.append(meta)

  let readyDetail: unknown = null
  dom.window.addEventListener(CONTENT_VIEW_PAGE_READY_EVENT, (event) => {
    readyDetail = (event as CustomEvent).detail
  })

  const bridgeScript = readFileSync(
    resolve(repoRoot, 'src/shared/radius-core-surfaces/bridge/contentview-bridge.js'),
    'utf8',
  )
  dom.window.eval(bridgeScript)

  const detail = readyDetail as { allowedPageChannels?: string[] } | null
  assert.ok(dom.window.contentViewPage)
  assert.deepEqual(Array.from(detail?.allowedPageChannels ?? []), ['chat:attach-project', 'newtab:start-chat'])
  assert.equal(dom.window.contentViewPage.info.url, 'radius://chat/')

  dom.window.close()
})

test('useContentViewPage adopts a bridge injected after first render', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'radius://chat/' })
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  const previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT

  setTestWindow(dom.window)
  setTestDocument(dom.window.document)
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

  try {
    let latest: ProbeState | null = null
    function Probe() {
      latest = useContentViewPage(CHAT_PAGE)
      return null
    }

    const rootElement = dom.window.document.getElementById('root')
    assert.ok(rootElement)
    const root = createRoot(rootElement)

    await act(async () => {
      root.render(React.createElement(Probe))
    })

    assert.equal(readLatestProbeState(latest).bridge, null)
    readLatestProbeState(latest).post('chat:attach-project', { requestId: 'before-bridge' })

    const { bridge, posted } = createBridge()
    dom.window.contentViewPage = bridge
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.CustomEvent(CONTENT_VIEW_PAGE_READY_EVENT))
    })

    assert.equal(readLatestProbeState(latest).bridge, bridge)
    assert.equal(readLatestProbeState(latest).info?.url, 'radius://chat/')

    readLatestProbeState(latest).post('chat:attach-project', { requestId: 'after-bridge' })
    assert.deepEqual(posted, [
      {
        channel: 'chat:attach-project',
        payload: { requestId: 'after-bridge' },
      },
    ])

    await act(async () => {
      root.unmount()
    })
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window
    } else {
      setTestWindow(previousWindow)
    }
    if (previousDocument === undefined) {
      delete (globalThis as { document?: unknown }).document
    } else {
      setTestDocument(previousDocument)
    }
    if (previousActEnvironment === undefined) {
      delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT
    } else {
      ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = previousActEnvironment
    }
    dom.window.close()
  }
})
