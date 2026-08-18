export const RADIUS_AGENT_EVENT_PROTOCOL = 'radius.agent.event';
export const RADIUS_AGENT_EVENT_VERSION = 1;
export function createRadiusAgentEventBase(input) {
    return {
        protocol: RADIUS_AGENT_EVENT_PROTOCOL,
        version: RADIUS_AGENT_EVENT_VERSION,
        ...input,
    };
}
export function projectRadiusAgentEventsToAgentEvents(events) {
    return events.flatMap((event) => projectRadiusAgentEventToAgentEvents(event));
}
export function projectRadiusAgentEventToAgentEvents(event) {
    switch (event.type) {
        case 'turn.started':
        case 'message.started':
        case 'reasoning.summary.started':
            return [];
        case 'context.updated': {
            const context = {
                type: 'context',
                subtype: 'updated',
                runId: event.runId,
                timestampMs: event.timestampMs,
                usedTokens: event.usedTokens,
                maxTokens: event.maxTokens,
                inputTokens: event.inputTokens,
                outputTokens: event.outputTokens,
                cachedTokens: event.cachedTokens,
                contextSource: 'provider',
                raw: event,
                __adapter: event.source,
            };
            return [context];
        }
        case 'turn.completed': {
            const result = {
                type: 'result',
                runId: event.runId,
                timestampMs: event.timestampMs,
                exitCode: event.exitCode ?? 0,
                raw: event,
                __adapter: event.source,
            };
            return [result];
        }
        case 'turn.error': {
            const error = {
                type: 'error',
                runId: event.runId,
                timestampMs: event.timestampMs,
                message: event.error.message,
                raw: event,
                __adapter: event.source,
            };
            return [error];
        }
        case 'system.notice':
            return [{
                    type: 'system',
                    runId: event.runId,
                    timestampMs: event.timestampMs,
                    level: event.level,
                    message: event.message,
                    display: event.display,
                    presentation: event.presentation,
                    details: event.details,
                    raw: event,
                    __adapter: event.source,
                }];
        case 'message.delta': {
            if (!event.text || event.text.trim().toLowerCase() === 'none')
                return [];
            const assistant = {
                type: 'assistant',
                runId: event.runId,
                timestampMs: event.timestampMs,
                text: event.text,
                modelCallId: event.itemId,
                isFinal: false,
                raw: event,
                __adapter: event.source,
            };
            return [assistant];
        }
        case 'message.completed': {
            if (!event.text || event.text.trim().toLowerCase() === 'none')
                return [];
            const assistant = {
                type: 'assistant',
                runId: event.runId,
                timestampMs: event.timestampMs,
                text: event.text,
                modelCallId: event.itemId,
                isFinal: true,
                raw: event,
                __adapter: event.source,
            };
            return [assistant];
        }
        case 'reasoning.started': {
            const thinking = {
                type: 'thinking',
                subtype: 'started',
                runId: event.runId,
                timestampMs: event.timestampMs,
                text: '',
                raw: event,
                __adapter: event.source,
            };
            return [thinking];
        }
        case 'reasoning.delta': {
            if (!event.text)
                return [];
            const thinking = {
                type: 'thinking',
                subtype: 'delta',
                runId: event.runId,
                timestampMs: event.timestampMs,
                text: event.text,
                raw: event,
                __adapter: event.source,
            };
            return [thinking];
        }
        case 'reasoning.completed':
            return [];
        case 'tool.started':
            return [projectRadiusToolEvent(event, 'started')];
        case 'tool.output.delta': {
            if (!event.text)
                return [];
            return [projectRadiusToolEvent(event, 'streaming', event.text)];
        }
        case 'file.patch.updated':
            return [projectRadiusFilePatchEvent(event)];
        case 'mcp.progress': {
            if (!event.message)
                return [];
            return [projectRadiusToolEvent(event, 'streaming', event.message)];
        }
        case 'tool.completed':
            return [projectRadiusToolEvent(event, event.status === 'cancelled' ? 'cancelled' : 'completed', undefined, event.result)];
    }
}
function toolMetadata(tool) {
    return {
        kind: tool.kind,
        protocol: tool.protocol,
        isExploreLike: tool.isExploreLike,
        ...(tool.command ? { command: tool.command } : {}),
        ...(tool.mcp ? { mcp: tool.mcp } : {}),
    };
}
function projectRadiusToolEvent(event, subtype, streamingOutput, result) {
    return {
        type: 'tool_call',
        subtype,
        runId: event.runId,
        timestampMs: event.timestampMs,
        callId: event.itemId,
        toolName: event.tool.name,
        toolLabel: event.tool.label,
        args: event.tool.args,
        ...(streamingOutput ? { streamingOutput } : {}),
        ...(result === undefined ? {} : { result: toAgentToolResult(event.tool, result, event.type === 'tool.completed' ? event.status : undefined) }),
        raw: event,
        __adapter: event.source,
        tool: toolMetadata(event.tool),
    };
}
function projectRadiusFilePatchEvent(event) {
    return {
        type: 'tool_call',
        subtype: 'streaming',
        runId: event.runId,
        timestampMs: event.timestampMs,
        callId: event.itemId,
        toolName: event.tool.name,
        toolLabel: event.tool.label,
        args: { ...(event.tool.args ?? {}), path: event.file.path },
        streamingOutput: event.file.patch ?? '',
        raw: event,
        __adapter: event.source,
        tool: toolMetadata(event.tool),
    };
}
function toAgentToolResult(tool, result, status) {
    if (status && status !== 'completed') {
        return { error: result };
    }
    if (tool.protocol === 'bash' || tool.kind === 'terminal') {
        const text = typeof result === 'string'
            ? result
            : typeof result === 'object' && result
                ? String(result.stdout ?? result.output ?? '')
                : '';
        return {
            success: {
                command: tool.command ?? '',
                stdout: text,
                stderr: typeof result === 'object' && result ? String(result.stderr ?? '') : '',
                exitCode: typeof result === 'object' && result && typeof result.exitCode === 'number'
                    ? result.exitCode
                    : 0,
            },
        };
    }
    return { success: result };
}
