import test from 'node:test'
import assert from 'node:assert/strict'

import {
  browserShellMetadataHasPersistentTabIdentity,
  browserShellMetadataWithTabExtras,
  browserShellTabExtrasFromMetadata,
  browserShellTabExtrasStore,
  resolveBrowserShellTabExtrasSync,
} from '../../src/renderer/features/tabs/state/tab-extras-store.ts'

test('tab extras store updates and removes extras by tab id', () => {
  browserShellTabExtrasStore.clear()

  browserShellTabExtrasStore.updateExtras(1, {
    activeConversationId: 'chat-1',
    projectPath: '/tmp/project',
  })

  assert.deepEqual(browserShellTabExtrasStore.getExtras(1), {
    activeConversationId: 'chat-1',
    projectPath: '/tmp/project',
  })

  browserShellTabExtrasStore.removeExtras(1)
  assert.equal(browserShellTabExtrasStore.getExtras(1), undefined)
})

test('tab extras store skips identical updates', () => {
  browserShellTabExtrasStore.clear()

  browserShellTabExtrasStore.updateExtras(1, {
    projectLabel: 'Project',
    projectPath: '/tmp/project',
  })

  let emitCount = 0
  const unsubscribe = browserShellTabExtrasStore.subscribe(() => {
    emitCount += 1
  })

  browserShellTabExtrasStore.updateExtras(1, {
    projectLabel: 'Project',
    projectPath: '/tmp/project',
  })

  unsubscribe()
  assert.equal(emitCount, 0)
})

test('tab extras store transfers extras between tab ids', () => {
  browserShellTabExtrasStore.clear()

  browserShellTabExtrasStore.updateExtras(1, {
    activeConversationId: 'chat-1',
    projectPath: '/tmp/project',
  })
  const transferred = browserShellTabExtrasStore.transferExtras(1, 2, {
    projectLabel: 'Project',
  })

  assert.equal(browserShellTabExtrasStore.getExtras(1), undefined)
  assert.deepEqual(transferred, {
    activeConversationId: 'chat-1',
    projectPath: '/tmp/project',
    projectLabel: 'Project',
  })
  assert.deepEqual(browserShellTabExtrasStore.getExtras(2), transferred)
})

test('native metadata replaces stale persisted extras without losing live conversation state', () => {
  browserShellTabExtrasStore.clear()
  browserShellTabExtrasStore.updateExtras(7, {
    activeConversationId: 'conversation-1',
    profileId: 'stale-profile',
    projectPath: '/tmp/stale-project',
  })

  browserShellTabExtrasStore.replacePersistedExtras(7, {
    profileId: 'restored-profile',
  })

  assert.deepEqual(browserShellTabExtrasStore.getExtras(7), {
    activeConversationId: 'conversation-1',
    profileId: 'restored-profile',
  })
})

test('retry state is session-only and survives same-workspace metadata reconciliation', () => {
  browserShellTabExtrasStore.clear()
  const extras = { workspaceId: 'failed-1', worktreeStatus: 'creating' as const, worktreeRetrying: true }
  browserShellTabExtrasStore.updateExtras(7, extras)
  const metadata = browserShellMetadataWithTabExtras({}, extras, false)
  assert.equal(JSON.stringify(metadata).includes('worktreeRetrying'), false)
  browserShellTabExtrasStore.replacePersistedExtras(7, browserShellTabExtrasFromMetadata(metadata)!)
  assert.equal(browserShellTabExtrasStore.getExtras(7)?.worktreeRetrying, true)
  browserShellTabExtrasStore.replacePersistedExtras(7, { workspaceId: 'replacement', worktreeStatus: 'creating' })
  assert.equal(browserShellTabExtrasStore.getExtras(7)?.worktreeRetrying, undefined)
})

test('local persistence never restores a live retry flag', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let persisted = ''
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    localStorage: { setItem: (_key: string, value: string) => { persisted = value } },
  } })
  try {
    browserShellTabExtrasStore.clear()
    browserShellTabExtrasStore.updateExtras(7, { workspaceId: 'failed-1', worktreeRetrying: true })
    assert.equal(JSON.parse(persisted)['7'].workspaceId, 'failed-1')
    assert.equal(JSON.parse(persisted)['7'].worktreeRetrying, undefined)
    assert.equal(browserShellTabExtrasStore.getExtras(7)?.worktreeRetrying, true)
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else Reflect.deleteProperty(globalThis, 'window')
    browserShellTabExtrasStore.clear()
  }
})

test('tab extras metadata preserves native identity and declares project persistence', () => {
  const metadata = browserShellMetadataWithTabExtras(
    {
      electronPersistentTab: { id: 'native-tab-id', kind: 'pinned' },
      custom: { retained: true },
    },
    {
      activeConversationId: 'renderer-only-conversation',
      profileId: 'profile-1',
      projectPath: '/tmp/project-worktree',
      projectLabel: 'Project worktree',
      workspaceKind: 'worktree',
      workspaceId: 'workspace-1',
      sourceProjectPath: '/tmp/project',
      browsingSessionId: 'browser-session-1',
      persistenceRootPath: '/tmp/project',
      git: { worktreePath: '/tmp/project-worktree', branch: 'feature/persistent-tabs' },
    },
    false,
  )

  assert.deepEqual(metadata, {
    electronPersistentTab: { id: 'native-tab-id', kind: 'project' },
    custom: { retained: true },
    radius: {
      tabExtras: {
        profileId: 'profile-1',
        projectPath: '/tmp/project-worktree',
        projectLabel: 'Project worktree',
        workspaceKind: 'worktree',
        workspaceId: 'workspace-1',
        sourceProjectPath: '/tmp/project',
        browsingSessionId: 'browser-session-1',
        persistenceRootPath: '/tmp/project',
        git: { worktreePath: '/tmp/project-worktree', branch: 'feature/persistent-tabs' },
      },
    },
  })
  assert.deepEqual(browserShellTabExtrasFromMetadata(metadata), {
    profileId: 'profile-1',
    projectPath: '/tmp/project-worktree',
    projectLabel: 'Project worktree',
    workspaceKind: 'worktree',
    workspaceId: 'workspace-1',
    sourceProjectPath: '/tmp/project',
    browsingSessionId: 'browser-session-1',
    persistenceRootPath: '/tmp/project',
    git: { worktreePath: '/tmp/project-worktree', branch: 'feature/persistent-tabs' },
  })
})

test('detaching a project tab tells the native service whether it remains pinned', () => {
  const attached = {
    electronPersistentTab: { id: 'native-tab-id', kind: 'project' },
    radius: { tabExtras: { projectPath: '/tmp/project' } },
  }

  assert.deepEqual(
    browserShellMetadataWithTabExtras(attached, {}, false).electronPersistentTab,
    { id: 'native-tab-id', kind: 'none' },
  )
  assert.deepEqual(
    browserShellMetadataWithTabExtras(attached, {}, true).electronPersistentTab,
    { id: 'native-tab-id', kind: 'pinned' },
  )
})

test('pinned group membership projects a stable native persistent group marker', () => {
  const attached = browserShellMetadataWithTabExtras(
    { custom: { retained: true } },
    { profileId: 'default' },
    false,
    'group-local-1',
  )
  assert.deepEqual(attached.electronPersistentTab, {
    kind: 'group',
    groupId: 'group-local-1',
  })
  assert.equal(browserShellMetadataHasPersistentTabIdentity({
    electronPersistentTab: {
      id: 'native-tab-id',
      kind: 'group',
      groupId: 'persistent-group-id',
    },
  }), true)

  assert.deepEqual(
    browserShellMetadataWithTabExtras(
      {
        electronPersistentTab: {
          id: 'native-tab-id',
          kind: 'group',
          groupId: 'persistent-group-id',
        },
      },
      { profileId: 'default' },
      false,
    ).electronPersistentTab,
    { id: 'native-tab-id', kind: 'none' },
  )
})

test('a natively grouped tab keeps its persistent marker until its group is projected', () => {
  const grouped = {
    electronPersistentTab: {
      id: 'native-tab-id',
      kind: 'group',
      groupId: 'persistent-group-id',
    },
  }

  assert.deepEqual(
    browserShellMetadataWithTabExtras(grouped, { profileId: 'default' }, false, undefined, true)
      .electronPersistentTab,
    grouped.electronPersistentTab,
  )
  assert.deepEqual(
    browserShellMetadataWithTabExtras(
      { electronPersistentTab: { id: 'native-tab-id', kind: 'project' } },
      {},
      false,
      undefined,
      true,
    ).electronPersistentTab,
    { id: 'native-tab-id', kind: 'project' },
  )
  assert.deepEqual(
    browserShellMetadataWithTabExtras(grouped, { profileId: 'default' }, false, undefined, false)
      .electronPersistentTab,
    { id: 'native-tab-id', kind: 'none' },
  )
})

test('local project changes win over stale metadata while native projection changes hydrate the store', () => {
  const profileOnly = { profileId: 'default' }
  const project = {
    profileId: 'default',
    projectPath: '/tmp/project',
    projectLabel: 'Project',
  }

  assert.deepEqual(
    resolveBrowserShellTabExtrasSync(
      { metadataExtras: profileOnly, storedExtras: profileOnly },
      { metadataExtras: profileOnly, storedExtras: project },
      false,
    ),
    { effectiveExtras: project, replaceStoredExtras: false },
  )

  assert.deepEqual(
    resolveBrowserShellTabExtrasSync(
      { metadataExtras: profileOnly, storedExtras: profileOnly },
      { metadataExtras: project, storedExtras: profileOnly },
      true,
    ),
    { effectiveExtras: project, replaceStoredExtras: true },
  )

  assert.deepEqual(
    resolveBrowserShellTabExtrasSync(
      { metadataExtras: project, storedExtras: project },
      { metadataExtras: project, storedExtras: profileOnly },
      true,
    ),
    { effectiveExtras: profileOnly, replaceStoredExtras: false },
  )
})

test('initial native persistent metadata replaces stale renderer extras', () => {
  const metadata = {
    electronPersistentTab: { id: 'native-id', kind: 'project' },
  }
  assert.equal(browserShellMetadataHasPersistentTabIdentity(metadata), true)
  assert.deepEqual(
    resolveBrowserShellTabExtrasSync(
      undefined,
      {
        metadataExtras: { profileId: 'restored' },
        storedExtras: { profileId: 'stale', projectPath: '/tmp/stale' },
      },
      browserShellMetadataHasPersistentTabIdentity(metadata),
    ),
    {
      effectiveExtras: { profileId: 'restored' },
      replaceStoredExtras: true,
    },
  )
})

test('a creation workspace seed beats profile-only bootstrap without a native persistent id', () => {
  const metadataExtras = { profileId: 'profile', projectPath: '/repo/worktree', workspaceKind: 'worktree' as const }
  assert.deepEqual(resolveBrowserShellTabExtrasSync(undefined,
    { metadataExtras, storedExtras: { profileId: 'profile' } }, false),
  { effectiveExtras: metadataExtras, replaceStoredExtras: true })
})

test('creation seed adoption preserves intentional local bindings and later detachments', () => {
  const metadataExtras = { profileId: 'profile', projectPath: '/repo/worktree' }
  for (const storedExtras of [
    { profileId: 'profile', activeConversationId: 'existing' },
    { profileId: 'profile', persistenceRootPath: 'scratch:existing' },
    { profileId: 'profile', projectPath: '/different/worktree' },
    { profileId: 'different-profile' },
  ]) {
    assert.deepEqual(resolveBrowserShellTabExtrasSync(undefined, { metadataExtras, storedExtras }, false),
      { effectiveExtras: storedExtras, replaceStoredExtras: false })
  }
  const detached = { profileId: 'profile' }
  assert.deepEqual(resolveBrowserShellTabExtrasSync(
    { metadataExtras, storedExtras: metadataExtras }, { metadataExtras, storedExtras: detached }, false),
  { effectiveExtras: detached, replaceStoredExtras: false })
})


test('runtime-only birth metadata survives profile bootstrap and roundtrips draft revisions', () => {
  const startChatRuntime = { provider: 'codex-bridge', model: 'codex-bridge/gpt-5.4', intelligenceLevel: 'xhigh',
    speed: 'fast', agentExecutionMode: 'project', revision: 3 } as const
  const extras = { profileId: 'profile', startChatRuntime }
  const metadata = browserShellMetadataWithTabExtras(undefined, extras, false)
  assert.deepEqual(browserShellTabExtrasFromMetadata(metadata), extras)
  assert.deepEqual(resolveBrowserShellTabExtrasSync(undefined,
    { metadataExtras: extras, storedExtras: { profileId: 'profile' } }, false),
    { effectiveExtras: extras, replaceStoredExtras: true })
  assert.equal(browserShellTabExtrasFromMetadata({ radius: { tabExtras: { startChatRuntime: { model: 42 } } } }), undefined)
  // "Pinned for the user" survives a restart with the selection, and means nothing without one.
  const pinned = { ...extras, startChatRuntimePinned: true }
  assert.deepEqual(browserShellTabExtrasFromMetadata(browserShellMetadataWithTabExtras(undefined, pinned, false)), pinned)
  assert.deepEqual(browserShellTabExtrasFromMetadata({ radius: { tabExtras: { profileId: 'profile', startChatRuntimePinned: true } } }),
    { profileId: 'profile' })
})
