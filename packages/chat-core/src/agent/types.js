/**
 * Agent Types - Normalized event types for multi-adapter support
 *
 * These types provide a common interface that all agent adapters must normalize to,
 * enabling plug-and-play support for different agents (Cursor, Claude Code, Codex, etc.)
 */
/**
 * Default labels for tool kinds
 */
export const DEFAULT_TOOL_LABELS = {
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
    unknown: 'Running tool',
};
