import assert from 'node:assert/strict'
import test from 'node:test'

import {
  parseNativeOmnibarInputEvent,
  parseNativeOmnibarResponse,
} from '@main/features/navigation/omnibar-native-payload'

test('native palette response preserves the exact Command modifier without coercing values', () => {
  for (const value of [true, false, 'true', 1, null]) {
    assert.equal(parseNativeOmnibarResponse(JSON.stringify({
      action: 'submit', value: '', commandHeld: value,
    })).commandHeld, value === true ? true : undefined)
  }
})

test('native dialog handoff preserves only an explicit page-focus opt-out', () => {
  for (const value of [false, true, 'false', 0, null, undefined]) {
    assert.equal(parseNativeOmnibarResponse(JSON.stringify({
      action: 'dismiss', value: null, restorePageFocus: value,
    })).restorePageFocus, value === false ? false : undefined)
  }
})

test('native omnibar responses preserve valid native suggestion identity', () => {
  assert.deepEqual(parseNativeOmnibarResponse(JSON.stringify({
    action: 'submit',
    value: 'https://radius.test',
    selectedSuggestion: {
      id: 'match',
      index: 2,
      actionIndex: 1,
      tabSwitchConfirmed: true,
      requestId: 'request',
      url: 'https://radius.test',
      fillIntoEdit: 'radius.test',
      type: 'open-tab',
      nativeLineIndex: 7,
    },
  })), {
    action: 'submit',
    value: 'https://radius.test',
    selectedSuggestion: {
      id: 'match',
      index: 2,
      actionIndex: 1,
      tabSwitchConfirmed: true,
      requestId: 'request',
      url: 'https://radius.test',
      fillIntoEdit: 'radius.test',
      type: 'open-tab',
      nativeLineIndex: 7,
    },
  })
})

test('native omnibar payload parsing rejects malformed actions and suggestion identities', () => {
  assert.deepEqual(parseNativeOmnibarResponse(JSON.stringify({
    action: 'unknown',
    value: 42,
    selectedSuggestion: { id: '', index: -1 },
  })), {
    action: 'dismiss',
    value: null,
    selectedSuggestion: null,
  })
  assert.deepEqual(parseNativeOmnibarResponse('{'), {
    action: 'dismiss',
    value: null,
    selectedSuggestion: null,
  })
})

test('native omnibar input parsing applies prompt fallback and finite event vocabulary', () => {
  assert.deepEqual(parseNativeOmnibarInputEvent(JSON.stringify({
    value: 'radius',
    type: 'selection',
    keywordHintActivated: true,
    preventInlineAutocomplete: true,
    selectedSuggestion: { id: 'match', index: 0 },
  }), 'fallback-prompt'), {
    promptId: 'fallback-prompt',
    value: 'radius',
    type: 'selection',
    keywordHintActivated: true,
    preventInlineAutocomplete: true,
    selectedSuggestion: { id: 'match', index: 0 },
  })
  assert.deepEqual(parseNativeOmnibarInputEvent('{', 'fallback-prompt'), {
    promptId: 'fallback-prompt',
    value: '',
    type: 'input',
  })
})
