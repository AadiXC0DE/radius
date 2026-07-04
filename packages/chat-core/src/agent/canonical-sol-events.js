import { SOL_AGENT_EVENT_PROTOCOL, SOL_AGENT_EVENT_VERSION, } from './sol-events';
export function createCanonicalSolAgentEvent(input) {
    return {
        protocol: SOL_AGENT_EVENT_PROTOCOL,
        version: SOL_AGENT_EVENT_VERSION,
        eventId: input.eventId ?? `${input.turnId}:${input.seq}`,
        conversationId: input.conversationId,
        turnId: input.turnId,
        seq: input.seq,
        ...(input.parentId ? { parentId: input.parentId } : {}),
        createdAt: input.createdAt ?? Date.now(),
        kind: input.kind,
        ...(input.status ? { status: input.status } : {}),
        source: input.source ?? 'pi',
        runId: input.runId,
        payload: input.payload ?? {},
        ...(input.raw !== undefined ? { raw: input.raw } : {}),
    };
}
export function isCanonicalSolAgentEvent(value) {
    if (!value || typeof value !== 'object')
        return false;
    const event = value;
    return event.protocol === SOL_AGENT_EVENT_PROTOCOL
        && event.version === SOL_AGENT_EVENT_VERSION
        && typeof event.eventId === 'string'
        && typeof event.conversationId === 'string'
        && typeof event.turnId === 'string'
        && typeof event.seq === 'number'
        && Number.isFinite(event.seq)
        && typeof event.createdAt === 'number'
        && typeof event.kind === 'string'
        && typeof event.runId === 'string'
        && Boolean(event.payload && typeof event.payload === 'object');
}
function stringPayload(value, fallback = '') {
    return typeof value === 'string' ? value : fallback;
}
function numberPayload(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function recordPayload(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : undefined;
}
function systemPresentationPayload(value) {
    return value === 'stopped' || value === 'provider-backoff' || value === 'steering'
        ? value
        : undefined;
}
function isMemoryCitationPayload(value) {
    if (!value || typeof value !== 'object')
        return false;
    const citation = value;
    return Array.isArray(citation.entries) && Array.isArray(citation.threadIds);
}
function payloadToolMetadata(payload) {
    const tool = payload.tool;
    if (tool && typeof tool === 'object')
        return tool;
    return undefined;
}
function normalizeToolResult(result, status) {
    if (result && typeof result === 'object') {
        const value = result;
        if ('success' in value || 'error' in value)
            return result;
    }
    if (status === 'failed' || status === 'cancelled')
        return { error: result };
    return { success: result };
}
function isFileEditTool(event) {
    const kind = event.tool?.kind;
    if (kind === 'edit' || kind === 'write')
        return true;
    const haystack = `${event.toolName} ${event.toolLabel}`.toLowerCase();
    return haystack.includes('applypatch')
        || haystack.includes('apply_patch')
        || /\b(edit|write|patch)\b/.test(haystack);
}
function toolSuccessPayload(result) {
    const resultRecord = recordPayload(result);
    if (!resultRecord)
        return undefined;
    const success = recordPayload(resultRecord.success);
    return success ?? resultRecord;
}
function mergeToolDetails(payload) {
    const details = recordPayload(payload.details);
    return details ? { ...payload, ...details } : payload;
}
function normalizePatchPath(value) {
    if (typeof value !== 'string')
        return '';
    const normalized = value.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../'))
        return '';
    return normalized;
}
function normalizePatchHeaderPath(value) {
    if (!value)
        return '';
    let label = value.trim().split('\t')[0]?.trim() ?? '';
    if ((label.startsWith('"') && label.endsWith('"')) || (label.startsWith("'") && label.endsWith("'"))) {
        label = label.slice(1, -1);
    }
    if (label === '/dev/null')
        return '';
    if (label.startsWith('a/') || label.startsWith('b/'))
        label = label.slice(2);
    return normalizePatchPath(label);
}
function inferPatchPathFromUnifiedPatch(patch) {
    if (!patch)
        return '';
    let oldPath = '';
    let newPath = '';
    for (const line of patch.split('\n')) {
        if (line.startsWith('diff --git ')) {
            const parts = line.slice('diff --git '.length).trim().split(/\s+/);
            oldPath ||= normalizePatchHeaderPath(parts[0]);
            newPath ||= normalizePatchHeaderPath(parts[1]);
            continue;
        }
        if (line.startsWith('--- '))
            oldPath ||= normalizePatchHeaderPath(line.slice(4));
        if (line.startsWith('+++ '))
            newPath ||= normalizePatchHeaderPath(line.slice(4));
        if (oldPath && newPath)
            break;
    }
    return newPath || oldPath;
}
function textFromToolContent(value) {
    if (typeof value === 'string')
        return value;
    if (!Array.isArray(value))
        return '';
    return value
        .map((item) => {
        const record = recordPayload(item);
        return typeof record?.text === 'string' ? record.text : '';
    })
        .filter(Boolean)
        .join('\n');
}
function inferPatchPathFromToolText(text) {
    if (!text)
        return '';
    const candidates = text.match(/\b(?:in|to|from)\s+([A-Za-z0-9_./@+-]+\/[A-Za-z0-9_./@+-]+)(?=[\s.)]|$)/g) ?? [];
    for (let index = candidates.length - 1; index >= 0; index--) {
        const candidate = candidates[index].replace(/^(?:in|to|from)\s+/, '').replace(/[.)]+$/, '');
        const path = normalizePatchPath(candidate);
        if (path)
            return path;
    }
    return '';
}
function normalizePatchKind(value, payload) {
    if (value === 'add' || value === 'added' || value === 'new')
        return 'add';
    if (value === 'delete' || value === 'deleted' || value === 'remove' || value === 'removed')
        return 'delete';
    if (payload.newFile === true)
        return 'add';
    if (payload.beforeFullFileContent === '' && typeof payload.afterFullFileContent === 'string')
        return 'add';
    if (typeof payload.beforeFullFileContent === 'string' && typeof payload.afterFullFileContent !== 'string')
        return 'delete';
    if (typeof payload.afterFullFileContent === 'string' && typeof payload.beforeFullFileContent !== 'string')
        return 'add';
    return 'modify';
}
function splitPatchContentLines(content) {
    if (!content)
        return [];
    const withoutFinalNewline = content.endsWith('\n') ? content.slice(0, -1) : content;
    return withoutFinalNewline.split('\n');
}
function patchPathLabel(path, prefix) {
    return `${prefix}/${path.replace(/\t/g, ' ')}`;
}
function createFullFilePatch(path, kind, content) {
    const lines = splitPatchContentLines(content);
    const oldPath = kind === 'add' ? '/dev/null' : patchPathLabel(path, 'a');
    const newPath = kind === 'delete' ? '/dev/null' : patchPathLabel(path, 'b');
    const oldRange = kind === 'add' ? '0,0' : `1,${lines.length}`;
    const newRange = kind === 'delete' ? '0,0' : `1,${lines.length}`;
    const bodyPrefix = kind === 'add' ? '+' : '-';
    const header = [
        `diff --git ${patchPathLabel(path, 'a')} ${patchPathLabel(path, 'b')}`,
        kind === 'add' ? 'new file mode 100644' : 'deleted file mode 100644',
        `--- ${oldPath}`,
        `+++ ${newPath}`,
    ];
    const hunk = lines.length > 0
        ? [
            `@@ -${oldRange} +${newRange} @@`,
            ...lines.map((line) => `${bodyPrefix}${line}`),
        ]
        : [];
    return [...header, ...hunk, ''].join('\n');
}
function normalizeFirstChangedLine(value) {
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1;
}
function lineNumberedDisplayDiffBody(displayDiff) {
    const lines = [];
    let firstOldLine;
    let firstNewLine;
    for (const line of splitPatchContentLines(displayDiff)) {
        const match = /^([+-])\s*(\d+)(?:\s(.*))?$/.exec(line);
        if (!match)
            continue;
        const marker = match[1];
        const lineNumber = Number.parseInt(match[2] ?? '', 10);
        if (!Number.isFinite(lineNumber))
            continue;
        const content = match[3] ?? '';
        if (marker === '-')
            firstOldLine ??= lineNumber;
        if (marker === '+')
            firstNewLine ??= lineNumber;
        lines.push(`${marker}${content}`);
    }
    return lines.length > 0 ? { lines, firstOldLine, firstNewLine } : null;
}
function createPatchFromDisplayDiff(path, kind, displayDiff, firstChangedLine) {
    if (!displayDiff || isUnifiedPatch(displayDiff))
        return undefined;
    const body = lineNumberedDisplayDiffBody(displayDiff);
    if (!body)
        return undefined;
    const additions = body.lines.filter((line) => line.startsWith('+')).length;
    const deletions = body.lines.filter((line) => line.startsWith('-')).length;
    const fallbackLine = normalizeFirstChangedLine(firstChangedLine);
    const oldStart = body.firstOldLine ?? (additions > 0 && deletions === 0 ? Math.max(0, fallbackLine - 1) : fallbackLine);
    const newStart = body.firstNewLine ?? fallbackLine;
    const oldRange = deletions > 0 ? `${oldStart},${deletions}` : `${oldStart},0`;
    const newRange = additions > 0 ? `${newStart},${additions}` : `${newStart},0`;
    const oldPath = kind === 'add' ? '/dev/null' : patchPathLabel(path, 'a');
    const newPath = kind === 'delete' ? '/dev/null' : patchPathLabel(path, 'b');
    const header = [
        `diff --git ${patchPathLabel(path, 'a')} ${patchPathLabel(path, 'b')}`,
        ...(kind === 'add' ? ['new file mode 100644'] : []),
        ...(kind === 'delete' ? ['deleted file mode 100644'] : []),
        `--- ${oldPath}`,
        `+++ ${newPath}`,
        `@@ -${oldRange} +${newRange} @@`,
    ];
    return [...header, ...body.lines, ''].join('\n');
}
function countPatchLines(patch, prefix) {
    if (!patch)
        return undefined;
    let count = 0;
    for (const line of patch.split('\n')) {
        if (!line || line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@'))
            continue;
        if (line.startsWith(prefix))
            count += 1;
    }
    return count;
}
function isUnifiedPatch(value) {
    return Boolean(value?.trim() && /(^diff --git )|(^--- )|(^@@ )/m.test(value));
}
function filePatchFromPayload(payload) {
    const mergedPayload = mergeToolDetails(payload);
    const explicitPatch = stringPayload(mergedPayload.patch)
        || (isUnifiedPatch(stringPayload(mergedPayload.diffString)) ? stringPayload(mergedPayload.diffString) : '')
        || (isUnifiedPatch(stringPayload(mergedPayload.diff)) ? stringPayload(mergedPayload.diff) : '');
    const displayDiff = stringPayload(mergedPayload.diff)
        || stringPayload(mergedPayload.diffString);
    const path = normalizePatchPath(mergedPayload.path ?? mergedPayload.file_path ?? mergedPayload.filePath)
        || inferPatchPathFromUnifiedPatch(explicitPatch)
        || inferPatchPathFromToolText(stringPayload(mergedPayload.text) || textFromToolContent(mergedPayload.content));
    if (!path)
        return null;
    const kind = normalizePatchKind(mergedPayload.kind ?? mergedPayload.status, mergedPayload);
    const firstChangedLine = numberPayload(mergedPayload.firstChangedLine);
    const beforeContent = typeof mergedPayload.beforeFullFileContent === 'string' ? mergedPayload.beforeFullFileContent : undefined;
    const afterContent = typeof mergedPayload.afterFullFileContent === 'string'
        ? mergedPayload.afterFullFileContent
        : typeof mergedPayload.content === 'string' && kind === 'add'
            ? mergedPayload.content
            : undefined;
    const patch = explicitPatch
        || createPatchFromDisplayDiff(path, kind, displayDiff, firstChangedLine)
        || (afterContent !== undefined && kind === 'add' ? createFullFilePatch(path, 'add', afterContent) : '')
        || (beforeContent !== undefined && kind === 'delete' ? createFullFilePatch(path, 'delete', beforeContent) : '')
        || undefined;
    const linesAdded = numberPayload(mergedPayload.linesAdded)
        ?? numberPayload(mergedPayload.additions)
        ?? countPatchLines(patch, '+')
        ?? (kind === 'add' && afterContent !== undefined ? splitPatchContentLines(afterContent).length : undefined);
    const linesRemoved = numberPayload(mergedPayload.linesRemoved)
        ?? numberPayload(mergedPayload.deletions)
        ?? countPatchLines(patch, '-')
        ?? (kind === 'delete' && beforeContent !== undefined ? splitPatchContentLines(beforeContent).length : undefined);
    return {
        path,
        kind,
        ...(patch ? { patch } : {}),
        ...(displayDiff && displayDiff !== patch ? { displayDiff } : {}),
        ...(firstChangedLine !== undefined ? { firstChangedLine } : {}),
        ...(linesAdded !== undefined ? { linesAdded } : {}),
        ...(linesRemoved !== undefined ? { linesRemoved } : {}),
    };
}
function filePatchesFromToolEvent(event) {
    if (event.subtype !== 'completed' || !isFileEditTool(event))
        return [];
    const success = toolSuccessPayload(event.result);
    if (!success)
        return [];
    const args = recordPayload(event.args) ?? {};
    const files = Array.isArray(success.files)
        ? success.files.map(recordPayload).filter((file) => Boolean(file))
        : [{ ...args, ...success }];
    return files
        .map(filePatchFromPayload)
        .filter((file) => file !== null);
}
export function projectCanonicalSolEventToAgentEvents(event) {
    const base = {
        runId: event.runId,
        timestampMs: event.createdAt,
        raw: event,
        __adapter: event.source,
    };
    switch (event.kind) {
        case 'turn.started':
        case 'turn.heartbeat':
        case 'message.started':
            return [];
        case 'turn.completed': {
            const result = {
                ...base,
                type: 'result',
                exitCode: numberPayload(event.payload.exitCode) ?? (event.status === 'failed' ? 1 : 0),
            };
            return [result];
        }
        case 'turn.error': {
            const details = recordPayload(event.payload.details);
            const error = {
                ...base,
                type: 'error',
                message: stringPayload(event.payload.message, 'Agent turn failed.'),
                ...(details ? { details } : {}),
            };
            return [error];
        }
        case 'message.delta':
        case 'message.completed': {
            const assistant = {
                ...base,
                type: 'assistant',
                text: stringPayload(event.payload.text),
                modelCallId: stringPayload(event.payload.itemId, event.parentId ?? event.eventId),
                isFinal: event.kind === 'message.completed',
                ...(isMemoryCitationPayload(event.payload.memoryCitation)
                    ? { memoryCitation: event.payload.memoryCitation }
                    : {}),
            };
            return [assistant];
        }
        case 'reasoning.started':
        case 'reasoning.delta':
        case 'reasoning.completed': {
            const thinking = {
                ...base,
                type: 'thinking',
                subtype: event.kind === 'reasoning.started'
                    ? 'started'
                    : event.kind === 'reasoning.completed'
                        ? 'completed'
                        : 'delta',
                text: stringPayload(event.payload.text),
            };
            return [thinking];
        }
        case 'tool.started':
        case 'tool.output.delta':
        case 'tool.completed': {
            const tool = payloadToolMetadata(event.payload);
            const toolCall = {
                ...base,
                type: 'tool_call',
                subtype: event.kind === 'tool.started'
                    ? 'started'
                    : event.kind === 'tool.completed'
                        ? event.status === 'cancelled'
                            ? 'cancelled'
                            : 'completed'
                        : 'streaming',
                callId: stringPayload(event.payload.toolId, event.parentId ?? event.eventId),
                toolName: stringPayload(event.payload.toolName, 'tool'),
                toolLabel: stringPayload(event.payload.label, stringPayload(event.payload.toolName, 'Running tool')),
                ...(event.payload.labelAuthoritative === true ? { labelAuthoritative: true } : {}),
                args: event.payload.args,
                ...(event.kind === 'tool.output.delta'
                    ? { streamingOutput: stringPayload(event.payload.text) }
                    : {}),
                ...(event.kind === 'tool.completed'
                    ? { result: normalizeToolResult(event.payload.result, event.status) }
                    : {}),
                ...(tool ? { tool } : {}),
            };
            return [toolCall];
        }
        case 'permission.requested': {
            const request = event.payload.request;
            if (!request)
                return [];
            const toolCall = {
                ...base,
                type: 'tool_call',
                subtype: 'pending',
                callId: stringPayload(event.payload.toolId, request.permissionId),
                toolName: stringPayload(event.payload.toolName, 'permission'),
                toolLabel: request.summary,
                args: { permissionRequest: request },
                requiresApproval: true,
                permissionRequest: request,
                tool: {
                    kind: 'terminal',
                    protocol: 'bash',
                    isExploreLike: false,
                },
            };
            return [toolCall];
        }
        case 'permission.resolved':
        case 'permission.expired':
        case 'permission.cancelled': {
            const request = event.payload.request;
            const toolCall = {
                ...base,
                type: 'tool_call',
                subtype: event.kind === 'permission.resolved' ? 'started' : 'cancelled',
                callId: stringPayload(event.payload.toolId, stringPayload(event.payload.permissionId, event.eventId)),
                toolName: stringPayload(event.payload.toolName, 'permission'),
                toolLabel: request?.summary ?? 'Permission request',
                args: request ? { permissionRequest: request } : undefined,
                tool: {
                    kind: 'terminal',
                    protocol: 'bash',
                    isExploreLike: false,
                },
            };
            return [toolCall];
        }
        case 'context.updated': {
            const context = {
                ...base,
                type: 'context',
                subtype: 'updated',
                usedTokens: numberPayload(event.payload.usedTokens),
                maxTokens: numberPayload(event.payload.maxTokens),
                inputTokens: numberPayload(event.payload.inputTokens),
                outputTokens: numberPayload(event.payload.outputTokens),
                cachedTokens: numberPayload(event.payload.cachedTokens),
                contextSource: 'provider',
            };
            return [context];
        }
        case 'file.patch.updated':
            return [];
        case 'system.notice': {
            const presentation = systemPresentationPayload(event.payload.presentation);
            const details = recordPayload(event.payload.details);
            const system = {
                ...base,
                type: 'system',
                level: event.payload.level ?? 'info',
                message: stringPayload(event.payload.message),
                display: event.payload.display === 'status' ? 'status' : 'notice',
                ...(presentation ? { presentation } : {}),
                ...(details ? { details } : {}),
            };
            return [system];
        }
        default: {
            const _never = event.kind;
            return _never;
        }
    }
}
export function projectCanonicalSolEventsToAgentEvents(events) {
    return events.flatMap((event) => projectCanonicalSolEventToAgentEvents(event));
}
function eventToolPayload(event) {
    const metadata = event.tool;
    return {
        toolId: event.callId,
        toolName: event.toolName,
        label: event.toolLabel,
        args: event.args,
        result: event.result,
        text: event.streamingOutput,
        tool: metadata,
        kind: metadata?.kind,
        protocol: metadata?.protocol,
    };
}
export function agentEventToCanonicalSolEvents(event, context) {
    const runId = context.runId ?? event.runId;
    const createdAt = event.timestampMs ?? Date.now();
    const source = context.source ?? event.__adapter ?? 'pi';
    const mk = (kind, payload = {}, status, parentId) => createCanonicalSolAgentEvent({
        conversationId: context.conversationId,
        turnId: context.turnId,
        seq: context.nextSeq(),
        createdAt,
        kind,
        status,
        source,
        runId,
        payload,
        raw: event,
        parentId,
    });
    switch (event.type) {
        case 'thinking':
            return [mk(event.subtype === 'started'
                    ? 'reasoning.started'
                    : event.subtype === 'completed'
                        ? 'reasoning.completed'
                        : 'reasoning.delta', { text: event.text })];
        case 'assistant':
            return [mk(event.isFinal ? 'message.completed' : 'message.delta', {
                    itemId: event.modelCallId,
                    text: event.text,
                    role: 'assistant',
                    ...(event.memoryCitation ? { memoryCitation: event.memoryCitation } : {}),
                })];
        case 'tool_call': {
            if (event.permissionRequest) {
                return [mk('permission.requested', {
                        permissionId: event.permissionRequest.permissionId,
                        toolId: event.callId,
                        toolName: event.toolName,
                        request: event.permissionRequest,
                    }, 'blocked', event.callId)];
            }
            const payload = eventToolPayload(event);
            if (event.subtype === 'streaming')
                return [mk('tool.output.delta', payload, 'running', event.callId)];
            if (event.subtype === 'completed' || event.subtype === 'cancelled' || event.subtype === 'skipped') {
                const completed = mk('tool.completed', payload, event.subtype === 'cancelled' || event.subtype === 'skipped' ? 'cancelled' : 'completed', event.callId);
                if (event.subtype !== 'completed')
                    return [completed];
                const filePatchEvents = filePatchesFromToolEvent(event).map((file) => mk('file.patch.updated', {
                    toolId: event.callId,
                    toolName: event.toolName,
                    file,
                }, 'completed', event.callId));
                return [completed, ...filePatchEvents];
            }
            return [mk('tool.started', payload, event.subtype === 'pending' ? 'blocked' : 'running', event.callId)];
        }
        case 'context':
            return [mk('context.updated', {
                    usedTokens: event.usedTokens,
                    maxTokens: event.maxTokens,
                    inputTokens: event.inputTokens,
                    outputTokens: event.outputTokens,
                    cachedTokens: event.cachedTokens,
                })];
        case 'result':
            return [mk('turn.completed', { exitCode: event.exitCode }, event.exitCode && event.exitCode !== 0 ? 'failed' : 'completed')];
        case 'system':
            return [mk('system.notice', {
                    level: event.level,
                    message: event.message,
                    display: event.display,
                    ...(event.presentation ? { presentation: event.presentation } : {}),
                    ...(event.details ? { details: event.details } : {}),
                })];
        case 'error':
            return [mk('turn.error', {
                    message: event.message,
                    ...(event.details ? { details: event.details } : {}),
                }, 'failed')];
        case 'log': {
            const payload = {
                toolId: `log-${createdAt}`,
                toolName: 'log',
                label: event.source,
                text: event.text,
                tool: {
                    kind: 'terminal',
                    protocol: 'bash',
                    isExploreLike: false,
                },
            };
            return [mk('tool.output.delta', payload, 'running')];
        }
        case 'unknown':
            return [mk('system.notice', { level: 'info', message: event.originalType })];
    }
}
