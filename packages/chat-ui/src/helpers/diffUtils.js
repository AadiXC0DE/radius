export function normalizeLanguage(language) {
    if (!language)
        return 'text';
    const trimmed = language.trim().toLowerCase();
    if (trimmed.length === 0)
        return 'text';
    if (['html', 'htm', 'xhtml'].includes(trimmed))
        return 'markup';
    if (['react', 'jsx', 'javascriptreact'].includes(trimmed))
        return 'jsx';
    if (['tsx', 'typescriptreact'].includes(trimmed))
        return 'tsx';
    if (trimmed === 'svg')
        return 'xml';
    if (trimmed === 'shell')
        return 'bash';
    if (trimmed === 'py')
        return 'python';
    if (trimmed === 'js')
        return 'javascript';
    if (trimmed === 'ts')
        return 'typescript';
    if (trimmed === 'yml')
        return 'yaml';
    if (trimmed === 'md')
        return 'markdown';
    if (trimmed === 'rs')
        return 'rust';
    return trimmed;
}
export function findChangeBlocks(lines) {
    const blocks = [];
    let index = 0;
    while (index < lines.length) {
        while (index < lines.length && lines[index].type === 'context')
            index += 1;
        if (index >= lines.length)
            break;
        const firstIdx = index;
        let lastIdx = index;
        while (index < lines.length) {
            if (lines[index].type !== 'context') {
                lastIdx = index;
                index += 1;
            }
            else {
                if (index + 1 < lines.length && lines[index + 1].type === 'context') {
                    break;
                }
                index += 1;
            }
        }
        blocks.push({ firstIdx, lastIdx });
    }
    return blocks;
}
export function buildDiffSections(lines, blocks) {
    if (blocks.length === 0) {
        if (lines.length <= 5) {
            return [{ type: 'lines', lines, startIdx: 0, endIdx: lines.length, sectionKey: 'all' }];
        }
        return [
            { type: 'lines', lines: lines.slice(0, 3), startIdx: 0, endIdx: 3, sectionKey: 'visible' },
            { type: 'spacer', lines: lines.slice(3), startIdx: 3, endIdx: lines.length, sectionKey: 'below' },
        ];
    }
    const sections = [];
    let cursor = 0;
    blocks.forEach((block, blockIndex) => {
        let visibleStart;
        if (blockIndex === 0) {
            visibleStart = Math.max(0, block.firstIdx - 1);
        }
        else {
            visibleStart = Math.max(block.firstIdx - 1, cursor);
        }
        const nextBlockStart = blockIndex < blocks.length - 1 ? blocks[blockIndex + 1].firstIdx : lines.length;
        const contextLinesAfter = blockIndex === 0 ? 3 : 2;
        const visibleEnd = Math.min(block.lastIdx + contextLinesAfter, nextBlockStart);
        const hiddenBefore = visibleStart - cursor;
        if (hiddenBefore >= 2) {
            sections.push({
                type: 'spacer',
                lines: lines.slice(cursor, visibleStart),
                startIdx: cursor,
                endIdx: visibleStart,
                sectionKey: blockIndex === 0 ? 'above' : `between-${blockIndex - 1}`,
            });
        }
        else if (hiddenBefore > 0) {
            visibleStart = cursor;
        }
        sections.push({
            type: 'lines',
            lines: lines.slice(visibleStart, visibleEnd),
            startIdx: visibleStart,
            endIdx: visibleEnd,
            sectionKey: `block-${blockIndex}`,
        });
        cursor = visibleEnd;
    });
    const remainingLines = lines.length - cursor;
    if (remainingLines >= 2) {
        sections.push({
            type: 'spacer',
            lines: lines.slice(cursor),
            startIdx: cursor,
            endIdx: lines.length,
            sectionKey: 'below',
        });
    }
    else if (remainingLines > 0) {
        const lastSection = sections[sections.length - 1];
        if (lastSection && lastSection.type === 'lines') {
            lastSection.lines = lines.slice(lastSection.startIdx, lines.length);
            lastSection.endIdx = lines.length;
        }
    }
    return sections;
}
export function generateDiffFromContent(beforeContent, afterContent) {
    if (!afterContent)
        return '';
    const beforeLines = beforeContent ? beforeContent.split('\n') : [];
    const afterLines = afterContent.split('\n');
    if (beforeLines.length === 0 || (beforeLines.length === 1 && beforeLines[0] === '')) {
        return afterLines.map((line) => `+${line}`).join('\n');
    }
    if (afterLines.length === 0 || (afterLines.length === 1 && afterLines[0] === '')) {
        return beforeLines.map((line) => `-${line}`).join('\n');
    }
    const result = [];
    let commonPrefixLen = 0;
    while (commonPrefixLen < beforeLines.length &&
        commonPrefixLen < afterLines.length &&
        beforeLines[commonPrefixLen] === afterLines[commonPrefixLen]) {
        commonPrefixLen += 1;
    }
    let commonSuffixLen = 0;
    while (commonSuffixLen < beforeLines.length - commonPrefixLen &&
        commonSuffixLen < afterLines.length - commonPrefixLen &&
        beforeLines[beforeLines.length - 1 - commonSuffixLen] === afterLines[afterLines.length - 1 - commonSuffixLen]) {
        commonSuffixLen += 1;
    }
    const prefixContextLines = Math.min(3, commonPrefixLen);
    for (let index = commonPrefixLen - prefixContextLines; index < commonPrefixLen; index += 1) {
        if (index >= 0)
            result.push(` ${beforeLines[index]}`);
    }
    for (let index = commonPrefixLen; index < beforeLines.length - commonSuffixLen; index += 1) {
        result.push(`-${beforeLines[index]}`);
    }
    for (let index = commonPrefixLen; index < afterLines.length - commonSuffixLen; index += 1) {
        result.push(`+${afterLines[index]}`);
    }
    const suffixContextLines = Math.min(3, commonSuffixLen);
    for (let index = afterLines.length - commonSuffixLen; index < afterLines.length - commonSuffixLen + suffixContextLines; index += 1) {
        if (index < afterLines.length)
            result.push(` ${afterLines[index]}`);
    }
    return result.join('\n');
}
export function parseDiffLines(diffContent) {
    if (!diffContent)
        return [];
    const lines = diffContent.split('\n');
    const result = [];
    for (const line of lines) {
        if (line.startsWith('@@'))
            continue;
        if (line === '' && result.length === 0)
            continue;
        if (line.startsWith('---') || line.startsWith('+++'))
            continue;
        if (line.startsWith('+')) {
            result.push({ text: line.slice(1), type: 'added' });
        }
        else if (line.startsWith('-')) {
            result.push({ text: line.slice(1), type: 'removed' });
        }
        else if (line.startsWith(' ')) {
            result.push({ text: line.slice(1), type: 'context' });
        }
        else if (line !== '') {
            result.push({ text: line, type: 'context' });
        }
    }
    return result;
}
export function trimTrailingEmptyLines(lines) {
    let endIndex = lines.length;
    while (endIndex > 0) {
        const line = lines[endIndex - 1];
        if (line.type === 'context' && line.text.trim() === '') {
            endIndex -= 1;
        }
        else {
            break;
        }
    }
    return endIndex === lines.length ? lines : lines.slice(0, endIndex);
}
export function createTransparentTheme(baseTheme) {
    const transparentTheme = {};
    for (const key in baseTheme) {
        const style = baseTheme[key];
        transparentTheme[key] = {
            ...style,
            background: 'transparent',
            backgroundColor: 'transparent',
        };
    }
    return transparentTheme;
}
