import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeSplitResizeSessionService,
} from '../../src/renderer/features/native-shell/native-split-resize-session-service.ts'
import {
  NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
  type NativeBrowserShellIntent,
} from '../../src/shared/native-shell/contracts.ts'

type ResizeIntent = Extract<NativeBrowserShellIntent, { action: 'resize-split' }>

function intent(
  phase: ResizeIntent['phase'],
  sequence: number,
  sizes: number[],
  overrides: Partial<ResizeIntent> = {},
): ResizeIntent {
  return {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: `resize-${sequence}`,
    sourceRevision: 7,
    sourceNativeRevision: 5,
    sourceNativeLayoutRevision: 3,
    shellId: 'shell-1',
    action: 'resize-split',
    sessionId: 'session-1',
    sequence,
    phase,
    splitId: 'split-1',
    beforeIndex: 0,
    sizes,
    ...overrides,
  }
}

test('native split resize session validation has no DOM registration dependency', () => {
  const service = new NativeSplitResizeSessionService()

  assert.equal(service.apply(intent('begin', 0, [0.5, 0.5])), true)
  assert.equal(service.apply(intent('update', 1, [0.6, 0.4])), true)
  assert.equal(service.apply(intent('commit', 2, [0.6, 0.4])), true)
  assert.deepEqual(service.getActiveForTest(), {
    beforeIndex: 0,
    initialSizes: [0.5, 0.5],
    phase: 'commit',
    sequence: 2,
    sessionId: 'session-1',
    sizes: [0.6, 0.4],
    splitId: 'split-1',
  })
})

test('native split resize session rejects stale identity and malformed weights', () => {
  const service = new NativeSplitResizeSessionService()

  assert.equal(service.apply(intent('begin', 1, [0.5, 0.5])), false)
  assert.equal(service.apply(intent('begin', 0, [0.5, 0.5])), true)
  assert.equal(service.apply(intent('update', 1, [0.7, 0.3], { sessionId: 'other' })), false)
  assert.equal(service.apply(intent('update', 1, [0.7, 0.4])), false)
  assert.equal(service.apply(intent('cancel', 2, [0.5, 0.5])), true)
  assert.equal(service.getActiveForTest(), null)
})

test('native split resize session replacement and rejection are deterministic', () => {
  const service = new NativeSplitResizeSessionService()

  assert.equal(service.apply(intent('begin', 0, [0.5, 0.5])), true)
  assert.equal(service.apply(intent('begin', 0, [0.4, 0.6], {
    sessionId: 'session-2',
  })), true)
  assert.equal(service.reject('session-1'), false)
  assert.equal(service.reject('session-2'), true)
  assert.equal(service.getActiveForTest(), null)
})
