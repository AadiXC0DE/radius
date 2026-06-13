import test from 'node:test'
import assert from 'node:assert/strict'

import {
  extractMemoryThreadIds,
  parseMemoryCitationEntries,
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
  assert.deepEqual(parseMemoryCitationEntries(text), [
    {
      path: 'MEMORY.md',
      lineStart: 10,
      lineEnd: 12,
      note: 'used',
    },
  ])
  const split = splitMemoryCitationFromText(text)
  assert.match(String(split.memoryCitation?.basePath), /memories$/)
  assert.deepEqual(split, {
    text: 'Here is the visible answer.',
    threadIds: ['scope999:session000', 'scope123:session456'],
    memoryCitation: {
      entries: [
        {
          path: 'MEMORY.md',
          lineStart: 10,
          lineEnd: 12,
          note: 'used',
        },
      ],
      threadIds: ['scope999:session000', 'scope123:session456'],
      basePath: split.memoryCitation?.basePath,
    },
  })
})

test('empty memory citation scaffolding is stripped without creating a citation', () => {
  const text = [
    'Visible answer.',
    '<oai-mem-citation>',
    '<citation_entries>',
    '</citation_entries>',
    '<rollout_ids>',
    '</rollout_ids>',
    '</oai-mem-citation>',
  ].join('\n')

  const split = splitMemoryCitationFromText(text)
  assert.deepEqual(split, {
    text: 'Visible answer.',
    threadIds: [],
  })
})

test('unfinished memory citation blocks are stripped from visible assistant text', () => {
  const split = splitMemoryCitationFromText('Visible answer.\n<oai-mem-citation>\n<citation_entries>')

  assert.deepEqual(split, {
    text: 'Visible answer.',
    threadIds: [],
  })
})
