import test from 'node:test'
import assert from 'node:assert/strict'

import {
  collectNetworkCapture,
  disableAndClearNetworkCapture,
  installAndConfigureNetworkCapture,
  type RadiusNetworkCaptureState,
} from '../../src/main/features/browser-harness/user-runtime/facades/network-page-hook.ts'

type MockWindow = {
  fetch?: typeof fetch
  XMLHttpRequest?: typeof XMLHttpRequest
  __radiusNet?: RadiusNetworkCaptureState
}

type MockResponse = {
  url: string
  status: number
  ok: boolean
  headers: {
    get(name: string): string | null
  }
  clone(): MockResponse
  text(): Promise<string>
}

type MockXMLHttpRequestInstance = {
  __radiusUrl?: unknown
  status: number
  responseText: string
  responseURL: string
  open(method: string, url: string): void
  send(body?: unknown): void
  addEventListener(type: string, listener: () => void): void
  getResponseHeader(name: string): string | null
  setResponseHeader(name: string, value: string): void
  emitLoad(): void
}

type MockXMLHttpRequestConstructor = {
  new(): MockXMLHttpRequestInstance
  prototype: MockXMLHttpRequestInstance
  instances: MockXMLHttpRequestInstance[]
}

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')

function setMockWindow(windowValue: MockWindow): void {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: windowValue,
  })
}

function restoreWindow(): void {
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', originalWindowDescriptor)
  } else {
    Reflect.deleteProperty(globalThis, 'window')
  }
}

function createMockResponse(
  url: string,
  contentType: string,
  body: string,
  status = 200,
): MockResponse {
  return {
    url,
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get(name: string) {
        return name.toLowerCase() === 'content-type' ? contentType : null
      },
    },
    clone() {
      return createMockResponse(url, contentType, body, status)
    },
    async text() {
      return body
    },
  }
}

function createMockXMLHttpRequest(): MockXMLHttpRequestConstructor {
  class MockXMLHttpRequest implements MockXMLHttpRequestInstance {
    static instances: MockXMLHttpRequestInstance[] = []

    __radiusUrl?: unknown
    status = 0
    responseText = ''
    responseURL = ''
    private readonly headers = new Map<string, string>()
    private readonly listeners = new Map<string, Array<() => void>>()

    constructor() {
      MockXMLHttpRequest.instances.push(this)
    }

    open(_method: string, url: string): void {
      this.__radiusUrl = url
    }

    send(): void {}

    addEventListener(type: string, listener: () => void): void {
      const listeners = this.listeners.get(type) ?? []
      listeners.push(listener)
      this.listeners.set(type, listeners)
    }

    getResponseHeader(name: string): string | null {
      return this.headers.get(name.toLowerCase()) ?? null
    }

    setResponseHeader(name: string, value: string): void {
      this.headers.set(name.toLowerCase(), value)
    }

    emitLoad(): void {
      for (const listener of this.listeners.get('load') ?? []) listener()
    }
  }

  return MockXMLHttpRequest as unknown as MockXMLHttpRequestConstructor
}

test('network page hook installs once and reconfigures capture state', () => {
  const originalFetch = (async (url: RequestInfo | URL) => (
    createMockResponse(String(url), 'application/json', '{}') as unknown as Response
  )) as typeof fetch
  const MockXMLHttpRequest = createMockXMLHttpRequest()
  const mockWindow: MockWindow = {
    fetch: originalFetch,
    XMLHttpRequest: MockXMLHttpRequest as unknown as typeof XMLHttpRequest,
  }
  setMockWindow(mockWindow)

  try {
    assert.deepEqual(installAndConfigureNetworkCapture(['/api'], 10), {
      ok: true,
      patterns: ['/api'],
    })

    const wrappedFetch = mockWindow.fetch
    const wrappedOpen = MockXMLHttpRequest.prototype.open
    const wrappedSend = MockXMLHttpRequest.prototype.send

    assert.notEqual(wrappedFetch, originalFetch)
    assert.equal(mockWindow.__radiusNet?.max, 10)
    assert.equal(mockWindow.__radiusNet?.enabled, true)

    assert.deepEqual(installAndConfigureNetworkCapture(['/search'], 5), {
      ok: true,
      patterns: ['/search'],
    })
    assert.equal(mockWindow.fetch, wrappedFetch)
    assert.equal(MockXMLHttpRequest.prototype.open, wrappedOpen)
    assert.equal(MockXMLHttpRequest.prototype.send, wrappedSend)
    assert.deepEqual(mockWindow.__radiusNet?.patterns, ['/search'])
    assert.equal(mockWindow.__radiusNet?.max, 5)
  } finally {
    restoreWindow()
  }
})

test('network page hook captures matching text-like fetch responses', async () => {
  const responses = new Map([
    ['https://example.test/api/json', createMockResponse('https://example.test/api/json', 'application/json', '{"ok":true}')],
    ['https://example.test/api/text', createMockResponse('https://example.test/api/text', 'text/plain', 'plain')],
    ['https://example.test/api/js', createMockResponse('https://example.test/api/js', 'application/javascript', 'const ok = true')],
    ['https://example.test/api/xml', createMockResponse('https://example.test/api/xml', 'application/xml', '<ok />')],
    ['https://example.test/other', createMockResponse('https://example.test/other', 'application/json', '{"skip":true}')],
  ])
  const mockWindow: MockWindow = {
    fetch: (async (url: RequestInfo | URL) => {
      const response = responses.get(String(url))
      if (!response) throw new Error(`unexpected URL ${String(url)}`)
      return response as unknown as Response
    }) as typeof fetch,
  }
  setMockWindow(mockWindow)

  try {
    installAndConfigureNetworkCapture(['/api'], 10)
    await mockWindow.fetch?.('https://example.test/api/json')
    await mockWindow.fetch?.('https://example.test/api/text')
    await mockWindow.fetch?.('https://example.test/api/js')
    await mockWindow.fetch?.('https://example.test/api/xml')
    await mockWindow.fetch?.('https://example.test/other')

    const entries = collectNetworkCapture(false)
    assert.deepEqual(entries.map((entry) => entry.url), [
      'https://example.test/api/json',
      'https://example.test/api/text',
      'https://example.test/api/js',
      'https://example.test/api/xml',
    ])
    assert.deepEqual(entries.map((entry) => entry.body), [
      '{"ok":true}',
      'plain',
      'const ok = true',
      '<ok />',
    ])
  } finally {
    restoreWindow()
  }
})

test('network page hook respects max entries and truncates fetch bodies', async () => {
  const longBody = 'x'.repeat(20_050)
  const mockWindow: MockWindow = {
    fetch: (async (url: RequestInfo | URL) => (
      createMockResponse(String(url), 'text/plain', longBody) as unknown as Response
    )) as typeof fetch,
  }
  setMockWindow(mockWindow)

  try {
    installAndConfigureNetworkCapture(['/api'], 1)
    await mockWindow.fetch?.('https://example.test/api/one')
    await mockWindow.fetch?.('https://example.test/api/two')

    const entries = collectNetworkCapture(false)
    assert.equal(entries.length, 1)
    assert.equal(entries[0].url, 'https://example.test/api/one')
    assert.equal(entries[0].body.length, 20_000)
  } finally {
    restoreWindow()
  }
})

test('network page hook captures XHR load responses and responseURL fallback', () => {
  const MockXMLHttpRequest = createMockXMLHttpRequest()
  const mockWindow: MockWindow = {
    XMLHttpRequest: MockXMLHttpRequest as unknown as typeof XMLHttpRequest,
  }
  setMockWindow(mockWindow)

  try {
    installAndConfigureNetworkCapture(['/api'], 10)

    const xhr = new MockXMLHttpRequest()
    xhr.open('GET', 'https://example.test/api/open-url')
    xhr.status = 201
    xhr.responseText = '{"created":true}'
    xhr.setResponseHeader('content-type', 'application/json')
    xhr.send()
    xhr.emitLoad()

    const fallbackXhr = new MockXMLHttpRequest()
    fallbackXhr.open('GET', 'https://example.test/missing')
    Reflect.deleteProperty(fallbackXhr, '__radiusUrl')
    fallbackXhr.responseURL = 'https://example.test/api/response-url'
    fallbackXhr.status = 200
    fallbackXhr.responseText = '{"fallback":true}'
    fallbackXhr.setResponseHeader('content-type', 'application/json')
    fallbackXhr.send()
    fallbackXhr.emitLoad()

    assert.deepEqual(collectNetworkCapture(false).map((entry) => ({
      url: entry.url,
      status: entry.status,
      ok: entry.ok,
      body: entry.body,
    })), [
      {
        url: 'https://example.test/api/open-url',
        status: 201,
        ok: true,
        body: '{"created":true}',
      },
      {
        url: 'https://example.test/api/response-url',
        status: 200,
        ok: true,
        body: '{"fallback":true}',
      },
    ])
  } finally {
    restoreWindow()
  }
})

test('network page hook collect clears by default and stop disables capture', async () => {
  const mockWindow: MockWindow = {
    fetch: (async (url: RequestInfo | URL) => (
      createMockResponse(String(url), 'application/json', '{"ok":true}') as unknown as Response
    )) as typeof fetch,
  }
  setMockWindow(mockWindow)

  try {
    installAndConfigureNetworkCapture([], 10)
    await mockWindow.fetch?.('https://example.test/api/one')

    assert.equal(collectNetworkCapture(false).length, 1)
    assert.equal(collectNetworkCapture(true).length, 1)
    assert.equal(collectNetworkCapture(true).length, 0)

    await mockWindow.fetch?.('https://example.test/api/two')
    assert.equal(collectNetworkCapture(false).length, 1)

    assert.deepEqual(disableAndClearNetworkCapture(), { ok: true })
    await mockWindow.fetch?.('https://example.test/api/three')
    assert.equal(collectNetworkCapture(false).length, 0)
  } finally {
    restoreWindow()
  }
})
