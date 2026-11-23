import assert from 'node:assert/strict'
import test from 'node:test'
import type {
  BrowserShellJavaScriptDialogRequest,
  BrowserShellJavaScriptDialogResponse,
} from '../../src/shared/dialogs/contracts.ts'
import {
  respondToBrowserSurfacePrompt,
  type BrowserSurfacePromptRequest,
} from '../../src/renderer/features/browser-surfaces/browser-surface-prompt-router.ts'

function installBrowserShell(browserShell: Record<string, unknown>): void {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { browserShell },
  })
}

function createPrompt(
  kind: string,
  options: {
    id?: string
    defaultAction?: string
    origin?: string
    payload?: Record<string, unknown>
  } = {},
): {
  prompt: BrowserSurfacePromptRequest
  responses: unknown[]
} {
  const responses: unknown[] = []
  const prompt = new Event('prompt-request') as BrowserSurfacePromptRequest
  prompt.id = options.id
  prompt.kind = kind
  prompt.defaultAction = options.defaultAction
  prompt.origin = options.origin
  prompt.payload = options.payload
  prompt.respond = async (response?: unknown) => {
    responses.push(response)
  }
  return { prompt, responses }
}

function waitForAsyncPromptResponse(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => { resolve = settle })
  return { promise, resolve }
}

test('beforeunload stay response cancels the native close request', async () => {
  const dialogRequests: BrowserShellJavaScriptDialogRequest[] = []
  const trackedDialogIds: string[] = []
  let viewportTrackerStopped = false
  installBrowserShell({
    async showJavaScriptDialog(request: BrowserShellJavaScriptDialogRequest) {
      dialogRequests.push(request)
      return { action: 'cancel' }
    },
    async debugLog() {
      return true
    },
  })
  const { prompt, responses } = createPrompt('js-beforeunload', {
    id: 'native-prompt-42',
    origin: 'https://example.test',
    payload: {
      browserSurface: { type: 'tab', ownerTabId: 42 },
      isReload: false,
      message: 'Leave this site?',
    },
  })

  assert.equal(respondToBrowserSurfacePrompt(prompt, {
    ownerTabId: 42,
    pageViewportBounds: { x: 226, y: 44, width: 1048, height: 790 },
    keyboardActive: true,
    trackJavaScriptDialogViewport: (dialogId) => {
      trackedDialogIds.push(dialogId)
      return () => {
        viewportTrackerStopped = true
      }
    },
  }), true)
  await waitForAsyncPromptResponse()

  assert.deepEqual(dialogRequests, [{
    dialogId: 'javascript-dialog-beforeunload-native-prompt-42-1',
    kind: 'beforeunload',
    origin: 'https://example.test',
    ownerTabId: 42,
    presentationScope: 'page',
    browserSurface: { type: 'tab', ownerTabId: 42 },
    message: 'Leave this site?',
    defaultValue: '',
    isReload: false,
    pageViewportBounds: { x: 226, y: 44, width: 1048, height: 790 },
    keyboardActive: true,
  }])
  assert.deepEqual(trackedDialogIds, ['javascript-dialog-beforeunload-native-prompt-42-1'])
  assert.equal(viewportTrackerStopped, true)
  assert.deepEqual(responses, [{ accept: false }])
})

test('beforeunload cancels close when no dialog bridge is available', async () => {
  installBrowserShell({})
  const { prompt, responses } = createPrompt('js-beforeunload')

  assert.equal(respondToBrowserSurfacePrompt(prompt), true)
  await waitForAsyncPromptResponse()

  assert.deepEqual(responses, [{ accept: false }])
})

test('beforeunload delivery failure cancels once and permits a fresh prompt', async () => {
  installBrowserShell({ showJavaScriptDialog: async () => { throw new Error('owner unavailable') } })
  const first = createPrompt('js-beforeunload', { id: 'lost-owner' })
  respondToBrowserSurfacePrompt(first.prompt, { ownerTabId: 17 })
  await waitForAsyncPromptResponse()
  assert.deepEqual(first.responses, [{ accept: false }])
  installBrowserShell({ showJavaScriptDialog: async () => ({ action: 'accept' }) })
  const retry = createPrompt('js-beforeunload', { id: 'fresh-owner' })
  respondToBrowserSurfacePrompt(retry.prompt, { ownerTabId: 17 })
  await waitForAsyncPromptResponse()
  assert.deepEqual(retry.responses, [{ accept: true }])
})

for (const kind of ['js-alert', 'js-confirm', 'js-prompt', 'js-beforeunload']) {
  test(`${kind}: duplicate delivery creates one overlay, tracker and native response`, async () => {
    const decision = deferred<BrowserShellJavaScriptDialogResponse>()
    const acknowledgement = deferred<void>()
    const requests: BrowserShellJavaScriptDialogRequest[] = []
    let trackingStarted = 0
    let trackingStopped = 0
    let responded = 0
    installBrowserShell({
      showJavaScriptDialog: (request: BrowserShellJavaScriptDialogRequest) => {
        requests.push(request)
        return decision.promise
      },
    })
    const first = createPrompt(kind, { id: 'same-native-request' })
    first.prompt.respond = () => { responded += 1; return acknowledgement.promise }
    const repeated = createPrompt(kind, { id: 'same-native-request' })
    const context = {
      ownerTabId: 42,
      keyboardActive: false,
      trackJavaScriptDialogViewport: () => {
        trackingStarted += 1
        return () => { trackingStopped += 1 }
      },
    }
    respondToBrowserSurfacePrompt(first.prompt, context)
    respondToBrowserSurfacePrompt(first.prompt, context)
    respondToBrowserSurfacePrompt(repeated.prompt, context)
    assert.equal(requests.length, 1)
    assert.equal(requests[0].presentationScope, 'page')
    assert.equal(requests[0].keyboardActive, false)
    assert.equal(trackingStarted, 1)
    decision.resolve({ action: 'accept', value: 'test' })
    await waitForAsyncPromptResponse()

    // Keep the claim until native acknowledgement, not merely UI dismissal.
    respondToBrowserSurfacePrompt(createPrompt(kind, { id: 'same-native-request' }).prompt, context)
    assert.equal(requests.length, 1)
    assert.equal(responded, 1)
    acknowledgement.resolve()
    await waitForAsyncPromptResponse()
    assert.equal(trackingStopped, 1)
    assert.deepEqual(repeated.responses, [])
    respondToBrowserSurfacePrompt(first.prompt, context)
    assert.equal(requests.length, 1, 'a settled event cannot be handled again')

    const next = createPrompt(kind, { id: 'next-native-request' })
    respondToBrowserSurfacePrompt(next.prompt, context)
    await waitForAsyncPromptResponse()
    assert.equal(requests.length, 2, 'a later genuine dialog must still open')
    assert.equal(next.responses.length, 1)
    assert.equal(trackingStarted, 2)
    assert.equal(trackingStopped, 2)
  })
}

test('split panes with the same native prompt id remain independent', async () => {
  const decisions = [deferred<BrowserShellJavaScriptDialogResponse>(), deferred<BrowserShellJavaScriptDialogResponse>()]
  const requests: BrowserShellJavaScriptDialogRequest[] = []
  installBrowserShell({
    showJavaScriptDialog: (request: BrowserShellJavaScriptDialogRequest) => {
      requests.push(request)
      return decisions[requests.length - 1].promise
    },
  })
  const left = createPrompt('js-alert', { id: 'native-request' })
  const right = createPrompt('js-alert', { id: 'native-request' })
  respondToBrowserSurfacePrompt(left.prompt, {
    ownerTabId: 1, keyboardActive: true,
    pageViewportBounds: { x: 0, y: 44, width: 400, height: 600 },
  })
  respondToBrowserSurfacePrompt(right.prompt, {
    ownerTabId: 2, keyboardActive: false,
    pageViewportBounds: { x: 400, y: 44, width: 400, height: 600 },
  })
  assert.equal(requests.length, 2)
  assert.notEqual(requests[0].dialogId, requests[1].dialogId)
  assert.deepEqual(requests.map(request => [request.ownerTabId, request.presentationScope, request.keyboardActive]), [
    [1, 'page', true], [2, 'page', false],
  ])
  decisions[0].resolve({ action: 'accept' })
  await waitForAsyncPromptResponse()
  assert.deepEqual(left.responses, [{ accept: true }])
  assert.deepEqual(right.responses, [])
  decisions[1].resolve({ action: 'accept' })
  await waitForAsyncPromptResponse()
  assert.deepEqual(right.responses, [{ accept: true }])
})

test('id-less prompt events deduplicate by identity without merging distinct alerts', async () => {
  const decision = deferred<BrowserShellJavaScriptDialogResponse>()
  let shown = 0
  installBrowserShell({ showJavaScriptDialog: () => { shown += 1; return decision.promise } })
  const first = createPrompt('js-alert')
  const second = createPrompt('js-alert')
  respondToBrowserSurfacePrompt(first.prompt)
  respondToBrowserSurfacePrompt(first.prompt)
  respondToBrowserSurfacePrompt(second.prompt)
  assert.equal(shown, 2)
  decision.resolve({ action: 'accept' })
  await waitForAsyncPromptResponse()
  assert.deepEqual(first.responses, [{ accept: true }])
  assert.deepEqual(second.responses, [{ accept: true }])
})

test('failed native acknowledgement is never retried with a fallback response', async () => {
  let responded = 0
  let stopped = 0
  installBrowserShell({ showJavaScriptDialog: async () => ({ action: 'accept' }) })
  const { prompt } = createPrompt('js-confirm', { id: 'reject-response' })
  prompt.respond = async () => { responded += 1; throw new Error('Owner already closed') }
  respondToBrowserSurfacePrompt(prompt, {
    ownerTabId: 42,
    trackJavaScriptDialogViewport: () => () => { stopped += 1 },
  })
  await waitForAsyncPromptResponse()
  assert.equal(responded, 1)
  assert.equal(stopped, 1)
})

test('show failures answer once and release the in-flight claim', async () => {
  installBrowserShell({ showJavaScriptDialog: () => { throw new Error('Bridge unavailable') } })
  const first = createPrompt('js-confirm', { id: 'failed-show' })
  respondToBrowserSurfacePrompt(first.prompt, { ownerTabId: 42 })
  respondToBrowserSurfacePrompt(first.prompt, { ownerTabId: 42 })
  await waitForAsyncPromptResponse()
  assert.deepEqual(first.responses, [{ accept: false }])
  let shown = 0
  installBrowserShell({ showJavaScriptDialog: async () => { shown += 1; return { action: 'accept' } } })
  const next = createPrompt('js-confirm', { id: 'failed-show' })
  respondToBrowserSurfacePrompt(next.prompt, { ownerTabId: 42 })
  await waitForAsyncPromptResponse()
  assert.equal(shown, 1)
  assert.deepEqual(next.responses, [{ accept: true }])
})

test('unsupported prompts receive an explicit conservative response', async () => {
  installBrowserShell({
    async debugLog() {
      return true
    },
  })
  const { prompt, responses } = createPrompt('payment-request')

  assert.equal(respondToBrowserSurfacePrompt(prompt), true)
  await waitForAsyncPromptResponse()

  assert.deepEqual(responses, [{ accept: false }])
})

test('external protocol prompt resolves from the dialog bridge decision', async () => {
  const dialogRequests: unknown[] = []
  installBrowserShell({
    async showExternalProtocolDialog(request: unknown) {
      dialogRequests.push(request)
      return { action: 'open' }
    },
    async debugLog() {
      return true
    },
  })
  const { prompt, responses } = createPrompt('nav-external-protocol', {
    origin: 'https://app.slack.com',
    payload: {
      url: 'slack://signin?team=T123',
      scheme: 'slack',
      initiatingOrigin: 'https://app.slack.com',
      browserSurface: { type: 'external-protocol-dialog' },
    },
  })

  assert.equal(respondToBrowserSurfacePrompt(prompt), true)
  await waitForAsyncPromptResponse()

  assert.deepEqual(dialogRequests, [{
    origin: 'https://app.slack.com',
    url: 'slack://signin?team=T123',
    scheme: 'slack',
    initiatingOrigin: 'https://app.slack.com',
    browserSurface: { type: 'external-protocol-dialog' },
  }])
  assert.deepEqual(responses, [{ accept: true, rememberChoice: false }])
})

test('background SSL certificate prompts are denied without opening a dialog', async () => {
  let securityDialogShown = false
  installBrowserShell({
    async showSecurityInterstitial() {
      securityDialogShown = true
      return { action: 'proceed' }
    },
    async debugLog() {
      return true
    },
  })
  const { prompt, responses } = createPrompt('interstitial-ssl-error', {
    origin: 'https://x.com',
    payload: {
      url: 'https://sync.programmatic.ai/pixel',
      certError: 'net::ERR_CERT_COMMON_NAME_INVALID',
      isMainFrameRequest: false,
    },
  })

  assert.equal(respondToBrowserSurfacePrompt(prompt), true)
  await waitForAsyncPromptResponse()

  assert.equal(securityDialogShown, false)
  assert.deepEqual(responses, [{ proceed: false }])
})

test('main-frame SSL certificate prompts still use the security dialog bridge', async () => {
  const dialogRequests: unknown[] = []
  installBrowserShell({
    async showSecurityInterstitial(request: unknown) {
      dialogRequests.push(request)
      return { action: 'proceed' }
    },
    async debugLog() {
      return true
    },
  })
  const { prompt, responses } = createPrompt('interstitial-ssl-error', {
    origin: 'https://self-signed.test',
    payload: {
      url: 'https://self-signed.test',
      certError: 'net::ERR_CERT_AUTHORITY_INVALID',
      isMainFrameRequest: true,
      strictEnforcement: false,
    },
  })

  assert.equal(respondToBrowserSurfacePrompt(prompt), true)
  await waitForAsyncPromptResponse()

  assert.deepEqual(dialogRequests, [{
    kind: 'ssl-error',
    origin: 'https://self-signed.test',
    browserSurface: undefined,
    url: 'https://self-signed.test',
    certError: 'net::ERR_CERT_AUTHORITY_INVALID',
    certInfo: undefined,
    isMainFrameRequest: true,
    strictEnforcement: false,
    loginUrl: '',
    fallbackUrl: '',
    upgradedUrl: '',
    mode: '',
    netErrorCode: 0,
    formAction: '',
    sourceOrigin: '',
    threat: '',
    suggestedUrl: '',
    lookalikeTarget: '',
  }])
  assert.deepEqual(responses, [{ proceed: true }])
})
