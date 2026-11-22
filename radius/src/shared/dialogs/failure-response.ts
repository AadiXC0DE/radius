import type { BrowserShellJavaScriptDialogKind, BrowserShellJavaScriptDialogResponse } from './contracts'

/** Losing the presentation/IPC owner is not consent to discard a document. */
export function javaScriptDialogFailureResponse(
  kind: BrowserShellJavaScriptDialogKind,
): BrowserShellJavaScriptDialogResponse {
  return { action: kind === 'alert' ? 'accept' : 'cancel' }
}
