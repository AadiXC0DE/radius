import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'

import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'

const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})

type PageFacts = {
  url: string
  title: string
  urlParams?: Array<{ key: string; value: string }>
  appliedFilters: Array<{ label: string; kind: string }>
  resultCount: number | null
  resultCountText?: string
}

function pageFactsFor(html: string, url: string): PageFacts {
  const dom = new JSDOM(`<!doctype html><html><head><title>Fridges</title></head><body>${html}</body></html>`, { url, virtualConsole: quietConsole })
  const g = globalThis as Record<string, unknown>
  const prev = { window: g.window, document: g.document, CSS: g.CSS, location: g.location }
  g.window = dom.window
  g.document = dom.window.document
  g.CSS = dom.window.CSS
  g.location = dom.window.location
  try {
    const helper = browserPageHelperFactory() as unknown as { pageFacts: () => PageFacts }
    return helper.pageFacts()
  } finally {
    g.window = prev.window
    g.document = prev.document
    g.CSS = prev.CSS
    g.location = prev.location
  }
}

test('pageFacts reads applied facet inputs, URL params and the result count from the page', () => {
  const facts = pageFactsFor(`
    <aside class="filters">
      <label><input type="checkbox" checked> Stainless Steel (634)</label>
      <label><input type="checkbox"> Black</label>
      <fieldset><legend>Width</legend>
        <label><input type="radio" name="w" checked> 36 in</label>
        <label><input type="radio" name="w"> 33 in</label>
      </fieldset>
      <div role="checkbox" aria-checked="true" aria-label="4 stars &amp; up"></div>
    </aside>
    <main><h1>Refrigerators</h1><p>Showing 1,247 results sorted by Most Viewed</p>
      <label><input type="checkbox" checked> Remember me</label>
    </main>
  `, 'https://shop.test/search?query=refrigerator&sort=views&utm_source=mail')
  assert.deepEqual(facts.urlParams, [{ key: 'query', value: 'refrigerator' }, { key: 'sort', value: 'views' }])
  assert.deepEqual(facts.appliedFilters, [
    { label: 'Stainless Steel (634)', kind: 'checked' },
    { label: '36 in', kind: 'selected' },
    { label: '4 stars & up', kind: 'checked' },
  ])
  assert.equal(facts.resultCount, 1247)
  assert.equal(facts.resultCountText, '1,247 results')
  assert.equal(facts.title, 'Fridges')
})

test('pageFacts reports no filters and a null count on a plain page', () => {
  const facts = pageFactsFor('<main><p>Welcome</p></main>', 'https://shop.test/')
  assert.equal(facts.urlParams, undefined)
  assert.deepEqual(facts.appliedFilters, [])
  assert.equal(facts.resultCount, null)
})
