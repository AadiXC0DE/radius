import type { BrowserShellJavaScriptDialogBoundsUpdate } from '@shared/dialogs/contracts'

export type NativeJavaScriptDialogPresentation = Omit<BrowserShellJavaScriptDialogBoundsUpdate, 'dialogId'>

/** A native-owned prompt never falls back to stale renderer bounds, including after detachment. */
export function trackNativeJavaScriptDialogPresentation(options: {
  read: () => NativeJavaScriptDialogPresentation | undefined
  subscribe: (listener: () => void) => () => void
  apply: (presentation: NativeJavaScriptDialogPresentation) => void
}): () => void {
  let active = true
  let previous: string | undefined
  const refresh = () => {
    if (!active) return
    const presentation = options.read() ?? { visible: false, keyboardActive: false }
    const signature = JSON.stringify(presentation)
    if (signature === previous) return
    previous = signature
    options.apply(presentation)
  }
  const unsubscribe = options.subscribe(refresh)
  refresh()
  return () => { active = false; unsubscribe() }
}
