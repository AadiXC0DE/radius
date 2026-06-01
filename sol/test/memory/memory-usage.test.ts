import test from 'node:test'
import assert from 'node:assert/strict'

import {
  extractMemoryThreadIds,
  splitMemoryCitationFromText,
} from '../../src/main/lib/memory/memory-usage.ts'

test('memory citations are hidden from assistant text and expose Sol thread ids for usage', () => {
  const text = [
    'Here is the visible answer.',
    '<oai-mem-citation>',
    '<citation_entries>',
    'MEMORY.md:10-12|note=[used] thread_id=scope123:session456',
    '</citation_entries>',
    '<rollout_ids>',
    'scope999:session000',
    '</rollout_ids>',
    '</oai-mem-citation>',
  ].join('\n')

  assert.deepEqual(extractMemoryThreadIds(text), [
    'scope999:session000',
    'scope123:session456',
  ])
  assert.deepEqual(splitMemoryCitationFromText(text), {
    text: 'Here is the visible answer.',
    threadIds: ['scope999:session000', 'scope123:session456'],
  })
})
