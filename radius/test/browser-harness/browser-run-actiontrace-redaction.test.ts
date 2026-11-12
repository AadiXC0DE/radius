import test from 'node:test'
import assert from 'node:assert/strict'

import {
  browserHarnessToolResult,
  redactedBrowserHarnessValue,
} from '../../src/main/lib/browser-use/redaction.ts'

// A browser_run result shaped like the harness `evidence` action-trace mode: each
// action embeds a full page observation. Use a marker string deep inside the
// nested observation so we can detect whether it leaks into the model-visible text.
const NESTED_DOM_MARKER = 'NESTED_DOM_SHOULD_NOT_REACH_MODEL'

function browserRunResultWithEvidence() {
  const nestedObservation = {
    observedAt: '2026-05-31T00:00:00.000Z',
    url: 'https://example.com/',
    title: 'Example',
    dom: { controls: NESTED_DOM_MARKER, links: [NESTED_DOM_MARKER] },
    visibleDom: { controls: NESTED_DOM_MARKER },
  }
  return {
    ok: true,
    result: { url: 'https://example.com/', title: 'Example' },
    actionTrace: [
      {
        action: 'CLICK',
        source: 'tab.radiuswright.locator.click',
        ok: true,
        target: 'role "button"',
        elementHtml: '<button id="go">Go</button>',
        node_id: 'css:#go',
        url: 'https://example.com/',
        title: 'Example',
        observation: nestedObservation,
        screenshot: { observation: nestedObservation, image: { data: 'AAAA' } },
        image: { mimeType: 'image/png', data: 'AAAA' },
      },
    ],
    session: { key: 'k', cellCount: 1, persistent: true },
  }
}

test('per-action observation evidence is stripped from the model-visible browser_run rendering', () => {
  const value = browserRunResultWithEvidence()
  const result = browserHarnessToolResult(value)
  const modelText = result.content.find((part) => part.type === 'text')?.text ?? ''

  // The model must not see any of the nested per-action DOM snapshots.
  assert.doesNotMatch(modelText, new RegExp(NESTED_DOM_MARKER))
  assert.match(modelText, /omitted from model context; retained in artifact log/)

  // Lightweight action metadata is still useful feedback and must survive.
  assert.match(modelText, /"action":"CLICK"/)
  assert.match(modelText, /role \\"button\\"|role \"button\"/)
  assert.match(modelText, /<button id=/)
  // The CSS path of a successful action is dropped (the agent addressed the
  // element by `target`); model-text-compaction.test.ts covers the failed case,
  // where it is kept as another route to the element.
  assert.doesNotMatch(modelText, /css:#go/)
})

test('full per-action evidence is preserved in details for artifact logging', () => {
  const value = browserRunResultWithEvidence()
  const result = browserHarnessToolResult(value)

  // The harness reads `details` (recordValue prefers it) — evidence must remain intact there.
  assert.equal(result.details, value)
  const details = result.details as typeof value
  assert.equal(
    (details.actionTrace[0].observation as { dom: { controls: string } }).dom.controls,
    NESTED_DOM_MARKER,
  )
})

test('redactedBrowserHarnessValue collapses action-trace evidence but keeps non-trace observations', () => {
  const value = browserRunResultWithEvidence()
  const redacted = redactedBrowserHarnessValue(value) as Record<string, unknown>
  const trace = redacted.actionTrace as Array<Record<string, unknown>>
  assert.equal(typeof trace[0].observation, 'string')
  assert.equal(typeof trace[0].screenshot, 'string')
  assert.equal(typeof trace[0].image, 'string')
  // The top-level result object is the page state the model legitimately needs.
  assert.deepEqual(redacted.result, { url: 'https://example.com/', title: 'Example' })
})

const DOM_ONLY_MARKER = 'DOM_DUP_CONTROLS'

function observationWithDomAndVisibleDom() {
  const controls = [DOM_ONLY_MARKER, DOM_ONLY_MARKER]
  return {
    url: 'https://example.com/',
    title: 'Example',
    controls, // flattened top-level
    text: 'hello',
    dom: { controls, links: ['a'], text: 'hello' },
    visibleDom: { controls, links: ['a'], text: 'hello', selects: [], viewport: { width: 800 } },
  }
}

test('redundant dom is dropped from model view when visibleDom is present', () => {
  const value = observationWithDomAndVisibleDom()
  const redacted = redactedBrowserHarnessValue(value) as Record<string, unknown>
  // dom collapsed to a placeholder string; visibleDom + top-level retained.
  assert.equal(typeof redacted.dom, 'string')
  assert.match(redacted.dom as string, /omitted from model context/)
  assert.deepEqual((redacted.visibleDom as { controls: string[] }).controls, [DOM_ONLY_MARKER, DOM_ONLY_MARKER])
  assert.deepEqual(redacted.controls, [DOM_ONLY_MARKER, DOM_ONLY_MARKER])
  // details keeps the full dom for logging.
  const result = browserHarnessToolResult(value)
  assert.equal((result.details as typeof value).dom.controls[0], DOM_ONLY_MARKER)
})

test('dom is preserved when it is the only structured representation (no visibleDom)', () => {
  const value = {
    url: 'https://example.com/',
    title: 'Example',
    dom: { controls: ['keep-me'], text: 'hi' },
  }
  const redacted = redactedBrowserHarnessValue(value) as Record<string, unknown>
  assert.deepEqual(redacted.dom, { controls: ['keep-me'], text: 'hi' })
})

test('nested observation.dom is also deduped (dense browser_run results)', () => {
  const inner = observationWithDomAndVisibleDom()
  const value = { ok: true, result: { url: 'x' }, observation: inner }
  const redacted = redactedBrowserHarnessValue(value) as Record<string, unknown>
  const obs = redacted.observation as Record<string, unknown>
  assert.equal(typeof obs.dom, 'string')
  assert.deepEqual((obs.visibleDom as { controls: string[] }).controls, [DOM_ONLY_MARKER, DOM_ONLY_MARKER])
})

const PNG_DATA = 'iVBORw0KGgoAAAANSUhEUg=='

function imageParts(result: ReturnType<typeof browserHarnessToolResult>) {
  return result.content.filter((part) => part.type === 'image')
}

test('browser_observe-style top-level screenshot still surfaces as an image', () => {
  const result = browserHarnessToolResult({ ok: true, image: { mimeType: 'image/png', data: PNG_DATA } })
  const imgs = imageParts(result)
  assert.equal(imgs.length, 1)
  assert.equal((imgs[0] as { data: string }).data, PNG_DATA)
})

test('browser_run that returns a screenshot surfaces the nested image to the model', () => {
  // Shape of `return await tab.screenshot()` inside browser_run.
  const value = {
    ok: true,
    result: { ok: true, width: 430, height: 620, image: { mimeType: 'image/png', data: PNG_DATA } },
    actionTrace: [],
    session: { key: 'k' },
  }
  const result = browserHarnessToolResult(value)
  const imgs = imageParts(result)
  assert.equal(imgs.length, 1, 'nested browser_run screenshot should surface')
  assert.equal((imgs[0] as { data: string }).data, PNG_DATA)
})

test('metadata-only observation.screenshot does NOT surface (no base64 data) and actionTrace evidence is skipped', () => {
  const value = {
    ok: true,
    result: {
      observation: { screenshot: { width: 430, height: 620, mimeType: 'image/png', dataBytes: 1234 } },
    },
    actionTrace: [{ action: 'CLICK', image: { mimeType: 'image/png', data: PNG_DATA } }],
  }
  const result = browserHarnessToolResult(value)
  assert.equal(imageParts(result).length, 0, 'no real image to surface; evidence image must not leak')
})

test('only the first image is surfaced even when several are present', () => {
  const value = {
    ok: true,
    result: {
      a: { image: { mimeType: 'image/png', data: PNG_DATA } },
      b: { image: { mimeType: 'image/png', data: 'c2Vjb25k' } },
    },
  }
  assert.equal(imageParts(browserHarnessToolResult(value)).length, 1)
})

const LEDGER_MARKER = 'CHECKPOINT_OBSERVATION_SHOULD_NOT_REACH_MODEL'

function browserRunResultWithVerificationLedger() {
  return {
    ok: true,
    result: { ok: true },
    verificationLedger: [
      {
        claim: 'price filter applied',
        ok: true,
        decisive: true,
        url: 'https://shop.example/search?price_max=50',
        title: 'Search',
        assertions: [
          { ok: true, matcher: 'toHaveURL', target: 'page', expected: '/price_max=50/', actual: 'https://shop.example/search?price_max=50' },
          { ok: true, matcher: 'toHaveCountGreaterThan', target: 'locator', expected: 0, actual: 42, evidence: { context: LEDGER_MARKER }, evidenceJson: JSON.stringify({ context: LEDGER_MARKER }) },
        ],
        observed: { url: 'https://shop.example/search?price_max=50', summary: LEDGER_MARKER },
        screenshot: { width: 1280, height: 720, observation: { summary: LEDGER_MARKER } },
        image: { mimeType: 'image/png', data: PNG_DATA },
      },
    ],
    session: { key: 'k' },
  }
}

test('verification ledger keeps assertions for the model but strips observation/screenshot/image', () => {
  const redacted = redactedBrowserHarnessValue(browserRunResultWithVerificationLedger()) as Record<string, unknown>
  const text = JSON.stringify(redacted)
  // The falsifiable assertions (the retry signal) survive into model context.
  assert.match(text, /price filter applied/)
  assert.match(text, /toHaveCountGreaterThan/)
  assert.match(text, /"actual":42/)
  // The heavy decisive evidence must never reach the model.
  assert.doesNotMatch(text, new RegExp(LEDGER_MARKER))
  assert.doesNotMatch(text, new RegExp(PNG_DATA))
})

test('decisive checkpoint screenshot does NOT surface as a model image', () => {
  const result = browserHarnessToolResult(browserRunResultWithVerificationLedger())
  assert.equal(imageParts(result).length, 0, 'ledger screenshots must stay in the artifact channel')
  // Full evidence is retained for the artifact log / judge via details.
  const details = result.details as { verificationLedger: Array<{ image?: { data?: string } }> }
  assert.equal(details.verificationLedger[0].image?.data, PNG_DATA)
})

test('model-visible tool text is capped far below the provider 10MB output limit', () => {
  const huge = { ok: true, result: { html: 'x'.repeat(13_000_000) } }
  const toolResult = browserHarnessToolResult(huge)
  const text = (toolResult.content[0] as { text: string }).text
  assert.ok(text.length < 300_000, `capped text is still ${text.length} chars`)
  assert.match(text, /tool output truncated: [\d,]+ characters omitted/)
  // The full untruncated value still reaches the artifact log via details.
  assert.equal((toolResult.details as { result: { html: string } }).result.html.length, 13_000_000)
})

test('failed browser_run preserves partial progress and review evidence while remaining a tool error', () => {
  const value = {
    ok: false, error: 'locator.fill: unsupported option "force"',
    partialProgress: { operations: [{ method: 'tab.locator("#price").fill', status: 'returned' }], inputDispatch: { count: 4, completion: 'uncertain' } },
    actionTrace: browserRunResultWithEvidence().actionTrace,
    reviewEvidence: { operations: [{ method: 'fill', result: { value: NESTED_DOM_MARKER } }] },
  }
  const result = browserHarnessToolResult(value)
  assert.equal(result.isError, true)
  assert.equal(result.details, value)
  const text = result.content.find(part => part.type === 'text')?.text ?? ''
  assert.match(text, /partialProgress/)
  assert.match(text, /unsupported option/)
  assert.doesNotMatch(text, new RegExp(NESTED_DOM_MARKER))
})
