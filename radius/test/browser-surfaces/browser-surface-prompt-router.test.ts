import assert from 'node:assert/strict'
import test from 'node:test'
import type { BrowserShellJavaScriptDialogRequest } from '../../src/shared/dialogs/contracts.ts'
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

test('beforeunload stay response cancels the native close request', async () => {
  const dialogRequests: BrowserShellJavaScriptDialogRequest[] = []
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
    origin: 'https://example.test',
    payload: {
      browserSurface: { type: 'tab', ownerTabId: 42 },
      isReload: false,
      message: 'Leave this site?',
    },
  })

  assert.equal(respondToBrowserSurfacePrompt(prompt), true)
  await waitForAsyncPromptResponse()

  assert.deepEqual(dialogRequests, [{
    kind: 'beforeunload',
    origin: 'https://example.test',
    browserSurface: { type: 'tab', ownerTabId: 42 },
    message: 'Leave this site?',
    defaultValue: '',
    isReload: false,
  }])
  assert.deepEqual(responses, [{ accept: false }])
})

test('beforeunload falls back to allowing close when no dialog bridge is available', async () => {
  installBrowserShell({})
  const { prompt, responses } = createPrompt('js-beforeunload')

  assert.equal(respondToBrowserSurfacePrompt(prompt), true)
  await waitForAsyncPromptResponse()

  assert.deepEqual(responses, [{ accept: true }])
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
