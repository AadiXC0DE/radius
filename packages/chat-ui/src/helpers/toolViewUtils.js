export function getFileName(filePath) {
    if (!filePath)
        return '';
    const lastSlash = filePath.lastIndexOf('/');
    return lastSlash === -1 ? filePath : filePath.substring(lastSlash + 1);
}
export function getDirectoryName(path) {
    const parts = path.split('/').filter(Boolean);
    return parts.length > 0 ? parts[parts.length - 1] : path || '.';
}
export function getDirectoryPath(filePath) {
    const lastSlash = filePath.lastIndexOf('/');
    if (lastSlash === -1)
        return null;
    return filePath.substring(0, lastSlash);
}
export function getDomain(url) {
    try {
        return new URL(url).hostname;
    }
    catch {
        return url;
    }
}
/**
 * "Is this edit creating a brand new file?" — same rule used everywhere
 * we render an Edit/Write tool result: prefer the inferred answer (no
 * before-content + non-empty after-content), and fall back to whatever
 * the tool itself reported via `success.newFile` when we can't infer.
 */
export function deriveIsNewFile(beforeContent, afterContent, explicitNewFile) {
    if (!beforeContent && afterContent)
        return true;
    return Boolean(explicitNewFile);
}
/**
 * Multi-file edits arrive as `success.files = [{ path, ... }, ...]`.
 * Return the array (filtered to plain objects) or an empty array; an
 * empty result is the renderer's signal to fall back to the single-file
 * branch.
 */
export function extractFileResults(success) {
    if (!success || typeof success !== 'object')
        return [];
    const candidate = success.files;
    if (!Array.isArray(candidate))
        return [];
    return candidate.filter((file) => Boolean(file) && typeof file === 'object');
}
function readString(source, key) {
    const value = source[key];
    return typeof value === 'string' ? value : undefined;
}
function textFromContentBlock(value) {
    if (typeof value === 'string')
        return value;
    if (!value || typeof value !== 'object')
        return '';
    const record = value;
    if (typeof record.text === 'string')
        return record.text;
    if (typeof record.content === 'string')
        return record.content;
    if (typeof record.value === 'string')
        return record.value;
    return '';
}
export function toolContentToString(value) {
    if (typeof value === 'string')
        return value;
    if (value === undefined || value === null)
        return '';
    if (Array.isArray(value)) {
        return value
            .map(textFromContentBlock)
            .filter((part) => part.length > 0)
            .join('\n');
    }
    return textFromContentBlock(value);
}
function isEmptyToolContentEnvelope(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const record = value;
    if (!Array.isArray(record.content) || record.content.length > 0)
        return false;
    return Object.entries(record).every(([key, entry]) => {
        if (key === 'content')
            return true;
        if (key === 'isError' && entry === false)
            return true;
        return entry === undefined || entry === null;
    });
}
function parseJsonValue(value) {
    const trimmed = value.trim();
    if (!trimmed || !/^[{[]/.test(trimmed))
        return undefined;
    try {
        return JSON.parse(trimmed);
    }
    catch {
        return undefined;
    }
}
function parseLeadingJsonValue(value) {
    const startIndex = value.search(/\S/);
    if (startIndex === -1)
        return null;
    const opening = value[startIndex];
    const closing = opening === '{' ? '}' : opening === '[' ? ']' : '';
    if (!closing)
        return null;
    let depth = 0;
    let inString = false;
    let escaping = false;
    for (let index = startIndex; index < value.length; index += 1) {
        const char = value[index];
        if (inString) {
            if (escaping) {
                escaping = false;
            }
            else if (char === '\\') {
                escaping = true;
            }
            else if (char === '"') {
                inString = false;
            }
            continue;
        }
        if (char === '"') {
            inString = true;
            continue;
        }
        if (char === opening) {
            depth += 1;
        }
        else if (char === closing) {
            depth -= 1;
            if (depth === 0) {
                const endIndex = index + 1;
                try {
                    return { parsed: JSON.parse(value.slice(startIndex, endIndex)), endIndex };
                }
                catch {
                    return null;
                }
            }
        }
    }
    return null;
}
export function commandOutputToString(value) {
    if (isEmptyToolContentEnvelope(value))
        return '';
    if (typeof value === 'string') {
        const leading = parseLeadingJsonValue(value);
        if (leading && isEmptyToolContentEnvelope(leading.parsed)) {
            return commandOutputToString(value.slice(leading.endIndex).replace(/^\s+/, ''));
        }
        const parsed = parseJsonValue(value);
        return isEmptyToolContentEnvelope(parsed) ? '' : value;
    }
    return toolContentToString(value);
}
export function mergeToolResultDetails(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return value;
    const record = value;
    const details = record.details;
    if (!details || typeof details !== 'object' || Array.isArray(details))
        return value;
    return { ...record, ...details };
}
const FILE_WRITE_STATUS_RE = /^(?:successfully\s+)?(?:wrote|written|created|updated)\s+([\d,]+)\s+bytes?\s+to\s+.+$/i;
const FILE_EDIT_STATUS_RE = /^(?:successfully\s+)?replaced\s+[\d,]+\s+block(?:s|\(s\))?\s+in\s+.+\.?$/i;
export function isFileWriteStatusMessage(value) {
    const text = toolContentToString(value).trim();
    return FILE_WRITE_STATUS_RE.test(text);
}
export function isFileEditStatusMessage(value) {
    const text = toolContentToString(value).trim();
    return FILE_EDIT_STATUS_RE.test(text);
}
export function fileContentFromToolContent(value) {
    return isFileWriteStatusMessage(value) || isFileEditStatusMessage(value)
        ? ''
        : toolContentToString(value);
}
export function bytesWrittenFromToolContent(value) {
    const text = toolContentToString(value).trim();
    const match = text.match(FILE_WRITE_STATUS_RE);
    if (!match)
        return undefined;
    const bytes = Number(match[1].replace(/,/g, ''));
    return Number.isFinite(bytes) ? bytes : undefined;
}
function readNumber(source, key) {
    const value = source[key];
    return typeof value === 'number' ? value : undefined;
}
export function deriveFileResultViewModel(fileSuccess, index) {
    const filePath = String(fileSuccess.path ?? `file-${index + 1}`);
    const beforeContent = toolContentToString(fileSuccess.beforeFullFileContent);
    const afterContent = toolContentToString(fileSuccess.afterFullFileContent) ||
        fileContentFromToolContent(fileSuccess.content);
    const diffContent = readString(fileSuccess, 'diffString') ?? readString(fileSuccess, 'diff') ?? '';
    return {
        filePath,
        beforeContent,
        afterContent,
        diffContent,
        isNewFile: deriveIsNewFile(beforeContent, afterContent, fileSuccess.newFile),
        linesAdded: readNumber(fileSuccess, 'linesAdded'),
        linesRemoved: readNumber(fileSuccess, 'linesRemoved'),
        replacements: readNumber(fileSuccess, 'replacements'),
    };
}
