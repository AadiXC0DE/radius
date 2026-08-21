import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { getSetiIconData } from '../agent-items/setiFileIcon';
import { composerFileLinkFromHref } from './pastedLinks';
function composerFileLinkRanges(doc) {
    const ranges = [];
    doc.descendants((node, position) => {
        if (!node.isText)
            return;
        const mark = node.marks.find((candidate) => candidate.type.name === 'link');
        const href = typeof mark?.attrs.href === 'string' ? mark.attrs.href : '';
        const fileLink = composerFileLinkFromHref(href);
        if (!mark || !fileLink)
            return;
        const previousRange = ranges.at(-1);
        if (previousRange?.to === position && previousRange.href === href) {
            previousRange.to += node.nodeSize;
            return;
        }
        ranges.push({
            ...fileLink,
            from: position,
            to: position + node.nodeSize,
            href,
            mark,
        });
    });
    return ranges;
}
function createFileIcon(filePath) {
    const { glyph } = getSetiIconData(filePath);
    const icon = document.createElement('span');
    const glyphElement = document.createElement('span');
    icon.className = 'chat-composer-file-link-icon';
    icon.dataset.chatFileLinkIcon = '';
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('contenteditable', 'false');
    glyphElement.className = 'chat-composer-file-link-glyph';
    glyphElement.textContent = glyph;
    icon.append(glyphElement);
    return icon;
}
function createLineSuffix(line) {
    const suffix = document.createElement('span');
    suffix.className = 'chat-composer-file-link-line';
    suffix.dataset.chatFileLinkLine = String(line);
    suffix.setAttribute('aria-hidden', 'true');
    suffix.setAttribute('contenteditable', 'false');
    suffix.textContent = ` (line ${line})`;
    return suffix;
}
export function createComposerLinkDecorations(state) {
    const decorations = [];
    for (const range of composerFileLinkRanges(state.doc)) {
        decorations.push(Decoration.widget(range.from, () => createFileIcon(range.filePath), {
            key: `chat-file-icon:${range.from}:${range.href}`,
            marks: [range.mark],
            side: 1,
        }));
        const line = range.line;
        if (line) {
            decorations.push(Decoration.widget(range.to, () => createLineSuffix(line), {
                key: `chat-file-line:${range.to}:${range.href}`,
                marks: [range.mark],
                side: -1,
            }));
        }
    }
    return DecorationSet.create(state.doc, decorations);
}
