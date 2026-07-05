'use client';
import * as React from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import Placeholder from '@tiptap/extension-placeholder';
import StarterKit from '@tiptap/starter-kit';
const MAX_HEIGHT_PX = 180;
const BASE_HEIGHT_PX = 32;
const READ_ONLY_MAX_HEIGHT_PX = 60;
// Sub-line slop (paragraph margins, padding) shouldn't surface a show-more toggle
// that reveals nothing, so only treat content as overflowing past this margin.
const READ_ONLY_OVERFLOW_TOLERANCE_PX = 8;
const PASTED_LINK_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
const TRAILING_LINK_PUNCTUATION_PATTERN = /[),.;:!?]+$/;
function normalizePastedLinkHref(value) {
    const href = /^www\./i.test(value) ? `https://${value}` : value;
    try {
        const parsed = new URL(href);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
    }
    catch {
        return null;
    }
}
function trimPastedLinkText(value) {
    return value.replace(TRAILING_LINK_PUNCTUATION_PATTERN, '');
}
function findPastedLinkRanges(text) {
    const ranges = [];
    for (const match of text.matchAll(PASTED_LINK_PATTERN)) {
        const rawValue = match[0] ?? '';
        const start = match.index ?? 0;
        const linkText = trimPastedLinkText(rawValue);
        if (!linkText)
            continue;
        const href = normalizePastedLinkHref(linkText);
        if (!href)
            continue;
        ranges.push({
            from: start,
            to: start + linkText.length,
            href,
        });
    }
    return ranges;
}
function createDefaultExtensions(placeholder) {
    const defaultExtensions = [
        StarterKit.configure({
            heading: false,
            blockquote: false,
            codeBlock: false,
            horizontalRule: false,
            bulletList: false,
            orderedList: false,
            listItem: false,
            bold: false,
            italic: false,
            strike: false,
            code: false,
            hardBreak: {},
        }),
        Placeholder.configure({
            placeholder,
        }),
    ];
    return defaultExtensions;
}
function getChatInputEditorStorage(editor) {
    const storage = editor.storage;
    storage.chatInput ??= {};
    return storage.chatInput;
}
export function TipTapEditor({ value, onChange, onContentChange, onLongTextPaste, placeholder = 'Plan, @ for context, / for skills, ...', disabled = false, onKeyDown, className = 'app-selection-surface chat-input-scroll w-full bg-transparent px-1 py-2.5 text-[15px] text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100 dark:placeholder:text-neutral-500 disabled:opacity-50 disabled:cursor-not-allowed resize-none overflow-y-auto', editorRef, workspacePath, onEditorReady, htmlValue, onFocus, onBlur, readOnlyMaxHeight, readOnlyCollapsedMaxHeight, readOnlyExpanded = false, onReadOnlyOverflowChange, extensions, immediatelyRender = false, }) {
    const containerRef = React.useRef(null);
    const onLongTextPasteRef = React.useRef(onLongTextPaste);
    const onEditorReadyRef = React.useRef(onEditorReady);
    React.useEffect(() => {
        onLongTextPasteRef.current = onLongTextPaste;
    }, [onLongTextPaste]);
    React.useEffect(() => {
        onEditorReadyRef.current = onEditorReady;
    }, [onEditorReady]);
    const editor = useEditor({
        immediatelyRender,
        extensions: extensions ?? createDefaultExtensions(placeholder),
        content: htmlValue || value || '',
        editable: !disabled,
        onFocus: () => onFocus?.(),
        onBlur: () => onBlur?.(),
        onUpdate: ({ editor: currentEditor }) => {
            const text = currentEditor.getText();
            onChange(text);
            onContentChange?.({ text, html: currentEditor.getHTML() });
        },
        editorProps: {
            attributes: {
                class: className,
            },
            handlePaste: (view, event) => {
                if (event.defaultPrevented)
                    return true;
                const clipboardData = event.clipboardData;
                if (!clipboardData)
                    return false;
                const text = clipboardData.getData('text/plain');
                if (!text)
                    return false;
                if (onLongTextPasteRef.current?.(text)) {
                    event.preventDefault();
                    return true;
                }
                event.preventDefault();
                const linkMark = view.state.schema.marks.link;
                const linkRanges = linkMark ? findPastedLinkRanges(text) : [];
                if (!linkMark || linkRanges.length === 0) {
                    view.dispatch(view.state.tr.insertText(text));
                    return true;
                }
                const { from, to } = view.state.selection;
                let transaction = view.state.tr.insertText(text, from, to);
                for (const range of linkRanges) {
                    transaction = transaction.addMark(from + range.from, from + range.to, linkMark.create({ href: range.href }));
                }
                transaction = transaction.removeStoredMark(linkMark);
                view.dispatch(transaction);
                return true;
            },
        },
        onCreate: ({ editor: currentEditor }) => {
            getChatInputEditorStorage(currentEditor).workspacePath = workspacePath;
        },
    });
    React.useEffect(() => {
        if (!editorRef || !editor)
            return;
        editorRef.current = editor;
    }, [editor, editorRef]);
    React.useEffect(() => {
        if (!editor)
            return;
        onEditorReadyRef.current?.(editor);
    }, [editor]);
    React.useEffect(() => {
        if (!editor)
            return;
        if (workspacePath) {
            getChatInputEditorStorage(editor).workspacePath = workspacePath;
        }
    }, [editor, workspacePath]);
    React.useEffect(() => {
        if (!editor)
            return;
        const timeoutId = window.setTimeout(() => {
            if (htmlValue !== undefined) {
                const currentHTML = editor.getHTML();
                if (htmlValue !== currentHTML) {
                    editor.commands.setContent(htmlValue || '', { emitUpdate: false });
                }
            }
            else {
                const currentText = editor.getText();
                if (value !== currentText) {
                    editor.commands.setContent(value || '', { emitUpdate: false });
                }
            }
        }, 0);
        return () => window.clearTimeout(timeoutId);
    }, [editor, value, htmlValue]);
    React.useEffect(() => {
        if (!editor)
            return;
        editor.setEditable(!disabled);
    }, [disabled, editor]);
    React.useLayoutEffect(() => {
        if (!disabled || !editor)
            return;
        const container = containerRef.current;
        if (!container)
            return;
        const editorEl = container.querySelector('.ProseMirror');
        if (!editorEl)
            return;
        const collapsible = readOnlyCollapsedMaxHeight != null;
        if ((collapsible && readOnlyExpanded) || (!collapsible && readOnlyMaxHeight === null)) {
            editorEl.style.maxHeight = 'none';
            editorEl.style.overflowY = 'visible';
        }
        else if (collapsible) {
            editorEl.style.maxHeight = `${readOnlyCollapsedMaxHeight}px`;
            editorEl.style.overflowY = 'hidden';
        }
        else {
            const maxHeight = readOnlyMaxHeight ?? READ_ONLY_MAX_HEIGHT_PX;
            editorEl.style.maxHeight = `${maxHeight}px`;
            editorEl.style.overflowY = 'hidden';
        }
        editorEl.style.minHeight = 'auto';
        editorEl.style.height = 'auto';
    }, [disabled, editor, value, htmlValue, readOnlyMaxHeight, readOnlyCollapsedMaxHeight, readOnlyExpanded]);
    // Measure whether read-only content overflows the collapsed clamp and report it to
    // the consumer. `scrollHeight` reflects full content height regardless of the applied
    // clamp, so this stays correct whether the editor is currently collapsed or expanded.
    // A ResizeObserver catches viewport/unclamped size changes; a childList MutationObserver
    // catches content replacement that grows past the clamp (which the ResizeObserver can't
    // see while the box is clamped). Neither observes attributes, so our own style writes
    // don't feed back into a measurement loop.
    React.useEffect(() => {
        if (!disabled || !editor || readOnlyCollapsedMaxHeight == null)
            return;
        const container = containerRef.current;
        if (!container)
            return;
        const editorEl = container.querySelector('.ProseMirror');
        if (!editorEl)
            return;
        let frame = 0;
        const measureOverflow = () => {
            const overflowing = editorEl.scrollHeight - readOnlyCollapsedMaxHeight > READ_ONLY_OVERFLOW_TOLERANCE_PX;
            onReadOnlyOverflowChange?.(overflowing);
        };
        const scheduleMeasure = () => {
            if (typeof window.requestAnimationFrame !== 'function') {
                measureOverflow();
                return;
            }
            window.cancelAnimationFrame(frame);
            frame = window.requestAnimationFrame(measureOverflow);
        };
        scheduleMeasure();
        const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null;
        const mutationObserver = typeof MutationObserver !== 'undefined' ? new MutationObserver(scheduleMeasure) : null;
        resizeObserver?.observe(editorEl);
        mutationObserver?.observe(editorEl, { childList: true, subtree: true });
        return () => {
            if (frame)
                window.cancelAnimationFrame(frame);
            resizeObserver?.disconnect();
            mutationObserver?.disconnect();
        };
    }, [disabled, editor, value, htmlValue, readOnlyCollapsedMaxHeight, onReadOnlyOverflowChange]);
    React.useLayoutEffect(() => {
        if (disabled || !editor)
            return;
        const container = containerRef.current;
        if (!container)
            return;
        const editorEl = container.querySelector('.ProseMirror');
        if (!editorEl)
            return;
        editorEl.style.minHeight = `${BASE_HEIGHT_PX}px`;
        editorEl.style.maxHeight = `${MAX_HEIGHT_PX}px`;
        editorEl.style.height = 'auto';
        editorEl.style.overflowY = 'auto';
    }, [disabled, editor]);
    React.useEffect(() => {
        if (!editor)
            return;
        const handleTipTapKeyDown = (_view, event) => {
            if (event.key === 'Enter' && event.shiftKey) {
                ;
                editor.commands.setHardBreak?.();
                return true;
            }
            return onKeyDown?.(event) === true;
        };
        editor.setOptions({
            editorProps: {
                ...editor.options.editorProps,
                handleKeyDown: handleTipTapKeyDown,
            },
        });
    }, [editor, onKeyDown]);
    return <div ref={containerRef}>{editor ? <EditorContent editor={editor}/> : null}</div>;
}
