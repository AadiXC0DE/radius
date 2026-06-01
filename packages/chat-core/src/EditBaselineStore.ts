import { createLogger } from '@inspector/logger'
const log = createLogger('chat')

/**
 * EditBaselineStore - Manages baseline state for stack-based undo/keep semantics
 * 
 * Key concepts:
 * - Baseline: The "kept" state of files after user clicks "Keep All"
 * - Pending Edits: Edits made since the last baseline (or conversation start)
 * - Stack semantics: Changes accumulate until kept or undone
 * 
 * Scenarios:
 * 1. Fresh conversation → baseline is undefined (undo reverts to git HEAD via beforeContent)
 * 2. User clicks "Keep All" → baseline = current file state, pending edits cleared
 * 3. More agent edits → pending edits accumulate
 * 4. User clicks "Undo All" → revert to baseline (not git HEAD)
 * 5. Granular undo → only affects edits after the last baseline
 */

export interface PendingEdit {
  /** Unique call ID from the agent tool call */
  callId: string
  /** File path relative to workspace */
  path: string
  /** Content before this edit (or empty if file was created) */
  beforeContent: string
  /** Content after this edit */
  afterContent: string
  /** Whether this edit created the file */
  isNewFile: boolean
  /** Timestamp when this edit was recorded */
  timestamp: number
  /** Agent run ID that made this edit */
  runId?: string
  /**
   * Optional unified diff string from Cursor agent.
   * When present, can be parsed into granular hunks for more precise undo.
   * Format: standard unified diff (like `git diff` output)
   */
  diffString?: string
  /**
   * Whether this edit is a snippet (true) or full file content (false).
   * Claude Code edits are snippets (old_string/new_string).
   * Cursor agent edits are typically full file contents.
   * When undefined, inferred based on content size heuristics.
   */
  isSnippet?: boolean
}

/**
 * Checkpoint pair for a single agent run - used for surgical undo
 */
export interface RunCheckpoints {
  /** Checkpoint created BEFORE the run started */
  before: string
  /** Checkpoint created AFTER the run completed (if available) */
  after?: string
  /** Timestamp when the run started */
  startedAt: number
  /** Timestamp when the run completed (if complete) */
  completedAt?: number
}

export interface ChatEditState {
  /** 
   * Baseline file contents - set when user clicks "Keep All"
   * Maps file path to content that should be preserved
   * undefined = no baseline (first undo reverts to original/git HEAD)
   */
  baseline: Map<string, string> | undefined

  /**
   * Baseline checkpoint ref captured at the moment of the last "Keep All".
   * Used to compute accurate stacked diffs (baseline → current) and to enable
   * git-based restore when desired.
   */
  baselineCheckpointRef?: string
  
  /**
   * Pending edits since last baseline (or conversation start)
   * Stored in chronological order (oldest first)
   */
  pendingEdits: PendingEdit[]
  
  /**
   * Set of callIds that have been handled (kept or undone)
   * Used to filter out already-processed edits
   */
  handledCallIds: Set<string>
  
  /**
   * Timestamp of last "Keep All" action
   */
  lastBaselineTimestamp?: number

  /**
   * Checkpoints per agent run ID.
   * Used for surgical undo: revert only one run's changes while preserving others.
   * Key: runId, Value: { before: checkpoint, after?: checkpoint }
   */
  runCheckpoints: Map<string, RunCheckpoints>
}

/**
 * Global store for edit baselines per chat
 */
class EditBaselineStoreImpl {
  private chatStates = new Map<string, ChatEditState>()

  /**
   * Get or create state for a chat
   */
  private getState(chatKey: string): ChatEditState {
    let state = this.chatStates.get(chatKey)
    if (!state) {
      state = {
        baseline: undefined,
        pendingEdits: [],
        handledCallIds: new Set(),
        runCheckpoints: new Map(),
      }
      this.chatStates.set(chatKey, state)
    }
    // Migration: ensure runCheckpoints exists for older states
    if (!state.runCheckpoints) {
      state.runCheckpoints = new Map()
    }
    return state
  }

  /**
   * Record an edit from an agent tool call
   */
  recordEdit(chatKey: string, edit: Omit<PendingEdit, 'timestamp'>): void {
    const state = this.getState(chatKey)
    
    // Don't record if already handled
    if (state.handledCallIds.has(edit.callId)) {
      return
    }
    
    // Check if we already have this edit
    const existingIndex = state.pendingEdits.findIndex(e => e.callId === edit.callId)
    
    const fullEdit: PendingEdit = {
      ...edit,
      timestamp: Date.now(),
    }
    
    if (existingIndex >= 0) {
      // Update existing edit (e.g., with afterContent from completed event)
      state.pendingEdits[existingIndex] = fullEdit
    } else {
      state.pendingEdits.push(fullEdit)
    }
  }

  /**
   * Get all pending edits for a chat (not yet handled)
   */
  getPendingEdits(chatKey: string): PendingEdit[] {
    const state = this.getState(chatKey)
    return state.pendingEdits.filter(edit => !state.handledCallIds.has(edit.callId))
  }

  /**
   * Get pending edits grouped by file path
   */
  getPendingEditsByFile(chatKey: string): Map<string, PendingEdit[]> {
    const edits = this.getPendingEdits(chatKey)
    const byFile = new Map<string, PendingEdit[]>()
    
    for (const edit of edits) {
      const existing = byFile.get(edit.path) || []
      existing.push(edit)
      byFile.set(edit.path, existing)
    }
    
    return byFile
  }

  /**
   * Get the current baseline for a chat
   */
  getBaseline(chatKey: string): Map<string, string> | undefined {
    const state = this.getState(chatKey)
    return state.baseline
  }

  /**
   * Get baseline content for a specific file
   */
  getBaselineForFile(chatKey: string, filePath: string): string | undefined {
    const baseline = this.getBaseline(chatKey)
    return baseline?.get(filePath)
  }

  /**
   * Set baseline for files (called on "Keep All")
   * 
   * @param chatKey - Chat identifier
   * @param fileContents - Map of file path to current content
   */
  setBaseline(chatKey: string, fileContents: Map<string, string>): void {
    const state = this.getState(chatKey)
    
    // Create or update baseline
    if (!state.baseline) {
      state.baseline = new Map()
    }
    
    for (const [path, content] of fileContents) {
      state.baseline.set(path, content)
    }
    
    state.lastBaselineTimestamp = Date.now()
  }

  /**
   * Mark call IDs as handled (kept or undone)
   */
  markCallIdsHandled(chatKey: string, callIds: string[]): void {
    const state = this.getState(chatKey)
    for (const id of callIds) {
      state.handledCallIds.add(id)
    }
    
    // Clean up pending edits that are now handled
    state.pendingEdits = state.pendingEdits.filter(
      edit => !state.handledCallIds.has(edit.callId)
    )
  }

  /**
   * Check if a callId has been handled
   */
  isCallIdHandled(chatKey: string, callId: string): boolean {
    const state = this.getState(chatKey)
    return state.handledCallIds.has(callId)
  }

  /**
   * Get all handled call IDs for a chat
   */
  getHandledCallIds(chatKey: string): Set<string> {
    const state = this.getState(chatKey)
    return new Set(state.handledCallIds)
  }

  /**
   * Get handled call IDs as an array (for persistence)
   */
  getHandledCallIdsArray(chatKey: string): string[] {
    const state = this.getState(chatKey)
    return Array.from(state.handledCallIds)
  }

  /**
   * Initialize handled call IDs from persisted data
   * This is called when loading chat history from disk
   */
  initializeHandledCallIds(chatKey: string, callIds: string[]): void {
    const state = this.getState(chatKey)
    for (const id of callIds) {
      state.handledCallIds.add(id)
    }
    // Clean up any pending edits that are now handled
    state.pendingEdits = state.pendingEdits.filter(
      edit => !state.handledCallIds.has(edit.callId)
    )
  }

  /**
   * Clear baseline for a chat (e.g., when starting fresh)
   */
  clearBaseline(chatKey: string): void {
    const state = this.getState(chatKey)
    state.baseline = undefined
    state.lastBaselineTimestamp = undefined
    state.baselineCheckpointRef = undefined
  }

  /**
   * Set the baseline checkpoint ref (called on "Keep All" after creating a checkpoint).
   */
  setBaselineCheckpointRef(chatKey: string, ref: string | undefined): void {
    const state = this.getState(chatKey)
    state.baselineCheckpointRef = ref && ref.trim().length > 0 ? ref.trim() : undefined
  }

  /**
   * Get the baseline checkpoint ref for a chat.
   */
  getBaselineCheckpointRef(chatKey: string): string | undefined {
    const state = this.getState(chatKey)
    return state.baselineCheckpointRef
  }

  /**
   * Reset all state for a chat
   */
  resetChat(chatKey: string): void {
    this.chatStates.delete(chatKey)
  }

  /**
   * Get baseline as a plain object (for passing to undo handler)
   */
  getBaselineObject(chatKey: string): Record<string, string> | undefined {
    const baseline = this.getBaseline(chatKey)
    if (!baseline || baseline.size === 0) {
      return undefined
    }
    
    const obj: Record<string, string> = {}
    for (const [path, content] of baseline) {
      obj[path] = content
    }
    return obj
  }

  /**
   * Determine if a file was created by the agent (has no baseline and first edit has empty beforeContent)
   */
  isAgentCreatedFile(chatKey: string, filePath: string): boolean {
    const state = this.getState(chatKey)
    
    // If we have a baseline for this file, it existed before
    if (state.baseline?.has(filePath)) {
      return false
    }
    
    // Find the first edit for this file
    const fileEdits = state.pendingEdits.filter(e => e.path === filePath)
    if (fileEdits.length === 0) {
      return false
    }
    
    // Sort by timestamp to get first edit
    fileEdits.sort((a, b) => a.timestamp - b.timestamp)
    const firstEdit = fileEdits[0]
    
    return firstEdit.isNewFile || !firstEdit.beforeContent || firstEdit.beforeContent.trim() === ''
  }

  // ============================================================================
  // Run Checkpoint Management (for surgical per-run undo)
  // ============================================================================

  /**
   * Record the "before" checkpoint when an agent run starts.
   * This should be called when a user message is sent (before the agent makes changes).
   */
  setRunBeforeCheckpoint(chatKey: string, runId: string, checkpointRef: string): void {
    const state = this.getState(chatKey)
    const existing = state.runCheckpoints.get(runId)
    if (existing) {
      // Update existing entry
      existing.before = checkpointRef
    } else {
      state.runCheckpoints.set(runId, {
        before: checkpointRef,
        startedAt: Date.now(),
      })
    }
  }

  /**
   * Record the "after" checkpoint when an agent run completes.
   * This captures the state after the agent's changes, enabling surgical undo.
   */
  setRunAfterCheckpoint(chatKey: string, runId: string, checkpointRef: string): void {
    const state = this.getState(chatKey)
    const existing = state.runCheckpoints.get(runId)
    if (existing) {
      existing.after = checkpointRef
      existing.completedAt = Date.now()
    } else {
      // If we don't have a before checkpoint, this is unusual but handle gracefully
      log.warn(`[EditBaselineStore] setRunAfterCheckpoint called without before checkpoint for runId: ${runId}`)
      state.runCheckpoints.set(runId, {
        before: checkpointRef, // Use same as after as fallback
        after: checkpointRef,
        startedAt: Date.now(),
        completedAt: Date.now(),
      })
    }
  }

  /**
   * Get checkpoints for a specific run.
   */
  getRunCheckpoints(chatKey: string, runId: string): RunCheckpoints | undefined {
    const state = this.getState(chatKey)
    return state.runCheckpoints.get(runId)
  }

  /**
   * Get all run checkpoints.
   */
  getAllRunCheckpoints(chatKey: string): Map<string, RunCheckpoints> {
    const state = this.getState(chatKey)
    return new Map(state.runCheckpoints)
  }

  /**
   * Get the unique run IDs that have pending (unhandled) edits.
   */
  getPendingRunIds(chatKey: string): Set<string> {
    const edits = this.getPendingEdits(chatKey)
    const runIds = new Set<string>()
    for (const edit of edits) {
      if (edit.runId) {
        runIds.add(edit.runId)
      }
    }
    return runIds
  }

  /**
   * Clear run checkpoints (e.g., when resetting or after successful undo)
   */
  clearRunCheckpoints(chatKey: string, runIds?: string[]): void {
    const state = this.getState(chatKey)
    if (runIds) {
      for (const runId of runIds) {
        state.runCheckpoints.delete(runId)
      }
    } else {
      state.runCheckpoints.clear()
    }
  }

  /**
   * Get aggregated file changes (for display in ReviewActionsPanel)
   * Returns the net change from baseline (or original) to current state
   */
  getAggregatedChanges(chatKey: string): Map<string, { 
    path: string
    beforeContent: string
    afterContent: string
    isNewFile: boolean
    callIds: string[]
  }> {
    const edits = this.getPendingEdits(chatKey)
    const baseline = this.getBaseline(chatKey)
    const aggregated = new Map<string, {
      path: string
      beforeContent: string
      afterContent: string
      isNewFile: boolean
      callIds: string[]
    }>()
    
    for (const edit of edits) {
      const existing = aggregated.get(edit.path)
      
      if (existing) {
        // Update: keep earliest beforeContent, use latest afterContent
        existing.afterContent = edit.afterContent
        if (!existing.callIds.includes(edit.callId)) {
          existing.callIds.push(edit.callId)
        }
      } else {
        // First edit for this file
        // If we have a baseline, use that as beforeContent
        const baselineContent = baseline?.get(edit.path)
        aggregated.set(edit.path, {
          path: edit.path,
          beforeContent: baselineContent ?? edit.beforeContent,
          afterContent: edit.afterContent,
          isNewFile: edit.isNewFile && !baselineContent,
          callIds: [edit.callId],
        })
      }
    }
    
    return aggregated
  }
}

export const EditBaselineStore = new EditBaselineStoreImpl()

