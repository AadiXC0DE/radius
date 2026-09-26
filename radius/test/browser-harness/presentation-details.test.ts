import test from 'node:test'
import assert from 'node:assert/strict'

import {
  browserEvalDetails,
  browserPresentationDetails,
  browserTranscriptDetails,
} from '../../src/main/lib/browser-use/presentation-details.ts'

const DOM_MARKER = 'FULL_DOM_MUST_NOT_REACH_TRANSCRIPT'

function browserRunDetails() {
  return {
    ok: true,
    result: { count: 3 },
    tab: { targetId: 'wc:7', browserTabId: 7, url: 'https://example.com/results', title: 'Results', favicon: 'data:image/png;base64,AAAA' },
    observation: {
      url: 'https://example.com/results',
      title: 'Results',
      text: DOM_MARKER,
      visibleDom: { controls: DOM_MARKER },
      controls: [{ role: 'button', name: DOM_MARKER }],
    },
    actionTrace: [
      { action: 'CLICK', source: 'tab.radiuswright.locator.click', ok: true, target: 'role "button"', url: 'https://example.com/results' },
      { action: 'FILL', source: 'tab.radiuswright.locator.fill', ok: false, error: 'locator.fill could not resolve a matching element.', url: 'https://example.com/results' },
    ],
    verificationLedger: [
      {
        claim: 'Three results are listed',
        ok: true,
        decisive: true,
        url: 'https://example.com/results',
        title: 'Results',
        assertions: [{ matcher: 'toHaveCount', target: 'role "listitem"', expected: 3, actual: 3, ok: true }],
        image: { mimeType: 'image/png', data: 'iVBORw0KGgo=' },
      },
    ],
    decisiveCheckpointFailed: undefined,
    session: { key: 'k', cellCount: 1, persistent: true },
    logs: [],
  }
}

test('browserPresentationDetails keeps only page identity', () => {
  const output = browserPresentationDetails(browserRunDetails())
  assert.deepEqual(Object.keys(output ?? {}).sort(), ['observation', 'tab'])
  assert.equal(output?.tab && (output.tab as Record<string, unknown>).browserTabId, 7)
  assert.doesNotMatch(JSON.stringify(output), new RegExp(DOM_MARKER))
  assert.equal('verificationLedger' in (output ?? {}), false)
})

test('browserEvalDetails passes the verification ledger and action trace through untouched', () => {
  const details = browserRunDetails()
  const output = browserEvalDetails(details)
  assert.deepEqual(Object.keys(output ?? {}).sort(), ['actionTrace', 'verificationLedger'])
  assert.strictEqual(output?.verificationLedger, details.verificationLedger)
  assert.strictEqual(output?.actionTrace, details.actionTrace)
  // Proof screenshot bytes survive here; the chat blob store swaps them for a ref later.
  const ledger = output?.verificationLedger as Array<Record<string, unknown>>
  assert.equal((ledger[0].image as Record<string, unknown>).data, 'iVBORw0KGgo=')
})

test('browserEvalDetails is undefined when the result carries no evidence', () => {
  assert.equal(browserEvalDetails({ ok: true, result: 1, tab: { url: 'https://example.com/' } }), undefined)
  assert.equal(browserEvalDetails({ verificationLedger: [], actionTrace: [] }), undefined)
  assert.equal(browserEvalDetails(null), undefined)
  assert.equal(browserEvalDetails('text'), undefined)
})

test('browserTranscriptDetails merges identity and evidence but never the DOM', () => {
  const output = browserTranscriptDetails(browserRunDetails())
  assert.deepEqual(Object.keys(output ?? {}).sort(), ['actionTrace', 'observation', 'tab', 'verificationLedger'])
  assert.doesNotMatch(JSON.stringify(output), new RegExp(DOM_MARKER))
  assert.equal((output?.verificationLedger as unknown[]).length, 1)
  assert.equal((output?.actionTrace as unknown[]).length, 2)
})

test('browserTranscriptDetails surfaces a failed decisive checkpoint verdict', () => {
  const details = {
    ...browserRunDetails(),
    decisiveCheckpointFailed: { passed: false, message: 'A decisive checkpoint did not pass', claims: ['Three results are listed'], failedAssertions: [] },
  }
  const output = browserTranscriptDetails(details)
  assert.equal((output?.decisiveCheckpointFailed as Record<string, unknown>).passed, false)
})

test('browserTranscriptDetails falls back to presentation-only for identity-only results', () => {
  const output = browserTranscriptDetails({ tab: { url: 'https://example.com/', title: 'Example' } })
  assert.deepEqual(output, { tab: { url: 'https://example.com/', title: 'Example' } })
  assert.equal(browserTranscriptDetails({ logs: [] }), undefined)
})
