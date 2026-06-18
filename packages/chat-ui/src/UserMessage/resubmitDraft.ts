export type ResubmitDraftEditor = {
  getText: () => string
  getHTML: () => string
}

export type ResubmitDraftFallback = {
  text: string
  html: string
}

export function readResubmitDraft(
  editor: ResubmitDraftEditor | null | undefined,
  fallback: ResubmitDraftFallback,
): ResubmitDraftFallback {
  if (!editor) return fallback
  return {
    text: editor.getText(),
    html: editor.getHTML(),
  }
}
