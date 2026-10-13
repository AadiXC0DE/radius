export type ProjectWorkspaceCommandResult<T = undefined> =
  | {
      status: 'completed'
      value: T
      warning?: string
    }
  | {
      status: 'cancelled'
    }
  | {
      status: 'rejected'
      message: string
    }

export interface CreatedWorktreeCommandValue {
  workspaceId: string
  tabId?: number
  groupId?: string | null
  setupStarted: boolean
}

export interface AttachedProjectTabCommandValue {
  acceptedLayoutRevision: number
  acceptedRevision: number
  groupId: string
  tabId: number
}

export interface RenamedWorktreeCommandValue {
  acceptedLayoutRevision?: number
  acceptedRevision?: number
  groupId: string | null
  nativeCommitted: boolean
  tabIds: readonly number[]
  workspaceId: string
}

export function projectCommandErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
