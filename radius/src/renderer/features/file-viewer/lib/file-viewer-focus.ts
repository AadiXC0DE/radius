/** A focused contenteditable without an editor selection cannot accept edits. */
export function focusFileViewerEditor(editor: {
  getViewState: () => { selections?: readonly unknown[] }
  focus: (options: { preventScroll: boolean; lineNumber?: number; character?: number }) => void
}, line?: number | null, column?: number | null): void {
  editor.focus(editor.getViewState().selections?.length
    ? { preventScroll: true }
    : { preventScroll: true, lineNumber: line ?? 1, character: Math.max(0, (column ?? 1) - 1) })
}

/**
 * Native tab activation and editor attachment are independent readiness edges.
 * Wait for both, without a timeout or focusing a background document. Once the
 * user chooses another control, that control owns focus until the next visit.
 */
export function connectFileViewerFocus({
  document,
  window,
  focusEditor,
}: {
  document: Document
  window: Window
  focusEditor: () => void
}): () => void {
  let pending = true
  const flush = () => {
    if (!pending || document.visibilityState === 'hidden' || !document.hasFocus()) return
    pending = false
    const active = document.activeElement
    if (active && active !== document.body && active !== document.documentElement) return
    focusEditor()
  }
  const onWindowFocus = (event: Event) => {
    if (event.target !== window) return
    pending = true
    flush()
  }
  const cancel = () => { pending = false }
  window.addEventListener('focus', onWindowFocus)
  document.addEventListener('visibilitychange', flush)
  document.addEventListener('pointerdown', cancel, true)
  document.addEventListener('keydown', cancel, true)
  flush()
  return () => {
    pending = false
    window.removeEventListener('focus', onWindowFocus)
    document.removeEventListener('visibilitychange', flush)
    document.removeEventListener('pointerdown', cancel, true)
    document.removeEventListener('keydown', cancel, true)
  }
}
