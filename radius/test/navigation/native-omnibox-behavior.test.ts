import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  NATIVE_OMNIBOX_MAX_VISIBLE_SUGGESTIONS,
  NativeOmniboxResultSequenceGate,
  nativeOmniboxDisplayCandidates,
  nativeOmniboxInlineCompletionSuffix,
  nativeOmniboxScopeIdentityMatches,
  normalizeNativeOmniboxExternalText,
  shouldPreserveNativeOmniboxInlineCompletion,
} from '@shared/omnibar-overlay/native-omnibox-behavior'

type Fixture = {
  version: number
  maximumVisibleSuggestions: number
  externalText: Array<{ input: string; expected: string }>
  displayCandidates: Array<{ value: string; expected: string[] }>
  inlineCompletion: Array<{ fullValue: string; typedValue: string; expected: string }>
  preserveInlineCompletion: Array<{
    defaultMatchChanged: boolean
    inlineActive: boolean
    typedDisplay: string
    inlineDisplay: string
    expected: boolean
  }>
  scopeIdentity: Array<{
    current: { keyword?: string; label?: string; placeholder?: string } | null
    next: { keyword?: string; label?: string; placeholder?: string } | null
    expected: boolean
  }>
  resultSequence: Array<{
    sessionId: string | null
    sequence: number | null
    expected: boolean
  }>
}

const fixture = JSON.parse(readFileSync(resolve(
  import.meta.dirname,
  '../../native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-omnibox-behavior.json',
), 'utf8')) as Fixture

test('TypeScript and Swift share the native omnibox behavior fixture', () => {
  assert.equal(fixture.version, 1)
  assert.equal(fixture.maximumVisibleSuggestions, NATIVE_OMNIBOX_MAX_VISIBLE_SUGGESTIONS)
  for (const scenario of fixture.externalText) {
    assert.equal(normalizeNativeOmniboxExternalText(scenario.input), scenario.expected)
  }
  for (const scenario of fixture.displayCandidates) {
    assert.deepEqual(nativeOmniboxDisplayCandidates(scenario.value), scenario.expected)
  }
  for (const scenario of fixture.inlineCompletion) {
    assert.equal(
      nativeOmniboxInlineCompletionSuffix(scenario.fullValue, scenario.typedValue),
      scenario.expected,
    )
  }
  for (const scenario of fixture.preserveInlineCompletion) {
    assert.equal(shouldPreserveNativeOmniboxInlineCompletion(scenario), scenario.expected)
  }
  for (const scenario of fixture.scopeIdentity) {
    assert.equal(
      nativeOmniboxScopeIdentityMatches(scenario.current, scenario.next),
      scenario.expected,
    )
  }
  const gate = new NativeOmniboxResultSequenceGate()
  for (const scenario of fixture.resultSequence) {
    assert.equal(
      gate.shouldApply(scenario.sessionId, scenario.sequence),
      scenario.expected,
    )
  }
})

test('native omnibox result sequence reset accepts a repeated sequence', () => {
  const gate = new NativeOmniboxResultSequenceGate()
  assert.equal(gate.shouldApply('session', 4), true)
  assert.equal(gate.shouldApply('session', 4), false)
  gate.reset()
  assert.equal(gate.shouldApply('session', 4), true)
})
