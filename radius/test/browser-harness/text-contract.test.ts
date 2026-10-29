import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'
import { HELPER_FACTORY_SOURCE, type browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import type { LocatorTextCapture } from '../../src/main/features/browser-harness/page-session/text-capture.ts'
import { createVerifyFacade, type BrowserRunVerificationEntry } from '../../src/main/features/browser-harness/user-runtime/facades/verify.ts'

function fixture(markup: string, rendered?: string) {
  const dom = new JSDOM(`<section id="listing">${markup}</section>`, { url: 'https://fixture.test/listing', runScripts: 'outside-only' })
  const node = dom.window.document.querySelector('section')!
  // jsdom has no layout engine. Native Electron coverage verifies real innerText;
  // here the explicit value tests that representations never get substituted.
  if (rendered !== undefined) Object.defineProperty(node, 'innerText', { configurable: true, get: () => rendered })
  // tsx injects a name-preserving helper; production esbuild does not.
  const helper = dom.window.eval(`window.__name = (fn) => fn; (${HELPER_FACTORY_SOURCE})()`) as ReturnType<typeof browserPageHelperFactory>
  const descriptor = { kind: 'css' as const, value: '#listing' }
  let reads = 0
  const locator = {
    textContent: async () => node.textContent,
    textSnapshot: async () => { reads++; return await helper.performLocatorAction(descriptor, 'textSnapshot') as LocatorTextCapture },
  }
  const ledger: BrowserRunVerificationEntry[] = []
  const facade = createVerifyFacade({
    wc: { getURL: () => dom.window.document.URL, getTitle: () => 'Listing' } as never,
    captureScreenshot: async () => ({}), compactObserve: async () => ({}), recordCheckpoint: entry => ledger.push(entry),
  })
  return { dom, node, helper, descriptor, locator, facade, ledger, reads: () => reads }
}

test('Compass rental sentence matches normalized DOM whitespace and keeps raw evidence from that read', async () => {
  const f = fixture('2833 Ocean Parkway, Unit 2C\n\u00a0 is   available for rent')
  try {
    const expected = '2833 Ocean Parkway, Unit 2C is available for rent'
    const check = await f.facade.expect(f.locator, { timeout: 0 }).toContainText(expected)
    assert.equal(check.ok, true)
    assert.equal(check.actual, expected)
    assert.equal(check.evidence?.text, check.actual)
    assert.equal(check.textComparison?.source, 'textContent')
    assert.equal(check.textComparison?.normalization, 'whitespace')
    assert.match(check.textComparison!.rawActual.value, /\n\u00a0/)
    assert.equal(f.reads(), 1)
    await f.facade.checkpoint({ claim: 'Available for rent', assert: [check] })
    const evidence = JSON.parse(f.ledger[0].assertions[0].evidenceJson!)
    assert.deepEqual(evidence.comparison, check.textComparison)
    assert.equal(evidence.text, check.actual)
    assert.equal(f.reads(), 1, 'recording evidence does not re-read a different page state')
    const exact = await f.facade.expect(f.locator, { timeout: 0 }).toContainText(expected, { normalizeWhitespace: false })
    assert.equal(exact.ok, false)
  } finally { f.dom.window.close() }
})

test('Compass card checks explicitly select rendered text instead of flattened DOM labels', async () => {
  const f = fixture('<span>2</span><span>2</span><span>Bedrooms</span><span>3</span><span>3</span><span>Bathrooms</span>', '2\n2\nBedrooms\n3\n3\nBathrooms')
  try {
    for (const expected of ['2\n2\nBedrooms', '3\n3\nBathrooms']) {
      const dom = await f.facade.expect(f.locator, { timeout: 0 }).toContainText(expected)
      assert.equal(dom.ok, false, 'whitespace normalization must not invent word boundaries')
      const rendered = await f.facade.expect(f.locator, { timeout: 0 }).toContainText(expected, { useInnerText: true })
      assert.equal(rendered.ok, true)
      assert.equal(rendered.textComparison?.source, 'innerText')
      assert.equal(rendered.evidence?.text, rendered.actual)
    }
  } finally { f.dom.window.close() }
})

test('serialized helper keeps long reads, whitespace and empty rendered text faithful', async () => {
  const text = '  First\n\n' + 'x'.repeat(12_000) + '\t Last  '
  const f = fixture(text, text)
  try {
    for (const action of ['innerText', 'textContent']) assert.equal(await f.helper.performLocatorAction(f.descriptor, action), text)
    for (const action of ['allInnerTexts', 'allTextContents']) assert.deepEqual(Array.from(await f.helper.performLocatorAction(f.descriptor, action) as string[]), [text])
    const snapshot = await f.locator.textSnapshot()
    assert.equal(snapshot.innerText, text)
    assert.equal(snapshot.textContent, text)
    assert.ok(snapshot.evidence?.identity?.documentToken)
    const again = await f.locator.textSnapshot()
    assert.deepEqual(again.evidence?.identity, snapshot.evidence?.identity)
    f.node.replaceWith(f.node.cloneNode(true))
    const replacement = await f.locator.textSnapshot()
    assert.notEqual(replacement.evidence?.identity?.ref, snapshot.evidence?.identity?.ref)
    assert.equal(replacement.evidence?.identity?.documentToken, snapshot.evidence?.identity?.documentToken)
  } finally { f.dom.window.close() }
  const hidden = fixture('<span hidden>secret duplicate</span>', '')
  try {
    assert.equal(await hidden.helper.performLocatorAction(hidden.descriptor, 'innerText'), '')
    assert.equal((await hidden.facade.expect(hidden.locator, { timeout: 0 }).toContainText('secret', { useInnerText: true })).ok, false)
    assert.equal((await hidden.facade.expect(hidden.locator, { timeout: 0 }).toContainText('secret')).ok, true)
  } finally { hidden.dom.window.close() }
})

test('assertions compare beyond clipping budgets and show the relevant excerpt with offsets', async () => {
  const f = fixture('x'.repeat(40_000) + ' Listing price: $3,395. ' + 'z'.repeat(8_000))
  try {
    const pass = await f.facade.expect(f.locator, { timeout: 0 }).toContainText('Listing price: $3,395.')
    assert.equal(pass.ok, true)
    assert.match(String(pass.actual), /Listing price: \$3,395/)
    assert.ok(pass.textComparison!.actual.start > 30_000)
    assert.equal(pass.textComparison!.actual.truncated, true)
    const fail = await f.facade.expect(f.locator, { timeout: 0 }).toContainText('Listing price: $3,450.')
    assert.equal(fail.ok, false)
    assert.match(String(fail.actual), /Listing price: \$3,395/)
    assert.equal(fail.evidence?.text, fail.actual)
    const expected = f.node.textContent!.replace('$3,395', '$3,450')
    const unequal = await f.facade.expect(f.locator, { timeout: 0 }).toHaveText(expected)
    assert.equal(unequal.ok, false)
    assert.match(unequal.textComparison!.expected.value, /\$3,450/)
    assert.match(unequal.textComparison!.rawActual.value, /\$3,395/)
  } finally { f.dom.window.close() }
})

test('regexes retain raw whitespace by default, accept explicit normalization and do not retain lastIndex', async () => {
  const f = fixture('2\n\nBedrooms')
  try {
    const regex = vm.runInNewContext('/2\\n\\nBedrooms/g') as RegExp
    for (let i = 0; i < 2; i++) assert.equal((await f.facade.expect(f.locator, { timeout: 0 }).toHaveText(regex)).ok, true)
    assert.equal(regex.lastIndex, 0)
    assert.equal((await f.facade.expect(f.locator, { timeout: 0 }).toHaveText(/2 Bedrooms/)).ok, false)
    assert.equal((await f.facade.expect(f.locator, { timeout: 0 }).toHaveText(/2 Bedrooms/, { normalizeWhitespace: true })).ok, true)
  } finally { f.dom.window.close() }
})

test('unsupported text and expect options fail before reading, including negated matchers', () => {
  const f = fixture('text')
  try {
    for (const opts of [{ typo: true }, { useInnerText: 'yes' }, { normalizeWhitespace: 1 }, { timeout: 3 }, null, []]) {
      assert.throws(() => f.facade.expect(f.locator, { timeout: 0 }).toContainText('text', opts as never), /option/i)
      assert.throws(() => f.facade.expect(f.locator, { timeout: 0 }).not.toHaveText('text', opts as never), /option/i)
    }
    for (const opts of [{ useInnerText: true }, { timeout: NaN }, { timeout: Infinity }, { timeout: -1 }, null]) {
      assert.throws(() => f.facade.expect(f.locator, opts as never), /option|timeout/i)
    }
    assert.equal(f.reads(), 0)
  } finally { f.dom.window.close() }
})

test('missing rendered representation and read errors fail closed under negation', async () => {
  const f = fixture('DOM text only')
  try {
    const read = await f.helper.performLocatorAction(f.descriptor, 'innerText') as { ok: boolean; error: string }
    assert.equal(read.ok, false)
    assert.match(read.error, /innerText is unavailable/)
    await assert.rejects(f.helper.performLocatorAction(f.descriptor, 'allInnerTexts'), /innerText is unavailable/)
    const missing = await f.facade.expect(f.locator, { timeout: 0 }).not.toContainText('absent', { useInnerText: true })
    assert.equal(missing.ok, false)
    assert.match(missing.message!, /innerText is unavailable/)
    const error = await f.facade.expect({ ...f.locator, textSnapshot: async () => { throw new Error('element missing') } }, { timeout: 0 }).not.toHaveText('absent')
    assert.equal(error.ok, false)
    assert.match(error.message!, /element missing/)
  } finally { f.dom.window.close() }
})

test('each retry captures fresh text and the successful evidence belongs to that read', async () => {
  const f = fixture('Waiting')
  try {
    let reads = 0
    const locator = { ...f.locator, textSnapshot: async () => {
      reads++
      f.node.textContent = reads === 1 ? 'Waiting' : 'Ready\n now'
      return await f.locator.textSnapshot()
    } }
    const check = await f.facade.expect(locator, { timeout: 1_000 }).toHaveText('Ready now')
    assert.equal(check.ok, true)
    assert.equal(reads, 2)
    assert.equal(check.evidence?.text, 'Ready now')
    assert.equal(check.textComparison?.rawActual.value, 'Ready\n now')
  } finally { f.dom.window.close() }
})
