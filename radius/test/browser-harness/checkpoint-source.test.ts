import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { LOCATOR_SOURCE_SCRIPT, resolveTableCell } from '../../src/main/features/browser-harness/user-runtime/facades/locator-source.ts'
import { createVerifyFacade } from '../../src/main/features/browser-harness/user-runtime/facades/verify.ts'

const html = `<section role="tabpanel"><table><tr><th></th><th scope="col">Lite</th><th scope="col">Classic</th><th scope="col">Comfort</th></tr>
<tr><th scope="row">Other routes</th><td>20kg</td><td>25kg</td><td>35kg</td></tr>
<tr><th scope="row">Americas</th><td>1 × 23kg</td><td colspan="2">2 × 23kg</td></tr></table>
<p>Exception: Brazil carry-on is 10kg.</p></section>`

function fixture(markup = html) {
  const dom = new JSDOM(markup, { url: 'https://example.test/allowance', runScripts: 'outside-only' })
  const node = dom.window.document.querySelector('section')!
  node.getBoundingClientRect = () => ({ x: 30, y: -891, width: 953, height: 507, top: -891, bottom: -384, left: 30, right: 983, toJSON() {} })
  for (const cell of node.querySelectorAll('td')) cell.getBoundingClientRect = () => ({ x: 30, y: 900, width: 100, height: 40, top: 900, bottom: 940, left: 30, right: 130, toJSON() {} })
  const read = () => dom.window.eval(`(${LOCATOR_SOURCE_SCRIPT})`)(node)
  const ledger: any[] = []
  const facade = createVerifyFacade({ wc: { getURL: () => dom.window.document.URL, getTitle: () => 'Allowance' } as never, captureScreenshot: async () => ({}), compactObserve: async () => ({}), recordCheckpoint: (entry) => ledger.push(entry) })
  const locator = { textContent: async () => node.textContent, evaluate: async () => read() }
  return { dom, node, read, facade, ledger, locator }
}

test('table checks bind values to exact headers, retain merged cells and offscreen exceptions', async () => {
  const f = fixture()
  try {
    const check = await f.facade.expect(f.locator, { timeout: 0 }).toHaveTableCell({ row: 'Other routes', column: 'Classic' }, '25kg')
    assert.equal(check.ok, true)
    assert.equal(check.actual, '25kg')
    assert.equal(check.evidence?.placement, 'outside viewport')
    assert.equal(check.cell?.placement, 'outside viewport')
    assert.match(check.evidence?.context ?? '', /Brazil carry-on is 10kg/)
    assert.equal(check.evidence?.tables[0].rows[2][2].colSpan, 2)
    assert.equal((await f.facade.expect(f.locator, { timeout: 0 }).toHaveTableCell({ row: 'Americas', column: 'Comfort' }, /2 × 23kg/)).ok, true)
    await f.facade.checkpoint({ claim: 'Classic is 25kg', assert: [check] })
    assert.ok(JSON.parse(f.ledger[0].assertions[0].evidenceJson).tables[0].rows[0])
    const result = await f.facade.checkpoint({ assert: [check] })
    assert.equal('evidence' in result.assertions[0], false, 'heavy capture stays in the review ledger')
    f.node.querySelectorAll('td')[0].textContent = '25kg'
    f.node.querySelectorAll('td')[1].textContent = '20kg'
    assert.equal((await f.facade.expect(f.locator, { timeout: 0 }).toContainText('25kg')).ok, true)
    assert.equal((await f.facade.expect(f.locator, { timeout: 0 }).toHaveTableCell({ row: 'Other routes', column: 'Classic' }, '25kg')).ok, false, 'swapping values must fail the relationship check')
  } finally { f.dom.window.close() }
})

test('ambiguous or incomplete table evidence cannot pass a relationship check', async () => {
  const f = fixture(html.replace('<th scope="col">Comfort</th>', '<th scope="col">Classic</th>'))
  try {
    const result = await f.facade.expect(f.locator, { timeout: 0 }).toHaveTableCell({ row: 'Other routes', column: 'Classic' }, '25kg')
    assert.equal(result.ok, false)
    assert.match(result.message ?? '', /found 2/)
    assert.equal((await f.facade.expect(f.locator, { timeout: 0 }).not.toHaveTableCell({ row: 'Other routes', column: 'Classic' }, '25kg')).ok, false)
    const source = f.read().evidence
    source.complete = false
    assert.match(resolveTableCell(source, 'Other routes', 'Lite').reason ?? '', /incomplete/)
  } finally { f.dom.window.close() }
})

test('rowspan aligns following cells with their real columns', () => {
  const f = fixture(`<section><table><tr><th></th><th scope="col">Plan</th></tr><tr><th scope="row" rowspan="2">Annual</th><td>10</td></tr><tr><td>20</td></tr></table></section>`)
  try {
    const result = resolveTableCell(f.read().evidence, 'Annual', 'Plan')
    assert.equal(result.matches.length, 2, 'two matching values are ambiguous, not a guessed choice')
    assert.equal(result.matches[1].column, 1)
  } finally { f.dom.window.close() }
})
