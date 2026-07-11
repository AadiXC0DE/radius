/**
 * Agent Adapter Interface
 *
 * Defines the contract that all agent adapters must implement.
 * This enables plug-and-play support for different AI agents.
 */
import { reconcileText } from './reconcile-text';
// ============================================================================
// Base Adapter Class
// ============================================================================
/**
 * Abstract base class with default implementations
 * Extend this to create new adapters with less boilerplate
 */
export class BaseAgentAdapter {
    /**
     * Fallback tool-kind detection. Concrete adapters typically maintain a
     * lookup table of their own tool names and call `super.getToolKind(toolName)`
     * for anything outside the table. This regex-based default catches common
     * naming conventions so unknown tools still classify reasonably.
     *
     * IMPORTANT: Uses **word-boundary** matching, NOT substring. Substring
     * matching falsely classifies MCP tools whose names contain words like
     * "edit" (e.g. `pencil_get_editor_state` — "editor" → "edit"), which then
     * cascades into:
     *   - the wrong UI label ("Editing" for an MCP tool)
     *   - the processor's `applyToolCallEvent` treating it as an edit tool
     *     (closing the interleaved-explore batch and rendering standalone)
     *   - `isImageProcessingEdit` suppressing its `completed` event so the
     *     spinner is stuck forever.
     */
    getToolKind(toolName) {
        const lower = toolName.toLowerCase();
        if (/\b(grep|search)\b/.test(lower))
            return 'grep';
        if (/\b(read|view)\b/.test(lower))
            return 'read';
        if (/\b(edit|modify)\b/.test(lower))
            return 'edit';
        if (/\b(write|create)\b/.test(lower))
            return 'write';
        if (/\b(ls|list|dir)\b/.test(lower))
            return 'ls';
        if (/\b(terminal|exec|run|shell|bash)\b/.test(lower))
            return 'terminal';
        if (/\b(browser|web)\b/.test(lower))
            return 'browser';
        return 'unknown';
    }
    /**
     * Default tool label generation
     */
    getToolLabel(toolName, kind) {
        const labels = {
            grep: 'Searching',
            read: 'Reading',
            edit: 'Editing',
            write: 'Writing',
            ls: 'Listing',
            terminal: 'Running command',
            browser: 'Browsing',
            search: 'Searching',
            todos: 'Planning',
            subagent: 'Running subagent',
            compaction: 'Compacting context',
            skill: 'Loading skill',
            plan: 'Planning',
            question: 'Asking a question',
            unknown: toolName || 'Running tool',
        };
        return labels[kind];
    }
    /**
     * Default text reconciliation for streaming. Delegates to the shared helper
     * in `agent/reconcile-text.ts` so adapters, processors, and the streaming
     * service all share one implementation.
     */
    reconcileText(previous, incoming) {
        return reconcileText(previous, incoming);
    }
}
