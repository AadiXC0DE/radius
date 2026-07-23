import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clearWorkspaceFileMentionSearchCache,
  scoreWorkspaceFileMention,
  searchWorkspaceFileMentions,
} from '../../src/renderer/features/chat/input/workspace-file-mention-search.ts'

test('file mention scoring prioritizes basename matches and supports subsequences', () => {
  const exact = scoreWorkspaceFileMention('src/chat/index.ts', 'index.ts')
  const basenamePrefix = scoreWorkspaceFileMention('src/chat/index.ts', 'ind')
  const directoryOnly = scoreWorkspaceFileMention('src/indexing/other.ts', 'ind')
  const subsequence = scoreWorkspaceFileMention('src/chat/browser-shell-mention-input.ts', 'bsmi')

  assert.ok(exact !== null && basenamePrefix !== null && directoryOnly !== null)
  assert.ok(exact > basenamePrefix)
  assert.ok(basenamePrefix > directoryOnly)
  assert.ok(subsequence !== null)
  assert.equal(scoreWorkspaceFileMention('src/chat/index.ts', 'zzzz-no-match'), null)
})

test('file mention search combines roots, ranks results, and caches enumeration', async () => {
  clearWorkspaceFileMentionSearchCache()
  const calls: string[] = []
  const filesByRoot = new Map([
    ['/workspace/app', [
      { path: 'src/components/Button.tsx', absolutePath: '/workspace/app/src/components/Button.tsx' },
      { path: 'src/button-utils.ts', absolutePath: '/workspace/app/src/button-utils.ts' },
    ]],
    ['/workspace/shared', [
      { path: 'Button.ts', absolutePath: '/workspace/shared/Button.ts' },
      { path: 'README.md', absolutePath: '/workspace/shared/README.md' },
    ]],
  ])
  const listWorkspaceFiles = async ({ rootPath }: { rootPath: string }) => {
    calls.push(rootPath)
    return {
      success: true as const,
      rootPath,
      files: filesByRoot.get(rootPath) ?? [],
      truncated: false,
      source: 'git' as const,
    }
  }
  const roots = [
    { path: '/workspace/app', label: 'app' },
    { path: '/workspace/shared', label: 'shared' },
  ]

  const first = await searchWorkspaceFileMentions({ roots, query: 'button', listWorkspaceFiles })
  const second = await searchWorkspaceFileMentions({ roots, query: 'read', listWorkspaceFiles })

  assert.deepEqual(first.map((file) => file.path), [
    'Button.ts',
    'src/button-utils.ts',
    'src/components/Button.tsx',
  ])
  assert.deepEqual(second.map((file) => file.path), ['README.md'])
  assert.deepEqual(calls.sort(), ['/workspace/app', '/workspace/shared'])
})

test('file mention search falls back when a provider-native backend fails', async () => {
  clearWorkspaceFileMentionSearchCache()
  let fallbackCalls = 0
  const results = await searchWorkspaceFileMentions({
    roots: [{ path: '/workspace/app' }],
    query: 'send',
    preferredBackend: {
      search: async () => {
        throw new Error('native search unavailable')
      },
    },
    listWorkspaceFiles: async ({ rootPath }) => {
      fallbackCalls += 1
      return {
        success: true,
        rootPath,
        files: [{ path: 'src/send.ts', absolutePath: '/workspace/app/src/send.ts' }],
        truncated: false,
        source: 'git',
      }
    },
  })

  assert.equal(fallbackCalls, 1)
  assert.equal(results[0]?.absolutePath, '/workspace/app/src/send.ts')
})
