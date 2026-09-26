import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererOmniboxChromiumSessionService,
  type OmniboxCapableWebContents,
  type OmniboxResultChangedEvent,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-chromium-session-service.ts'

const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

function createHarness() {
  const events: string[] = []
  let resultListener: ((event: OmniboxResultChangedEvent) => void) | null = null
  let resolveStart: ((value: { sessionId: string }) => void) | null = null
  const target = {
    id: 41,
    ensureEventClientBinding: () => events.push('bind'),
    omnibox: {
      startSession: () => new Promise<{ sessionId: string }>((resolve) => {
        resolveStart = resolve
      }),
      updateSessionInput: (sessionId: string, input: string) => {
        events.push(`input:${sessionId}:${input}`)
      },
      onResultChanged: (listener: (event: OmniboxResultChangedEvent) => void) => {
        resultListener = listener
        events.push('subscribe')
        return () => events.push('unsubscribe')
      },
      stopSession: (sessionId: string) => events.push(`stop:${sessionId}`),
      closeSession: (sessionId: string) => events.push(`close:${sessionId}`),
      setSelection: (sessionId: string) => events.push(`selection:${sessionId}`),
      activateKeyword: (sessionId: string) => events.push(`keyword:${sessionId}`),
      suggest: async () => ({ requestId: '', suggestions: [] }),
    },
  } as unknown as OmniboxCapableWebContents
  const errors: unknown[] = []
  const service = new RendererOmniboxChromiumSessionService({
    now: () => 1,
    recordDuration: () => undefined,
    recordEvent: () => undefined,
    reportError: (_message, detail) => errors.push(detail),
  })
  return {
    errors,
    events,
    resolveStart: (sessionId: string) => resolveStart?.({ sessionId }),
    result: (event: OmniboxResultChangedEvent) => resultListener?.(event),
    service,
    target,
  }
}

test('session transport binds once, forwards matching results, and owns commands', async () => {
  const harness = createHarness()
  const results: string[] = []
  assert.equal(harness.service.start({
    promptId: 'prompt-a',
    target: harness.target,
    currentUrl: 'https://example.com',
    maxResults: 8,
    initialInput: 'exa',
    isPromptCurrent: () => true,
    onResult: (event) => results.push(event.result.requestId),
    onStarted: () => harness.service.updateInput('exa', {}),
    onFallback: () => assert.fail('unexpected fallback'),
  }), true)
  harness.resolveStart('session-a')
  await flush()

  harness.result({ sessionId: 'other', result: { requestId: 'ignored', suggestions: [] } })
  harness.result({ sessionId: 'session-a', result: { requestId: 'accepted', suggestions: [] } })
  await flush()
  assert.deepEqual(results, ['accepted'])
  assert.equal(harness.service.setSelection({ line: 0 }), true)
  assert.equal(harness.service.activateKeyword({ line: 0 }), true)
  harness.service.stop()

  assert.deepEqual(harness.events, [
    'bind',
    'subscribe',
    'input:session-a:exa',
    'selection:session-a',
    'keyword:session-a',
    'unsubscribe',
    'stop:session-a',
    'close:session-a',
  ])
})

test('a stopped in-flight session closes its late native result without subscribing', async () => {
  const harness = createHarness()
  harness.service.start({
    promptId: 'prompt-a',
    target: harness.target,
    currentUrl: '',
    maxResults: 8,
    initialInput: '',
    isPromptCurrent: () => true,
    onResult: () => undefined,
    onFallback: () => assert.fail('unexpected fallback'),
  })
  harness.service.stop()
  harness.resolveStart('late-session')
  await flush()

  assert.deepEqual(harness.events, ['bind', 'close:late-session'])
  assert.equal(harness.service.hasSession(), false)
})

test('session start failure falls back only while its prompt remains current', async () => {
  const fallbackErrors: unknown[] = []
  const target = {
    id: 7,
    ensureEventClientBinding: () => undefined,
    omnibox: {
      startSession: async () => { throw new Error('start failed') },
      updateSessionInput: () => undefined,
      onResultChanged: () => () => undefined,
      suggest: async () => ({ requestId: '', suggestions: [] }),
    },
  } as unknown as OmniboxCapableWebContents
  const service = new RendererOmniboxChromiumSessionService({
    now: () => 1,
    recordDuration: () => undefined,
    recordEvent: () => undefined,
    reportError: () => undefined,
  })

  service.start({
    promptId: 'current',
    target,
    currentUrl: '',
    maxResults: 8,
    initialInput: '',
    isPromptCurrent: (promptId) => promptId === 'current',
    onResult: () => undefined,
    onFallback: (error) => fallbackErrors.push(error),
  })
  await flush()
  assert.equal(fallbackErrors.length, 1)

  service.start({
    promptId: 'stale',
    target,
    currentUrl: '',
    maxResults: 8,
    initialInput: '',
    isPromptCurrent: () => false,
    onResult: () => undefined,
    onFallback: (error) => fallbackErrors.push(error),
  })
  await flush()
  assert.equal(fallbackErrors.length, 1)
})
