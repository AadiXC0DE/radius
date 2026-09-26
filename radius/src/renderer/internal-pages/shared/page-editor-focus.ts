import { resolveFocusPosition } from '@tiptap/core'
import type { EditorView } from '@tiptap/pm/view'

export interface PageEditorFocusTarget {
  isDestroyed?: boolean
  view?: Partial<Pick<EditorView, 'dom' | 'focus' | 'state' | 'dispatch'>>
}

/** Page-local focus only. Never queue Tiptap's focus/blur commands: their
 * animation-frame callbacks can outlive a tab switch or omnibox dismissal. */
export function focusPageEditor(
  editor: PageEditorFocusTarget | null | undefined,
  position?: 'start' | 'end' | number,
): boolean {
  if (!editor || editor.isDestroyed) return false
  const view = editor.view
  if (!view) return false
  const dom = view.dom
  if (!dom?.isConnected) return false
  const document = dom.ownerDocument
  if (!document.hasFocus() || document.visibilityState !== 'visible') return false
  if (position !== undefined && view.state && view.dispatch) {
    const selection = resolveFocusPosition(view.state.doc, position)
    if (selection && !view.state.selection.eq(selection)) {
      view.dispatch(view.state.tr.setSelection(selection))
    }
  }
  view.focus?.()
  if (document.activeElement !== dom) dom.focus({ preventScroll: true })
  return document.activeElement === dom || dom.contains(document.activeElement)
}

export function blurPageEditor(editor: PageEditorFocusTarget | null | undefined): void {
  if (!editor || editor.isDestroyed) return
  const dom = editor.view?.dom
  if (!dom) return
  dom.blur()
  const selection = dom.ownerDocument.getSelection()
  if (selection?.anchorNode && selection.focusNode &&
      dom.contains(selection.anchorNode) && dom.contains(selection.focusNode)) {
    selection.removeAllRanges()
  }
}
