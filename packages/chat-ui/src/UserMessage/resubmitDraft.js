export function readResubmitDraft(editor, fallback) {
    if (!editor)
        return fallback;
    return {
        text: editor.getText(),
        html: editor.getHTML(),
    };
}
