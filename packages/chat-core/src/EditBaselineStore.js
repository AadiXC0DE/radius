import { createLogger } from '@inspector/logger';
const log = createLogger('chat');
/**
 * Global store for edit baselines per chat
 */
class EditBaselineStoreImpl {
    chatStates = new Map();
    /**
     * Get or create state for a chat
     */
    getState(chatKey) {
        let state = this.chatStates.get(chatKey);
        if (!state) {
            state = {
                baseline: undefined,
                pendingEdits: [],
                handledCallIds: new Set(),
                runCheckpoints: new Map(),
            };
            this.chatStates.set(chatKey, state);
        }
        // Migration: ensure runCheckpoints exists for older states
        if (!state.runCheckpoints) {
            state.runCheckpoints = new Map();
        }
        return state;
    }
    /**
     * Record an edit from an agent tool call
     */
    recordEdit(chatKey, edit) {
        const state = this.getState(chatKey);
        // Don't record if already handled
        if (state.handledCallIds.has(edit.callId)) {
            return;
        }
        // Check if we already have this edit
        const existingIndex = state.pendingEdits.findIndex(e => e.callId === edit.callId);
        const fullEdit = {
            ...edit,
            timestamp: Date.now(),
        };
        if (existingIndex >= 0) {
            // Update existing edit (e.g., with afterContent from completed event)
            state.pendingEdits[existingIndex] = fullEdit;
        }
        else {
            state.pendingEdits.push(fullEdit);
        }
    }
    /**
     * Get all pending edits for a chat (not yet handled)
     */
    getPendingEdits(chatKey) {
        const state = this.getState(chatKey);
        return state.pendingEdits.filter(edit => !state.handledCallIds.has(edit.callId));
    }
    /**
     * Get pending edits grouped by file path
     */
    getPendingEditsByFile(chatKey) {
        const edits = this.getPendingEdits(chatKey);
        const byFile = new Map();
        for (const edit of edits) {
            const existing = byFile.get(edit.path) || [];
            existing.push(edit);
            byFile.set(edit.path, existing);
        }
        return byFile;
    }
    /**
     * Get the current baseline for a chat
     */
    getBaseline(chatKey) {
        const state = this.getState(chatKey);
        return state.baseline;
    }
    /**
     * Get baseline content for a specific file
     */
    getBaselineForFile(chatKey, filePath) {
        const baseline = this.getBaseline(chatKey);
        return baseline?.get(filePath);
    }
    /**
     * Set baseline for files (called on "Keep All")
     *
     * @param chatKey - Chat identifier
     * @param fileContents - Map of file path to current content
     */
    setBaseline(chatKey, fileContents) {
        const state = this.getState(chatKey);
        // Create or update baseline
        if (!state.baseline) {
            state.baseline = new Map();
        }
        for (const [path, content] of fileContents) {
            state.baseline.set(path, content);
        }
        state.lastBaselineTimestamp = Date.now();
    }
    /**
     * Mark call IDs as handled (kept or undone)
     */
    markCallIdsHandled(chatKey, callIds) {
        const state = this.getState(chatKey);
        for (const id of callIds) {
            state.handledCallIds.add(id);
        }
        // Clean up pending edits that are now handled
        state.pendingEdits = state.pendingEdits.filter(edit => !state.handledCallIds.has(edit.callId));
    }
    /**
     * Check if a callId has been handled
     */
    isCallIdHandled(chatKey, callId) {
        const state = this.getState(chatKey);
        return state.handledCallIds.has(callId);
    }
    /**
     * Get all handled call IDs for a chat
     */
    getHandledCallIds(chatKey) {
        const state = this.getState(chatKey);
        return new Set(state.handledCallIds);
    }
    /**
     * Get handled call IDs as an array (for persistence)
     */
    getHandledCallIdsArray(chatKey) {
        const state = this.getState(chatKey);
        return Array.from(state.handledCallIds);
    }
    /**
     * Initialize handled call IDs from persisted data
     * This is called when loading chat history from disk
     */
    initializeHandledCallIds(chatKey, callIds) {
        const state = this.getState(chatKey);
        for (const id of callIds) {
            state.handledCallIds.add(id);
        }
        // Clean up any pending edits that are now handled
        state.pendingEdits = state.pendingEdits.filter(edit => !state.handledCallIds.has(edit.callId));
    }
    /**
     * Clear baseline for a chat (e.g., when starting fresh)
     */
    clearBaseline(chatKey) {
        const state = this.getState(chatKey);
        state.baseline = undefined;
        state.lastBaselineTimestamp = undefined;
        state.baselineCheckpointRef = undefined;
    }
    /**
     * Set the baseline checkpoint ref (called on "Keep All" after creating a checkpoint).
     */
    setBaselineCheckpointRef(chatKey, ref) {
        const state = this.getState(chatKey);
        state.baselineCheckpointRef = ref && ref.trim().length > 0 ? ref.trim() : undefined;
    }
    /**
     * Get the baseline checkpoint ref for a chat.
     */
    getBaselineCheckpointRef(chatKey) {
        const state = this.getState(chatKey);
        return state.baselineCheckpointRef;
    }
    /**
     * Reset all state for a chat
     */
    resetChat(chatKey) {
        this.chatStates.delete(chatKey);
    }
    /**
     * Get baseline as a plain object (for passing to undo handler)
     */
    getBaselineObject(chatKey) {
        const baseline = this.getBaseline(chatKey);
        if (!baseline || baseline.size === 0) {
            return undefined;
        }
        const obj = {};
        for (const [path, content] of baseline) {
            obj[path] = content;
        }
        return obj;
    }
    /**
     * Determine if a file was created by the agent (has no baseline and first edit has empty beforeContent)
     */
    isAgentCreatedFile(chatKey, filePath) {
        const state = this.getState(chatKey);
        // If we have a baseline for this file, it existed before
        if (state.baseline?.has(filePath)) {
            return false;
        }
        // Find the first edit for this file
        const fileEdits = state.pendingEdits.filter(e => e.path === filePath);
        if (fileEdits.length === 0) {
            return false;
        }
        // Sort by timestamp to get first edit
        fileEdits.sort((a, b) => a.timestamp - b.timestamp);
        const firstEdit = fileEdits[0];
        return firstEdit.isNewFile || !firstEdit.beforeContent || firstEdit.beforeContent.trim() === '';
    }
    // ============================================================================
    // Run Checkpoint Management (for surgical per-run undo)
    // ============================================================================
    /**
     * Record the "before" checkpoint when an agent run starts.
     * This should be called when a user message is sent (before the agent makes changes).
     */
    setRunBeforeCheckpoint(chatKey, runId, checkpointRef) {
        const state = this.getState(chatKey);
        const existing = state.runCheckpoints.get(runId);
        if (existing) {
            // Update existing entry
            existing.before = checkpointRef;
        }
        else {
            state.runCheckpoints.set(runId, {
                before: checkpointRef,
                startedAt: Date.now(),
            });
        }
    }
    /**
     * Record the "after" checkpoint when an agent run completes.
     * This captures the state after the agent's changes, enabling surgical undo.
     */
    setRunAfterCheckpoint(chatKey, runId, checkpointRef) {
        const state = this.getState(chatKey);
        const existing = state.runCheckpoints.get(runId);
        if (existing) {
            existing.after = checkpointRef;
            existing.completedAt = Date.now();
        }
        else {
            // If we don't have a before checkpoint, this is unusual but handle gracefully
            log.warn(`[EditBaselineStore] setRunAfterCheckpoint called without before checkpoint for runId: ${runId}`);
            state.runCheckpoints.set(runId, {
                before: checkpointRef, // Use same as after as fallback
                after: checkpointRef,
                startedAt: Date.now(),
                completedAt: Date.now(),
            });
        }
    }
    /**
     * Get checkpoints for a specific run.
     */
    getRunCheckpoints(chatKey, runId) {
        const state = this.getState(chatKey);
        return state.runCheckpoints.get(runId);
    }
    /**
     * Get all run checkpoints.
     */
    getAllRunCheckpoints(chatKey) {
        const state = this.getState(chatKey);
        return new Map(state.runCheckpoints);
    }
    /**
     * Get the unique run IDs that have pending (unhandled) edits.
     */
    getPendingRunIds(chatKey) {
        const edits = this.getPendingEdits(chatKey);
        const runIds = new Set();
        for (const edit of edits) {
            if (edit.runId) {
                runIds.add(edit.runId);
            }
        }
        return runIds;
    }
    /**
     * Clear run checkpoints (e.g., when resetting or after successful undo)
     */
    clearRunCheckpoints(chatKey, runIds) {
        const state = this.getState(chatKey);
        if (runIds) {
            for (const runId of runIds) {
                state.runCheckpoints.delete(runId);
            }
        }
        else {
            state.runCheckpoints.clear();
        }
    }
    /**
     * Get aggregated file changes (for display in ReviewActionsPanel)
     * Returns the net change from baseline (or original) to current state
     */
    getAggregatedChanges(chatKey) {
        const edits = this.getPendingEdits(chatKey);
        const baseline = this.getBaseline(chatKey);
        const aggregated = new Map();
        for (const edit of edits) {
            const existing = aggregated.get(edit.path);
            if (existing) {
                // Update: keep earliest beforeContent, use latest afterContent
                existing.afterContent = edit.afterContent;
                if (!existing.callIds.includes(edit.callId)) {
                    existing.callIds.push(edit.callId);
                }
            }
            else {
                // First edit for this file
                // If we have a baseline, use that as beforeContent
                const baselineContent = baseline?.get(edit.path);
                aggregated.set(edit.path, {
                    path: edit.path,
                    beforeContent: baselineContent ?? edit.beforeContent,
                    afterContent: edit.afterContent,
                    isNewFile: edit.isNewFile && !baselineContent,
                    callIds: [edit.callId],
                });
            }
        }
        return aggregated;
    }
}
export const EditBaselineStore = new EditBaselineStoreImpl();
