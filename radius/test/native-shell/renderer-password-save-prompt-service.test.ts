import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererPasswordSavePromptService,
  passwordSaveDecisionFromNative,
  passwordSavePromptHostFromOrigin,
  type RendererPasswordSavePromptHost,
} from '../../src/renderer/features/passwords/renderer-password-save-prompt-service.ts'
import {
  BROWSER_PASSWORD_SAVE_REQUEST_EVENT,
  type BrowserPasswordSavePromptRequest,
  type PasswordSaveDecision,
} from '../../src/renderer/features/passwords/password-save-prompt-request.ts'
import type { PasswordSavePromptDecision } from '../../src/shared/password-save-prompt/contracts.ts'

class FakeWebContents extends EventTarget {}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => { resolve = next })
  return { promise, resolve }
}

function request(
  id: string,
  webContents: FakeWebContents,
  decisions: PasswordSaveDecision[],
): BrowserPasswordSavePromptRequest {
  return {
    id,
    webContents: webContents as never,
    origin: 'https://accounts.example.test/login',
    username: 'radius@example.test',
    isUpdate: false,
    resolve: (decision) => decisions.push(decision),
  }
}

test('password prompt helpers preserve the shared decision and host contract', () => {
  assert.equal(passwordSavePromptHostFromOrigin('https://accounts.example.test/login'), 'accounts.example.test')
  assert.equal(passwordSavePromptHostFromOrigin('not a url'), 'not a url')
  assert.equal(passwordSaveDecisionFromNative('save'), 'save')
  assert.equal(passwordSaveDecisionFromNative('never'), 'never')
  assert.equal(passwordSaveDecisionFromNative('dismiss'), 'decline')
})

test('renderer password prompt service owns replacement and destruction without React', async () => {
  const previousWindow = globalThis.window
  const eventTarget = new EventTarget()
  Object.assign(globalThis, { window: eventTarget })
  const decisions: PasswordSaveDecision[] = []
  const hidden: string[] = []
  const shown: string[] = []
  const responses = new Map<string, ReturnType<typeof deferred<PasswordSavePromptDecision>>>()
  const host: RendererPasswordSavePromptHost = {
    hide: async ({ promptId }) => {
      hidden.push(promptId)
      return true
    },
    isNativeAvailable: async () => true,
    resolveAppearance: () => 'dark',
    resolveOverlayRect: () => ({ x: 0, y: 0, width: 900, height: 700 }),
    show: (payload) => {
      shown.push(payload.promptId)
      const response = deferred<PasswordSavePromptDecision>()
      responses.set(payload.promptId, response)
      return response.promise
    },
  }
  const service = new RendererPasswordSavePromptService(host)
  const firstContents = new FakeWebContents()
  const secondContents = new FakeWebContents()
  try {
    service.start()
    service.start()
    eventTarget.dispatchEvent(new CustomEvent(BROWSER_PASSWORD_SAVE_REQUEST_EVENT, {
      detail: request('first', firstContents, decisions),
    }))
    await Promise.resolve()
    eventTarget.dispatchEvent(new CustomEvent(BROWSER_PASSWORD_SAVE_REQUEST_EVENT, {
      detail: request('second', secondContents, decisions),
    }))
    await Promise.resolve()

    assert.deepEqual(decisions, ['decline'])
    assert.deepEqual(hidden, ['first'])
    assert.deepEqual(shown, ['first', 'second'])

    secondContents.dispatchEvent(new Event('destroyed'))
    await Promise.resolve()
    assert.deepEqual(decisions, ['decline', 'decline'])
    assert.deepEqual(hidden, ['first', 'second'])

    responses.get('first')?.resolve('save')
    responses.get('second')?.resolve('never')
    await Promise.resolve()
    assert.deepEqual(decisions, ['decline', 'decline'])
  } finally {
    service.stop()
    Object.assign(globalThis, { window: previousWindow })
  }
})

test('unavailable native presentation declines securely', async () => {
  const previousWindow = globalThis.window
  const eventTarget = new EventTarget()
  Object.assign(globalThis, { window: eventTarget })
  const decisions: PasswordSaveDecision[] = []
  let showCount = 0
  const service = new RendererPasswordSavePromptService({
    hide: async () => true,
    isNativeAvailable: async () => false,
    resolveAppearance: () => 'light',
    resolveOverlayRect: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    show: async () => {
      showCount += 1
      return 'save'
    },
  })
  try {
    service.start()
    eventTarget.dispatchEvent(new CustomEvent(BROWSER_PASSWORD_SAVE_REQUEST_EVENT, {
      detail: request('unavailable', new FakeWebContents(), decisions),
    }))
    await Promise.resolve()
    await Promise.resolve()
    assert.deepEqual(decisions, ['decline'])
    assert.equal(showCount, 0)
  } finally {
    service.stop()
    Object.assign(globalThis, { window: previousWindow })
  }
})
