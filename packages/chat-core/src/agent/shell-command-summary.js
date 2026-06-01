const GENERIC_TOOL_LABELS = new Set([
    'running command',
    'ran command',
    'command',
    'running tool',
    'tool',
    'reading',
    'read',
    'searching',
    'searched',
    'listing',
    'listed',
]);
export function shellArgCommand(args) {
    return typeof args?.command === 'string'
        ? args.command
        : typeof args?.cmd === 'string'
            ? args.cmd
            : '';
}
export function shellArgPath(args) {
    for (const key of ['path', 'file', 'filename', 'file_path', 'filePath', 'target_file']) {
        const value = args?.[key];
        if (typeof value === 'string')
            return value;
    }
    return undefined;
}
export function basenameFromPath(value) {
    return value.split('/').filter(Boolean).pop() || value;
}
export function stripShellWrapper(command) {
    const shellMatch = command.match(/(?:\/bin\/(?:zsh|bash|sh)|zsh|bash|sh)\s+(?:-[a-z]+\s+)*['"]?(.+?)['"]?$/);
    return (shellMatch?.[1] ?? command).trim();
}
export function meaningfulToolLabel(label) {
    const cleaned = label.trim();
    if (!cleaned || GENERIC_TOOL_LABELS.has(cleaned.toLowerCase()))
        return '';
    return cleaned;
}
export function stripToolLabelPrefix(label, pattern) {
    return meaningfulToolLabel(label.replace(pattern, '').trim());
}
export function unquoteShellToken(value) {
    return (value ?? '').trim().replace(/^['"]|['"]$/g, '').replace(/[;|]+$/g, '');
}
export function shellCommandKind(command) {
    const inner = stripShellWrapper(command);
    if (/^\s*(cat|head|tail|less|more|nl)\b/.test(inner) || /\bsed\s+-n\b/.test(inner))
        return 'read';
    if (/^\s*(ls|tree|pwd)\b/.test(inner))
        return 'ls';
    if (/^\s*(rg|grep|ag|ack|find)\b/.test(inner))
        return 'search';
    return 'command';
}
export function fileFromShellReadCommand(command) {
    const inner = stripShellWrapper(command);
    const nlSedMatch = inner.match(/\bnl\s+(?:-[^\s]+\s+)*(?:"([^"]+)"|'([^']+)'|([^\s|<>]+))\s*\|\s*sed\s+-n\b/);
    if (nlSedMatch)
        return unquoteShellToken(nlSedMatch[1] ?? nlSedMatch[2] ?? nlSedMatch[3]);
    const nlMatch = inner.match(/\bnl\s+(?:-[^\s]+\s+)*(?:"([^"]+)"|'([^']+)'|([^\s|<>]+))/);
    if (nlMatch)
        return unquoteShellToken(nlMatch[1] ?? nlMatch[2] ?? nlMatch[3]);
    const sedMatch = inner.match(/\bsed\s+-n\s+['"][^'"]+['"]\s+(.+)$/);
    if (sedMatch)
        return unquoteShellToken(sedMatch[1]?.split(/\s+/)[0]);
    const readMatch = inner.match(/\b(?:cat|head|tail|less|more)\s+(?:-[a-zA-Z0-9]+\s+)*(.+)$/);
    if (!readMatch)
        return '';
    const args = readMatch[1].trim().split(/\s+/);
    return unquoteShellToken(args.find((arg) => !arg.startsWith('-') && !arg.startsWith('<<')));
}
export function searchQueryFromShellCommand(command) {
    const inner = stripShellWrapper(command);
    const quoted = inner.match(/(?:rg|grep|ag|ack|find)\s+(?:[^\s]*\s+)*["']([^"']+)["']/);
    if (quoted)
        return quoted[1];
    const unquoted = inner.match(/(?:rg|grep|ag|ack|find)\s+(?:-\w+\s+)*([^\s"'-][^\s]*)(?:\s|$)/);
    return unquoted?.[1] ?? '';
}
export function summarizeShellCommand(command) {
    const inner = stripShellWrapper(command);
    const nlSedMatch = inner.match(/\bnl\s+(?:-[^\s]+\s+)*(?:"([^"]+)"|'([^']+)'|([^\s|<>]+))\s*\|\s*sed\s+-n\s+['"]?(\d+),(\d+)p['"]?/);
    if (nlSedMatch) {
        const file = basenameFromPath(nlSedMatch[1] ?? nlSedMatch[2] ?? nlSedMatch[3] ?? '');
        const start = nlSedMatch[4];
        const end = nlSedMatch[5];
        return `Reading ${file}${start && end ? `:${start}-${end}` : ''}`;
    }
    const nlMatch = inner.match(/\bnl\s+(?:-[^\s]+\s+)*(?:"([^"]+)"|'([^']+)'|([^\s|<>]+))/);
    if (nlMatch)
        return `Reading ${basenameFromPath(nlMatch[1] ?? nlMatch[2] ?? nlMatch[3] ?? '')}`;
    const sedMatch = inner.match(/\bsed\s+-n\s+['"]?(\d+),(\d+)p['"]?\s+["']?([^"'\s|>]+)["']?/);
    if (sedMatch)
        return `Reading ${basenameFromPath(sedMatch[3])}:${sedMatch[1]}-${sedMatch[2]}`;
    const readMatch = inner.match(/\b(?:cat|head|tail|less|more)\s+(?:-[a-zA-Z0-9]+\s+)*["']?([^"'\s|>]+)["']?/);
    if (readMatch && !readMatch[1].startsWith('<<'))
        return `Reading ${basenameFromPath(readMatch[1])}`;
    if (/^\s*(ls|tree|pwd)\b/.test(inner))
        return 'Listing files';
    const searchMatch = inner.match(/(?:rg|grep|ag|ack|find)\s+(?:[^\s]*\s+)*["']([^"']+)["']/);
    if (searchMatch) {
        const query = searchMatch[1];
        return `Searching for ${query.length > 32 ? `${query.slice(0, 29)}...` : query}`;
    }
    if (/^\s*(rg|grep|ag|ack|find)\b/.test(inner))
        return 'Searching files';
    const truncated = inner.length > 72 ? `${inner.slice(0, 69)}...` : inner;
    return `Running ${truncated || 'command'}`;
}
