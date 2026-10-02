import test from 'node:test'
import assert from 'node:assert/strict'

import { elementsResult } from '../../src/main/features/browser-harness/user-runtime/facades/query.ts'

// Models index tab.query.findElements() as the element array (`.slice`, `.filter`,
// `.length`); older code reads `.elements`, `.total`, `.text`. Both must work and
// the JSON the cell returns must be the element list.
test('findElements result is the element array with the metadata attached non-enumerably', () => {
  const result = elementsResult({
    ok: true,
    selector: 'a',
    total: 3,
    showing: 2,
    elements: [{ tag: 'a', text: 'One' }, { tag: 'a', text: 'Two' }],
    text: 'find_elements(a): 2 of 3',
  })
  assert.equal(Array.isArray(result), true)
  assert.equal(result.length, 2)
  assert.deepEqual(result.slice(0, 1), [{ tag: 'a', text: 'One' }])
  assert.deepEqual(result.filter((element) => (element as { text: string }).text === 'Two').length, 1)
  const meta = result as unknown as { elements: unknown[]; total: number; showing: number; selector: string; text: string }
  assert.equal(meta.elements, result)
  assert.equal(meta.total, 3)
  assert.equal(meta.showing, 2)
  assert.equal(meta.selector, 'a')
  assert.equal(meta.text, 'find_elements(a): 2 of 3')
  assert.equal(JSON.stringify(result), JSON.stringify([{ tag: 'a', text: 'One' }, { tag: 'a', text: 'Two' }]))
})

test('findElements result tolerates a missing elements list', () => {
  const result = elementsResult({ ok: true, selector: 'nothing', total: 0, showing: 0 })
  assert.deepEqual([...result], [])
  assert.equal((result as unknown as { total: number }).total, 0)
})
