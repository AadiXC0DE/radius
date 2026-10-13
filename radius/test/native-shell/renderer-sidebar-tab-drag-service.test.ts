import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererSidebarTabDragService,
  type RendererSidebarTabDragCommit,
  type RendererSidebarTabDragRuntimeBinding,
} from '../../src/renderer/features/tabs/runtime/renderer-sidebar-tab-drag-service.ts'
import type {
  SlotMoveOutcome,
  WorkspaceSnapshot,
} from '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'

function nativeSnapshot(
  ids: readonly number[],
  revision: number,
  operationId?: string,
  layoutRevision = revision + 100,
): BrowserShellElectronWebContentsCurrentWindowSnapshot {
  return {
    ids: [...ids],
    revision,
    layoutRevision,
    cause: operationId ? { source: 'radius', operationId } : null,
  } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
}

function workspaceSnapshot(
  ids: readonly number[],
  revision: number,
): WorkspaceSnapshot {
  return {
    workspaceRevision: revision,
    nativeRevision: revision,
    nativeLayoutRevision: revision + 100,
    orderedTabIds: [...ids],
    displayTabIds: [...ids],
    statesById: new Map(),
    activeTabId: ids[0] ?? null,
    groups: [],
    sections: [],
    splits: { slots: [], activeSlotId: null, focusedCellId: null },
    cause: null,
  }
}

function slotMoveOutcome(
  ids: readonly number[],
  revision: number,
  operationId: string,
): SlotMoveOutcome {
  const committedSnapshot = nativeSnapshot(ids, revision, operationId)
  return {
    committedResult: {
      acceptedRevision: revision,
      acceptedLayoutRevision: revision + 100,
      snapshot: committedSnapshot,
    } as BrowserShellElectronWebContentsTabTransactionResult,
    committedSnapshot,
    committedTargetNativeGroupId: null,
    groups: [],
    liveTabIds: [...ids],
    nativeJoinMemberTabIds: null,
    nextOrder: [...ids],
    snapshot: workspaceSnapshot(ids, revision),
    uniqueTabIds: [...ids],
  }
}

function binding(
  moveTabsToSlot: RendererSidebarTabDragRuntimeBinding['workspaceModel']['moveTabsToSlot'],
  overrides: Partial<RendererSidebarTabDragRuntimeBinding> = {},
): RendererSidebarTabDragRuntimeBinding {
  return {
    workspaceModel: { moveTabsToSlot },
    foldNativeSnapshot: () => {},
    presentCommitted: () => {},
    ...overrides,
  }
}

test('drag service owns operation identity and publishes the authoritative commit before resolving', async () => {
  const service = new RendererSidebarTabDragService()
  const owner = {}
  const calls: unknown[][] = []
  const outcome = slotMoveOutcome([8, 7], 13, 'sidebar-drop-7-1')

  service.bind(owner, binding(async (tabIds, newIndex, targetGroup, options) => {
    calls.push(['move', tabIds, newIndex, targetGroup, options])
    return outcome
  }, {
    presentCommitted: (commit) => {
      calls.push(['present', commit.outcome.committedSnapshot.ids])
      commit.onBeforeAuthoritativeSnapshotFold?.()
    },
  }))

  const result = await service.moveTabToSidebarSlot([7, 7], 1, null, {
    anchorPosition: 'after',
    anchorTabId: 8,
    expectedRevision: 12,
    onBeforeAuthoritativeSnapshotFold: () => calls.push(['relinquish-preview']),
    targetPinned: false,
  })

  const moveOptions = calls[0]?.[4] as {
    operationId: string
    expectedRevision?: number
    anchorTabId?: number | null
    anchorPosition?: 'after' | 'before'
    targetPinned?: boolean
  }
  assert.deepEqual(calls.slice(0, 3), [
    ['move', [7], 1, null, moveOptions],
    ['present', [8, 7]],
    ['relinquish-preview'],
  ])
  assert.equal(moveOptions.operationId, 'sidebar-drop-7-1')
  assert.equal(moveOptions.expectedRevision, 12)
  assert.equal(moveOptions.anchorTabId, 8)
  assert.equal(moveOptions.anchorPosition, 'after')
  assert.equal(moveOptions.targetPinned, false)
  assert.deepEqual(result, {
    acceptedRevision: 13,
    acceptedLayoutRevision: 113,
  })
})

test('drag service does not sample legacy sidebar DOM when debug logging is disabled', async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      querySelectorAll() {
        throw new Error('native drag service touched legacy sidebar DOM')
      },
    },
  })

  try {
    const service = new RendererSidebarTabDragService()
    const owner = {}
    service.bind(owner, binding(async () => slotMoveOutcome([2, 1], 4, 'sidebar-drop-1-1')))

    assert.deepEqual(
      await service.moveTabToSidebarSlot([1], 1, null),
      { acceptedRevision: 4, acceptedLayoutRevision: 104 },
    )
  } finally {
    if (originalDocument) {
      Object.defineProperty(globalThis, 'document', originalDocument)
    } else {
      Reflect.deleteProperty(globalThis, 'document')
    }
  }
})

test('event-before-reply is quarantined and an equivalent observer echo is deduplicated', async () => {
  const service = new RendererSidebarTabDragService()
  const owner = {}
  let resolveMove!: (outcome: SlotMoveOutcome | null) => void
  const pendingMove = new Promise<SlotMoveOutcome | null>((resolve) => {
    resolveMove = resolve
  })
  const folded: BrowserShellElectronWebContentsCurrentWindowSnapshot[] = []
  const commits: RendererSidebarTabDragCommit[] = []

  service.bind(owner, binding(() => pendingMove, {
    foldNativeSnapshot: (snapshot) => folded.push(snapshot),
    presentCommitted: (commit) => commits.push(commit),
  }))

  const resultPromise = service.moveTabToSidebarSlot([7], 1, null, {
    operationId: 'drag-equivalent',
  })
  const eventSnapshot = nativeSnapshot([8, 7], 14, 'drag-equivalent')
  assert.equal(service.quarantineNativeSnapshot(eventSnapshot), true)
  resolveMove(slotMoveOutcome([8, 7], 14, 'drag-equivalent'))

  assert.deepEqual(await resultPromise, {
    acceptedRevision: 14,
    acceptedLayoutRevision: 114,
  })
  assert.equal(commits.length, 1)
  assert.deepEqual(folded, [])
})

test('failed native commit releases a quarantined observer event', async () => {
  const service = new RendererSidebarTabDragService()
  const owner = {}
  let resolveMove!: (outcome: SlotMoveOutcome | null) => void
  const pendingMove = new Promise<SlotMoveOutcome | null>((resolve) => {
    resolveMove = resolve
  })
  const folded: BrowserShellElectronWebContentsCurrentWindowSnapshot[] = []

  service.bind(owner, binding(() => pendingMove, {
    foldNativeSnapshot: (snapshot) => folded.push(snapshot),
  }))

  const resultPromise = service.moveTabToSidebarSlot([7], 1, null, {
    operationId: 'drag-failed',
  })
  const eventSnapshot = nativeSnapshot([8, 7], 15, 'drag-failed')
  assert.equal(service.quarantineNativeSnapshot(eventSnapshot), true)
  resolveMove(null)

  assert.equal(await resultPromise, null)
  assert.deepEqual(folded, [eventSnapshot])
})

test('rejected native promise releases a quarantined observer event', async () => {
  const service = new RendererSidebarTabDragService()
  const folded: BrowserShellElectronWebContentsCurrentWindowSnapshot[] = []
  let rejectMove!: (error: Error) => void
  const pendingMove = new Promise<SlotMoveOutcome | null>((_resolve, reject) => {
    rejectMove = reject
  })
  service.bind({}, binding(() => pendingMove, {
    foldNativeSnapshot: (snapshot) => folded.push(snapshot),
  }))
  const resultPromise = service.moveTabToSidebarSlot([7], 1, null, {
    operationId: 'drag-rejected',
  })
  const eventSnapshot = nativeSnapshot([8, 7], 15, 'drag-rejected')
  assert.equal(service.quarantineNativeSnapshot(eventSnapshot), true)
  rejectMove(new Error('native rejected'))

  await assert.rejects(resultPromise, /native rejected/)
  assert.deepEqual(folded, [eventSnapshot])
})

test('a newer divergent observer event folds after the transaction reply', async () => {
  const service = new RendererSidebarTabDragService()
  const owner = {}
  let resolveMove!: (outcome: SlotMoveOutcome | null) => void
  const pendingMove = new Promise<SlotMoveOutcome | null>((resolve) => {
    resolveMove = resolve
  })
  const folded: BrowserShellElectronWebContentsCurrentWindowSnapshot[] = []
  const sequence: string[] = []

  service.bind(owner, binding(() => pendingMove, {
    foldNativeSnapshot: (snapshot) => {
      folded.push(snapshot)
      sequence.push(`fold:${snapshot.revision}`)
    },
    presentCommitted: () => sequence.push('present:16'),
  }))

  const resultPromise = service.moveTabToSidebarSlot([7], 1, null, {
    operationId: 'drag-diverged',
  })
  const newerEvent = nativeSnapshot([7, 8], 17, 'drag-diverged')
  assert.equal(service.quarantineNativeSnapshot(newerEvent), true)
  resolveMove(slotMoveOutcome([8, 7], 16, 'drag-diverged'))

  await resultPromise
  assert.deepEqual(folded, [newerEvent])
  assert.deepEqual(sequence, ['present:16', 'fold:17'])
})

test('a newer layout-only observer event folds after an equal-revision reply', async () => {
  const service = new RendererSidebarTabDragService()
  let resolveMove!: (outcome: SlotMoveOutcome | null) => void
  const pendingMove = new Promise<SlotMoveOutcome | null>((resolve) => {
    resolveMove = resolve
  })
  const folded: BrowserShellElectronWebContentsCurrentWindowSnapshot[] = []
  service.bind({}, binding(() => pendingMove, {
    foldNativeSnapshot: (snapshot) => folded.push(snapshot),
  }))

  const resultPromise = service.moveTabToSidebarSlot([7], 1, null, {
    operationId: 'drag-layout-diverged',
  })
  const newerLayout = nativeSnapshot([8, 7], 16, 'drag-layout-diverged', 118)
  assert.equal(service.quarantineNativeSnapshot(newerLayout), true)
  resolveMove(slotMoveOutcome([8, 7], 16, 'drag-layout-diverged'))

  await resultPromise
  assert.deepEqual(folded, [newerLayout])
})

test('release drains a quarantined snapshot before disabling the owner', async () => {
  const service = new RendererSidebarTabDragService()
  const owner = {}
  let resolveMove!: (outcome: SlotMoveOutcome | null) => void
  const pendingMove = new Promise<SlotMoveOutcome | null>((resolve) => {
    resolveMove = resolve
  })
  const folded: BrowserShellElectronWebContentsCurrentWindowSnapshot[] = []
  service.bind(owner, binding(() => pendingMove, {
    foldNativeSnapshot: (snapshot) => folded.push(snapshot),
  }))
  const resultPromise = service.moveTabToSidebarSlot([7], 1, null, {
    operationId: 'drag-release',
  })
  const eventSnapshot = nativeSnapshot([8, 7], 18, 'drag-release')
  assert.equal(service.quarantineNativeSnapshot(eventSnapshot), true)

  assert.equal(service.release(owner), true)
  assert.deepEqual(folded, [eventSnapshot])
  resolveMove(slotMoveOutcome([8, 7], 18, 'drag-release'))
  assert.equal(await resultPromise, null)
})

test('a timed-out gate releases its observer snapshot without abandoning the native promise', async () => {
  let timeoutCallback: (() => void) | null = null
  const service = new RendererSidebarTabDragService(
    25,
    (callback) => {
      timeoutCallback = callback
      return 1 as ReturnType<typeof setTimeout>
    },
    () => {},
  )
  let resolveMove!: (outcome: SlotMoveOutcome | null) => void
  const pendingMove = new Promise<SlotMoveOutcome | null>((resolve) => {
    resolveMove = resolve
  })
  const folded: BrowserShellElectronWebContentsCurrentWindowSnapshot[] = []
  service.bind({}, binding(() => pendingMove, {
    foldNativeSnapshot: (snapshot) => folded.push(snapshot),
  }))
  const resultPromise = service.moveTabToSidebarSlot([7], 1, null, {
    operationId: 'drag-timeout',
  })
  const eventSnapshot = nativeSnapshot([8, 7], 19, 'drag-timeout')
  assert.equal(service.quarantineNativeSnapshot(eventSnapshot), true)

  timeoutCallback?.()
  assert.deepEqual(folded, [eventSnapshot])
  resolveMove(slotMoveOutcome([8, 7], 19, 'drag-timeout'))
  assert.deepEqual(await resultPromise, {
    acceptedRevision: 19,
    acceptedLayoutRevision: 119,
  })
})

test('presentation failure preserves an already committed native result', async () => {
  const service = new RendererSidebarTabDragService()
  const folded: BrowserShellElectronWebContentsCurrentWindowSnapshot[] = []
  const outcome = slotMoveOutcome([8, 7], 20, 'drag-presentation-failure')
  service.bind({}, binding(async () => outcome, {
    foldNativeSnapshot: (snapshot) => folded.push(snapshot),
    presentCommitted: () => {
      throw new Error('presentation failed')
    },
  }))

  assert.deepEqual(await service.moveTabToSidebarSlot([7], 1, null, {
    operationId: 'drag-presentation-failure',
  }), {
    acceptedRevision: 20,
    acceptedLayoutRevision: 120,
  })
  assert.deepEqual(folded, [outcome.committedSnapshot])
})

test('an obsolete runtime owner cannot publish a completed drag', async () => {
  const service = new RendererSidebarTabDragService()
  const oldOwner = {}
  const currentOwner = {}
  let resolveMove!: (outcome: SlotMoveOutcome | null) => void
  const pendingMove = new Promise<SlotMoveOutcome | null>((resolve) => {
    resolveMove = resolve
  })
  const presentations: string[] = []

  service.bind(oldOwner, binding(() => pendingMove, {
    presentCommitted: () => presentations.push('old'),
  }))
  const resultPromise = service.moveTabToSidebarSlot([7], 1, null, {
    operationId: 'drag-stale-owner',
  })
  service.bind(currentOwner, binding(async () => null, {
    presentCommitted: () => presentations.push('current'),
  }))
  resolveMove(slotMoveOutcome([8, 7], 18, 'drag-stale-owner'))

  assert.equal(await resultPromise, null)
  assert.deepEqual(presentations, [])
})

test('same-owner rebind keeps the gate and publishes through the latest adapter', async () => {
  const service = new RendererSidebarTabDragService()
  const owner = {}
  let resolveMove!: (outcome: SlotMoveOutcome | null) => void
  const pendingMove = new Promise<SlotMoveOutcome | null>((resolve) => {
    resolveMove = resolve
  })
  const events: string[] = []
  service.bind(owner, binding(() => pendingMove, {
    foldNativeSnapshot: () => events.push('old-fold'),
    presentCommitted: () => events.push('old-present'),
  }))
  const resultPromise = service.moveTabToSidebarSlot([7], 1, null, {
    operationId: 'drag-rebind',
  })
  assert.equal(
    service.quarantineNativeSnapshot(nativeSnapshot([8, 7], 21, 'drag-rebind')),
    true,
  )
  service.bind(owner, binding(async () => null, {
    foldNativeSnapshot: () => events.push('new-fold'),
    presentCommitted: () => events.push('new-present'),
  }))
  resolveMove(slotMoveOutcome([8, 7], 21, 'drag-rebind'))

  assert.deepEqual(await resultPromise, {
    acceptedRevision: 21,
    acceptedLayoutRevision: 121,
  })
  assert.deepEqual(events, ['new-present'])
})
