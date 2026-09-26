import assert from 'node:assert/strict'
import test from 'node:test'

import type { ProjectGitDiffLiveTurnMessage } from '../../src/shared/internal-pages/contracts/diffs.ts'
import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  RendererProjectGitDiffLiveTurnService,
} from '../../src/renderer/features/tabs/runtime/renderer-project-git-diff-live-turn-service.ts'

test('diff live-turn relay resolves every target from the latest authoritative snapshot', () => {
  let listener: ((update: ProjectGitDiffLiveTurnMessage) => void) | null = null
  let eventReleases = 0
  let tabs = [
    { tabId: 7, url: 'radius://diffs/?projectPath=%2Frepo' },
    { tabId: 8, url: 'https://example.com' },
  ]
  const handles = new Map([
    [7, { id: 7 }],
    [8, { id: 8 }],
    [9, { id: 9 }],
  ])
  const published: Array<{ tabId: number; turnId: string }> = []
  const service = new RendererProjectGitDiffLiveTurnService(
    {
      available: () => true,
      subscribe: (nextListener) => {
        listener = nextListener
        return () => { eventReleases += 1 }
      },
    },
    {
      publish: (webContents, update) => {
        published.push({ tabId: webContents.id, turnId: update.turnId })
      },
    },
  )
  const owner = {}
  const source = {
    getSnapshot: () => ({
      tabs,
      getWebContentsById: (tabId: number) => handles.get(tabId) ?? null,
    } as unknown as NativeBrowserShellTabsSourceSnapshot),
  }

  service.bind(owner, source)
  listener?.({
    conversationId: 'chat-1',
    projectPath: '/repo',
    turnId: 'turn-1',
    turnIndex: 1,
  })
  assert.deepEqual(published, [{ tabId: 7, turnId: 'turn-1' }])

  tabs = [
    { tabId: 7, url: 'https://example.com' },
    { tabId: 9, url: 'radius://diffs/?projectPath=%2Frepo' },
  ]
  listener?.({
    conversationId: 'chat-1',
    projectPath: '/repo',
    turnId: 'turn-2',
    turnIndex: 2,
  })
  assert.deepEqual(published, [
    { tabId: 7, turnId: 'turn-1' },
    { tabId: 9, turnId: 'turn-2' },
  ])

  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(eventReleases, 1)
})
