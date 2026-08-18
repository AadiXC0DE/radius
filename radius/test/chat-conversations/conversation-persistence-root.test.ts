import assert from 'node:assert/strict'
import test from 'node:test'

import {
  persistenceRootForConversation,
  scratchPersistenceRootForRequest,
} from '../../src/renderer/features/chat/lib/conversation-persistence-root.ts'

test('persistenceRootForConversation prefers project roots', () => {
  assert.equal(
    persistenceRootForConversation(
      {
        id: 'chat:one',
        label: 'One',
        createdAt: 1,
        lastUsedAt: 1,
        workspace: {
          kind: 'scratch',
          scratchId: 'scratch:chat:one',
          persistenceRootPath: 'browser-shell:scratch:default:conversation:chat:one',
        },
      },
      { rootPath: '/tmp/project' },
      'browser-shell:scratch:fallback:chat:one',
    ),
    '/tmp/project',
  )
})

test('persistenceRootForConversation preserves durable scratch roots', () => {
  assert.equal(
    persistenceRootForConversation(
      {
        id: 'chat:one',
        label: 'One',
        createdAt: 1,
        lastUsedAt: 1,
        workspace: {
          kind: 'scratch',
          scratchId: 'scratch:chat:one',
          persistenceRootPath: 'browser-shell:scratch:default:conversation:chat:one',
        },
      },
      null,
      'browser-shell:scratch:fallback:chat:one',
    ),
    'browser-shell:scratch:default:conversation:chat:one',
  )
})

test('scratchPersistenceRootForRequest reuses provided roots before minting a new one', () => {
  assert.equal(
    scratchPersistenceRootForRequest(
      'chat:one',
      {
        browserTabId: 7,
        profileId: 'default',
        persistenceRootPath: 'browser-shell:scratch:provided:chat:one',
      },
      {
        persistenceRootPath: 'browser-shell:scratch:extras:chat:one',
      },
    ),
    'browser-shell:scratch:provided:chat:one',
  )

  assert.equal(
    scratchPersistenceRootForRequest(
      'chat:two',
      {
        browserTabId: 7,
        profileId: 'default',
        browsingSessionId: 'session-1',
      },
    ),
    'browser-shell:scratch:default:session-1:chat:two',
  )
})
