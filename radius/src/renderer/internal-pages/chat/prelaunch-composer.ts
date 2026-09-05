/**
 * Prelaunch composer handoff — shared between the tiny boot entry
 * (`boot.tsx`, the only JS on the chat surface's first-paint path) and the
 * lazily loaded chat app (`main.tsx`).
 *
 * The boot shell renders a real `<textarea>` that owns focus from first
 * paint and buffers everything the user types while the multi-megabyte chat
 * app chunk downloads and parses. Once the TipTap composer mounts, the app
 * adopts the buffered text + caret + submit intent through this module and
 * dismisses the boot shell in the same synchronous block, so no keystroke
 * can fall between the two inputs.
 *
 * This module must stay dependency-free: it is bundled into the critical
 * boot chunk.
 */

export type PrelaunchComposerSnapshot = {
  focused: boolean
  text: string
  selectionStart: number
  selectionEnd: number
  submitRequested: boolean
}

type PrelaunchComposerState = {
  textarea: HTMLTextAreaElement | null
  submitRequested: boolean
  composing: boolean
  compositionWaiters: Array<() => void>
  bootShellDismissed: boolean
  dismissListeners: Array<() => void>
}

const state: PrelaunchComposerState = {
  textarea: null,
  submitRequested: false,
  composing: false,
  compositionWaiters: [],
  bootShellDismissed: false,
  dismissListeners: [],
}

/** Boot shell registers its live textarea so the app can read it at adoption time. */
export function registerPrelaunchComposerTextarea(textarea: HTMLTextAreaElement | null): void {
  state.textarea = textarea
}

/** Enter (without Shift) in the boot textarea records a send intent for the app to replay. */
export function markPrelaunchComposerSubmitRequested(): void {
  state.submitRequested = true
}

/** Boot shell mirrors the textarea's IME composition state here. */
export function setPrelaunchComposerComposing(composing: boolean): void {
  state.composing = composing
  if (composing) return
  const waiters = state.compositionWaiters.splice(0, state.compositionWaiters.length)
  for (const waiter of waiters) {
    try {
      waiter()
    } catch (error) {
      console.error('[radius-chat-boot] prelaunch composition waiter failed', error)
    }
  }
}

export function isPrelaunchComposerComposing(): boolean {
  return state.composing
}

/** Runs `callback` immediately, or after the in-flight IME composition settles. */
export function oncePrelaunchCompositionSettled(callback: () => void): void {
  if (!state.composing) {
    callback()
    return
  }
  state.compositionWaiters.push(callback)
}

/**
 * Live view of what the user has typed into the boot textarea. Reads the
 * DOM node directly so keystrokes landing right up to the adoption moment
 * are included. Returns null when the boot shell never mounted an input
 * (benchmark mode) or was already dismissed.
 */
export function readPrelaunchComposerSnapshot(): PrelaunchComposerSnapshot | null {
  const textarea = state.textarea
  if (!textarea) return null
  const text = textarea.value
  return {
    focused: document.hasFocus() && document.activeElement === textarea,
    text,
    selectionStart: textarea.selectionStart ?? text.length,
    selectionEnd: textarea.selectionEnd ?? text.length,
    submitRequested: state.submitRequested,
  }
}

export function isPrelaunchBootShellDismissed(): boolean {
  return state.bootShellDismissed
}

/**
 * Tear down the boot shell. Idempotent; called by the app once the real
 * composer has adopted the buffered input (or by the boot entry's safety
 * timer / benchmark path when there is no composer to hand off to).
 */
export function dismissPrelaunchBootShell(): void {
  if (state.bootShellDismissed) return
  state.bootShellDismissed = true
  state.textarea = null
  const listeners = state.dismissListeners.splice(0, state.dismissListeners.length)
  for (const listener of listeners) {
    try {
      listener()
    } catch (error) {
      console.error('[radius-chat-boot] boot shell dismiss listener failed', error)
    }
  }
}

/** Boot shell subscribes to remove its DOM when the app takes over. */
export function onPrelaunchBootShellDismiss(listener: () => void): () => void {
  if (state.bootShellDismissed) {
    listener()
    return () => {}
  }
  state.dismissListeners.push(listener)
  return () => {
    const index = state.dismissListeners.indexOf(listener)
    if (index >= 0) state.dismissListeners.splice(index, 1)
  }
}
