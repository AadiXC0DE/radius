export type SidebarNativeTransactionSnapshot = {
  cause?: {
    operationId?: string | null
  } | null
  ids: readonly number[]
  layoutRevision: number
  revision: number
}

export type SidebarNativeTransactionSnapshotCompletion<TSnapshot> =
  | { status: 'none' }
  | { status: 'equivalent'; snapshot: TSnapshot }
  | { status: 'diverged'; snapshot: TSnapshot }

function orderedIdsEqual(left: readonly number[], right: readonly number[]) {
  if (left.length !== right.length) return false
  return left.every((id, index) => id === right[index])
}

export function sidebarNativeTransactionSnapshotsEquivalent(
  left: SidebarNativeTransactionSnapshot,
  right: SidebarNativeTransactionSnapshot,
) {
  return left.revision === right.revision &&
    left.layoutRevision === right.layoutRevision &&
    orderedIdsEqual(left.ids, right.ids)
}

/**
 * Holds only snapshots emitted for a Radius-authored sidebar transaction while
 * that transaction still owns the drag preview. The transaction reply remains
 * the commit fence; unrelated native events continue through normal revision
 * reconciliation.
 */
export class SidebarNativeTransactionSnapshotGate<
  TSnapshot extends SidebarNativeTransactionSnapshot,
> {
  private readonly pending = new Map<string, TSnapshot | null>()

  begin(operationId: string) {
    this.pending.set(operationId, null)
  }

  has(operationId: string) {
    return this.pending.has(operationId)
  }

  quarantine(snapshot: TSnapshot) {
    const operationId = snapshot.cause?.operationId
    if (!operationId || !this.pending.has(operationId)) return false

    const current = this.pending.get(operationId)
    if (
      !current ||
      snapshot.revision > current.revision ||
      (
        snapshot.revision === current.revision &&
        snapshot.layoutRevision >= current.layoutRevision
      )
    ) {
      this.pending.set(operationId, snapshot)
    }
    return true
  }

  complete(
    operationId: string,
    authoritativeSnapshot: TSnapshot,
  ): SidebarNativeTransactionSnapshotCompletion<TSnapshot> {
    const snapshot = this.pending.get(operationId) ?? null
    this.pending.delete(operationId)
    if (!snapshot) return { status: 'none' }
    return sidebarNativeTransactionSnapshotsEquivalent(snapshot, authoritativeSnapshot)
      ? { status: 'equivalent', snapshot }
      : { status: 'diverged', snapshot }
  }

  fail(operationId: string) {
    const snapshot = this.pending.get(operationId) ?? null
    this.pending.delete(operationId)
    return snapshot
  }

  drain(): TSnapshot[] {
    const snapshots = [...this.pending.values()].filter(
      (snapshot): snapshot is TSnapshot => snapshot !== null,
    )
    this.pending.clear()
    return snapshots
  }
}
