import { IncrementalAgentProcessor } from '../IncrementalAgentProcessor';
import { projectCanonicalSolEventToAgentEvents, } from './canonical-sol-events';
export function createSolAgentEventReducerState() {
    return {
        turnId: null,
        lastSeq: 0,
        events: [],
        agentEvents: [],
        agentItems: [],
        agentRuns: [],
        assistantText: '',
        tools: [],
        permissions: [],
        fileChanges: [],
        fileChangeSummary: {
            filesChanged: 0,
            linesAdded: 0,
            linesRemoved: 0,
        },
        contextState: null,
        pendingPermissionIds: [],
        terminalStatus: 'idle',
    };
}
export class SolAgentEventReducer {
    eventsById = new Map();
    orderedEvents = [];
    agentEvents = [];
    processor = new IncrementalAgentProcessor();
    assistantSegmentOrder = [];
    assistantSeenSegments = new Set();
    assistantDeltaTextBySegment = new Map();
    assistantFinalTextBySegment = new Map();
    toolsById = new Map();
    permissionsById = new Map();
    fileChangesByEventId = new Map();
    latestContextState = null;
    latestTurnId = null;
    lastSeqByTurnId = new Map();
    terminalStatus = 'idle';
    /**
     * Harness-declared interleaved grouping modes, read from `turn.started`
     * payloads (stamped by chat-turn-service from the manifest), keyed by
     * runId so mixed-provider conversations group each turn under its own
     * harness's mode. Absent on old journals, where the processor falls back
     * to the legacy source map keyed by each event's adapter.
     */
    interleavedToolGroupingByRunId = new Map();
    state = createSolAgentEventReducerState();
    getState() {
        return {
            ...this.state,
            events: this.state.events.slice(),
            agentEvents: this.state.agentEvents.slice(),
            agentItems: this.state.agentItems.slice(),
            agentRuns: this.state.agentRuns.map((run) => ({ ...run, items: run.items.slice() })),
            tools: this.state.tools.map((tool) => ({ ...tool })),
            permissions: this.state.permissions.map((permission) => ({ ...permission })),
            fileChanges: this.state.fileChanges.map((file) => ({ ...file })),
            fileChangeSummary: { ...this.state.fileChangeSummary },
            pendingPermissionIds: this.state.pendingPermissionIds.slice(),
            contextState: this.state.contextState ? { ...this.state.contextState } : null,
        };
    }
    reset() {
        this.eventsById.clear();
        this.orderedEvents = [];
        this.agentEvents = [];
        this.processor.reset();
        this.resetReducedState();
        this.state = createSolAgentEventReducerState();
    }
    apply(events, options = {}) {
        const uniqueNewEvents = [];
        for (const event of events) {
            if (this.eventsById.has(event.eventId))
                continue;
            this.eventsById.set(event.eventId, event);
            uniqueNewEvents.push(event);
        }
        if (uniqueNewEvents.length === 0)
            return this.getState();
        const orderedNewEvents = uniqueNewEvents.slice().sort(compareCanonicalEvents);
        const lastOrderedEvent = this.orderedEvents[this.orderedEvents.length - 1];
        const canAppend = !lastOrderedEvent ||
            orderedNewEvents.every((event, index) => {
                const previous = index === 0 ? lastOrderedEvent : orderedNewEvents[index - 1];
                return compareCanonicalEvents(previous, event) <= 0;
            });
        if (canAppend) {
            this.orderedEvents.push(...orderedNewEvents);
            this.agentEvents.push(...orderedNewEvents.flatMap((event) => projectCanonicalSolEventToAgentEvents(event)));
            for (const event of orderedNewEvents)
                this.applyReducedEvent(event);
        }
        else {
            // Out-of-order arrival (e.g. a fast turn ends before the surface
            // subscribes: the live push lands turn.completed first and the resume
            // backfill delivers the earlier events after it). Rebuild from scratch —
            // processor.reset() must leave no residue or re-fed events duplicate.
            this.orderedEvents = Array.from(this.eventsById.values()).sort(compareCanonicalEvents);
            this.agentEvents = this.orderedEvents.flatMap((event) => projectCanonicalSolEventToAgentEvents(event));
            this.processor.reset();
            this.resetReducedState();
            for (const event of this.orderedEvents)
                this.applyReducedEvent(event);
        }
        const ordered = this.orderedEvents;
        const processed = this.processor.processEvents(this.agentEvents, {
            isStreaming: options.isStreaming ?? false,
            ...(this.interleavedToolGroupingByRunId.size
                ? { interleavedToolGroupingByRunId: Object.fromEntries(this.interleavedToolGroupingByRunId) }
                : {}),
        });
        const assistantText = this.reduceAssistantText();
        const tools = Array.from(this.toolsById.values()).sort((a, b) => a.lastSeq - b.lastSeq);
        const permissions = Array.from(this.permissionsById.values()).sort((a, b) => a.lastSeq - b.lastSeq);
        const pendingPermissionIds = permissions
            .filter((permission) => permission.status === 'blocked')
            .map((permission) => permission.permissionId);
        const fileChanges = Array.from(this.fileChangesByEventId.values()).sort((a, b) => a.seq - b.seq);
        const fileChangeSummary = summarizeFileChanges(fileChanges);
        const latestTurnId = this.latestTurnId;
        this.state = {
            turnId: latestTurnId,
            lastSeq: latestTurnId ? this.lastSeqByTurnId.get(latestTurnId) ?? 0 : 0,
            events: ordered,
            agentEvents: this.agentEvents,
            agentItems: processed.items,
            agentRuns: processed.runs,
            assistantText,
            tools,
            permissions,
            fileChanges,
            fileChangeSummary,
            contextState: this.latestContextState,
            pendingPermissionIds,
            terminalStatus: ordered.length > 0 ? this.terminalStatus : 'idle',
        };
        return this.getState();
    }
    resetReducedState() {
        this.assistantSegmentOrder.length = 0;
        this.assistantSeenSegments.clear();
        this.assistantDeltaTextBySegment.clear();
        this.assistantFinalTextBySegment.clear();
        this.toolsById.clear();
        this.permissionsById.clear();
        this.fileChangesByEventId.clear();
        this.latestContextState = null;
        this.latestTurnId = null;
        this.lastSeqByTurnId.clear();
        this.terminalStatus = 'idle';
        this.interleavedToolGroupingByRunId.clear();
    }
    applyReducedEvent(event) {
        if (this.latestTurnId !== event.turnId) {
            this.latestTurnId = event.turnId;
            this.terminalStatus = 'running';
        }
        else if (this.terminalStatus === 'idle') {
            this.terminalStatus = 'running';
        }
        this.lastSeqByTurnId.set(event.turnId, Math.max(this.lastSeqByTurnId.get(event.turnId) ?? 0, event.seq));
        // Exhaustive over SolAgentEventKind: a new event kind must be classified
        // here (even as an explicit no-op) or it is a compile error — no kind can be
        // silently dropped from the reduced state.
        switch (event.kind) {
            case 'message.delta':
            case 'message.completed': {
                const segmentId = stringValue(event.payload.itemId, event.parentId ?? event.eventId);
                if (!this.assistantSeenSegments.has(segmentId)) {
                    this.assistantSeenSegments.add(segmentId);
                    this.assistantSegmentOrder.push(segmentId);
                }
                const text = stringValue(event.payload.text);
                if (text) {
                    if (event.kind === 'message.completed') {
                        this.assistantFinalTextBySegment.set(segmentId, text);
                    }
                    else {
                        const deltas = this.assistantDeltaTextBySegment.get(segmentId) ?? [];
                        deltas.push(text);
                        this.assistantDeltaTextBySegment.set(segmentId, deltas);
                    }
                }
                return;
            }
            case 'context.updated':
                this.latestContextState = contextStateFromEvent(event);
                return;
            case 'permission.requested':
            case 'permission.resolved':
            case 'permission.expired':
            case 'permission.cancelled':
                this.applyPermissionEvent(event);
                return;
            case 'tool.started':
            case 'tool.output.delta':
            case 'tool.completed':
                this.applyToolEvent(event);
                return;
            case 'file.patch.updated': {
                const fileChange = reduceFileChangeEvent(event);
                if (fileChange)
                    this.fileChangesByEventId.set(fileChange.eventId, fileChange);
                return;
            }
            case 'turn.completed':
            case 'turn.error':
                this.terminalStatus = terminalStatusFromEvent(event);
                return;
            // Intentionally not tracked in the reduced state (no-ops, but explicit so
            // the exhaustiveness check holds): lifecycle/heartbeat, message/reasoning
            // start markers, and reasoning/system rows handled by the processor layer.
            case 'turn.started': {
                const transcript = event.payload?.transcript;
                const mode = transcript?.interleavedTools;
                if (mode === 'all' || mode === 'explore-and-edits') {
                    this.interleavedToolGroupingByRunId.set(event.runId, mode);
                }
                return;
            }
            case 'turn.heartbeat':
            case 'message.started':
            case 'reasoning.started':
            case 'reasoning.delta':
            case 'reasoning.completed':
            case 'system.notice':
                return;
            default: {
                const _exhaustive = event.kind;
                void _exhaustive;
                return;
            }
        }
    }
    applyPermissionEvent(event) {
        const toolId = stringValue(event.payload.toolId, event.parentId ?? event.eventId);
        const existingTool = this.toolsById.get(toolId);
        const request = objectValue(event.payload.request);
        this.toolsById.set(toolId, {
            toolId,
            name: stringValue(event.payload.toolName, existingTool?.name ?? 'permission'),
            label: existingTool?.label ?? stringValue(request?.summary, 'Permission request'),
            status: event.kind === 'permission.requested'
                ? 'blocked'
                : event.kind === 'permission.resolved'
                    ? existingTool?.status === 'blocked'
                        ? 'running'
                        : existingTool?.status ?? 'running'
                    : event.kind === 'permission.expired'
                        ? 'expired'
                        : 'cancelled',
            args: existingTool?.args,
            output: existingTool?.output ?? '',
            result: existingTool?.result,
            lastSeq: event.seq,
            lastEventId: event.eventId,
        });
        const permissionId = stringValue(event.payload.permissionId, event.eventId);
        const existingPermission = this.permissionsById.get(permissionId);
        this.permissionsById.set(permissionId, {
            permissionId,
            toolId: stringValue(event.payload.toolId, existingPermission?.toolId),
            status: event.kind === 'permission.requested'
                ? 'blocked'
                : event.kind === 'permission.resolved'
                    ? 'completed'
                    : event.kind === 'permission.expired'
                        ? 'expired'
                        : 'cancelled',
            request: event.payload.request ?? existingPermission?.request,
            decision: event.payload.decision ?? existingPermission?.decision,
            guidance: event.payload.guidance ?? existingPermission?.guidance,
            lastSeq: event.seq,
        });
    }
    applyToolEvent(event) {
        const toolId = stringValue(event.payload.toolId, event.parentId ?? event.eventId);
        const existing = this.toolsById.get(toolId);
        const status = event.status
            ?? (event.kind === 'tool.completed'
                ? 'completed'
                : event.kind === 'tool.started' || event.kind === 'tool.output.delta'
                    ? 'running'
                    : existing?.status ?? 'running');
        const next = {
            toolId,
            name: stringValue(event.payload.toolName, existing?.name ?? 'tool'),
            label: stringValue(event.payload.label, existing?.label ?? stringValue(event.payload.toolName, 'Running tool')),
            status,
            args: objectValue(event.payload.args) ?? existing?.args,
            output: existing?.output ?? '',
            result: existing?.result,
            lastSeq: event.seq,
            lastEventId: event.eventId,
        };
        if (event.kind === 'tool.output.delta') {
            next.output += stringValue(event.payload.text);
        }
        if (event.kind === 'tool.completed') {
            next.result = event.payload.result;
        }
        this.toolsById.set(toolId, next);
    }
    reduceAssistantText() {
        return this.assistantSegmentOrder
            .map((segmentId) => this.assistantFinalTextBySegment.get(segmentId)
            ?? (this.assistantDeltaTextBySegment.get(segmentId) ?? []).join(''))
            .join('');
    }
}
function compareCanonicalEvents(a, b) {
    if (a.conversationId !== b.conversationId)
        return a.conversationId.localeCompare(b.conversationId);
    if (a.turnId === b.turnId)
        return a.seq - b.seq;
    if (a.createdAt !== b.createdAt)
        return a.createdAt - b.createdAt;
    return a.turnId.localeCompare(b.turnId);
}
function stringValue(value, fallback = '') {
    return typeof value === 'string' ? value : fallback;
}
function numberValue(value, fallback = 0) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
function objectValue(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : undefined;
}
function contextStateFromEvent(event) {
    const usedTokens = numberValue(event.payload.usedTokens);
    const maxTokens = numberValue(event.payload.maxTokens);
    return {
        tokensUsed: usedTokens,
        tokenLimit: maxTokens,
        percentageRemaining: maxTokens > 0
            ? Math.max(0, 100 - (usedTokens / maxTokens) * 100)
            : 100,
        inputTokens: typeof event.payload.inputTokens === 'number' ? event.payload.inputTokens : undefined,
        outputTokens: typeof event.payload.outputTokens === 'number' ? event.payload.outputTokens : undefined,
        cachedTokens: typeof event.payload.cachedTokens === 'number' ? event.payload.cachedTokens : undefined,
        source: 'provider',
        updatedAtMs: event.createdAt,
        messagesToCompact: 0,
    };
}
function terminalStatusFromEvent(event) {
    if (event.kind === 'turn.error' || event.status === 'failed')
        return 'failed';
    if (event.status === 'cancelled')
        return 'cancelled';
    return 'completed';
}
function reduceFileChangeEvent(event) {
    const file = objectValue(event.payload.file);
    const path = stringValue(file?.path, stringValue(event.payload.path, ''));
    if (!path)
        return null;
    const patch = typeof file?.patch === 'string'
        ? file.patch
        : typeof event.payload.patch === 'string'
            ? event.payload.patch
            : undefined;
    return {
        eventId: event.eventId,
        toolId: stringValue(event.payload.toolId, event.parentId),
        path,
        kind: stringValue(file?.kind, stringValue(event.payload.kind, 'modify')),
        linesAdded: numberValue(file?.linesAdded, numberValue(event.payload.linesAdded)),
        linesRemoved: numberValue(file?.linesRemoved, numberValue(event.payload.linesRemoved)),
        patch,
        seq: event.seq,
    };
}
function summarizeFileChanges(fileChanges) {
    const paths = new Set();
    let linesAdded = 0;
    let linesRemoved = 0;
    for (const file of fileChanges) {
        paths.add(file.path);
        linesAdded += file.linesAdded;
        linesRemoved += file.linesRemoved;
    }
    return {
        filesChanged: paths.size,
        linesAdded,
        linesRemoved,
    };
}
