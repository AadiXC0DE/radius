import test from 'node:test'
import assert from 'node:assert/strict'

import { parseBrowserRunDomNodeInput } from '../../src/main/features/browser-harness/user-runtime/inputs.ts'

test('dom_cua node input accepts a bare node id string as well as { node_id } / { nodeId }', () => {
  assert.deepEqual(parseBrowserRunDomNodeInput('css:#save', 'tab.dom_cua.click'), { nodeId: 'css:#save' })
  assert.deepEqual(parseBrowserRunDomNodeInput({ node_id: ' css:#save ' }, 'tab.dom_cua.click'), { nodeId: 'css:#save' })
  assert.deepEqual(parseBrowserRunDomNodeInput({ nodeId: 'n12' }, 'tab.dom_cua.click'), { nodeId: 'n12' })
  assert.throws(() => parseBrowserRunDomNodeInput('   ', 'tab.dom_cua.click'), /expects a node_id .* "css:#save"/)
  assert.throws(() => parseBrowserRunDomNodeInput({}, 'tab.dom_cua.click'), /expects a node_id/)
})
