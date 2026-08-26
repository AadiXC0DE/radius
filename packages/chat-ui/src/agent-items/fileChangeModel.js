import { shellArgPath } from '@inspector/chat-core';
import { fileContentFromToolContent, getFileName, toolContentToString, } from '../helpers/toolViewUtils';
function isAbsoluteFilePath(path) {
    return path.startsWith('/') || /^[A-Za-z]:\//u.test(path);
}
function pathSegmentsOverlap(projectSegments, fileSegments, overlap) {
    const projectStart = projectSegments.length - overlap;
    for (let index = 0; index < overlap; index += 1) {
        if (projectSegments[projectStart + index] !== fileSegments[index])
            return false;
    }
    return true;
}
function resolveFileChangePath(path, projectPath) {
    const normalizedPath = path.trim().replace(/\\/g, '/');
    const normalizedProjectPath = projectPath?.trim().replace(/\\/g, '/').replace(/\/+$/u, '') ?? '';
    if (!normalizedPath || !normalizedProjectPath || isAbsoluteFilePath(normalizedPath)) {
        return normalizedPath || path;
    }
    const fileSegments = normalizedPath.replace(/^\.\//u, '').split('/').filter(Boolean);
    const projectSegments = normalizedProjectPath.split('/').filter(Boolean);
    let overlap = Math.min(fileSegments.length, projectSegments.length);
    while (overlap > 0 && !pathSegmentsOverlap(projectSegments, fileSegments, overlap)) {
        overlap -= 1;
    }
    const relativeSegments = fileSegments.slice(overlap);
    return relativeSegments.length > 0
        ? `${normalizedProjectPath}/${relativeSegments.join('/')}`
        : normalizedProjectPath;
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
function singleFileSuccess(success) {
    if (!Array.isArray(success.files) || success.files.length !== 1)
        return success;
    const [file] = success.files;
    return file && typeof file === 'object' && !Array.isArray(file)
        ? { ...file, ...success }
        : success;
}
function explicitFileKind(file) {
    if (typeof file.kind === 'string')
        return file.kind.toLowerCase();
    if (file.kind && typeof file.kind === 'object' && typeof file.kind.type === 'string') {
        return file.kind.type.toLowerCase();
    }
    return '';
}
function fileChangeVerb(file, beforeContent, afterContent) {
    const kind = explicitFileKind(file);
    const explicitlyCreated = kind
        ? kind === 'add' || kind === 'create'
        : file.newFile === true;
    const explicitlyDeleted = kind === 'delete' || kind === 'deleted' || kind === 'remove';
    const explicitlyModified = kind === 'modify' || kind === 'modified' || kind === 'update';
    if (explicitlyDeleted || (!explicitlyModified && Boolean(beforeContent && !afterContent && !explicitlyCreated))) {
        return 'deleted';
    }
    if (explicitlyCreated || (!explicitlyModified && !explicitlyDeleted && Boolean(!beforeContent && afterContent))) {
        return 'created';
    }
    return 'edited';
}
export function describeFileChange({ args, projectPath, success, streamingOutput, }) {
    const isMultiFile = Array.isArray(success.files) && success.files.length !== 1;
    const file = singleFileSuccess(success);
    const path = resolveFileChangePath(shellArgPath(file) || shellArgPath(args) || 'file', projectPath);
    const beforeContent = toolContentToString(file.beforeFullFileContent);
    const afterContent = toolContentToString(file.afterFullFileContent) ||
        fileContentFromToolContent(file.content) ||
        toolContentToString(args.content);
    const diff = toolContentToString(file.diffString) ||
        toolContentToString(file.diff) ||
        fileContentFromToolContent(streamingOutput);
    return {
        verb: fileChangeVerb(file, beforeContent, afterContent),
        path,
        fileName: getFileName(path) || path,
        isMultiFile,
        plus: typeof file.linesAdded === 'number' ? file.linesAdded : countPatchLines(diff, '+'),
        minus: typeof file.linesRemoved === 'number' ? file.linesRemoved : countPatchLines(diff, '-'),
    };
}
