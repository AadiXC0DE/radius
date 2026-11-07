import { randomUUID } from 'node:crypto'
import type { BrowserShellJavaScriptDialogKind, BrowserShellJavaScriptDialogResponse } from '../../../shared/dialogs/contracts.ts'

export type PendingJavaScriptDialog = {
  id: string
  targetId: string
  native: true
  role: 'dialog'
  kind: BrowserShellJavaScriptDialogKind
  origin: string
  message: string
  defaultValue?: string
}

type DialogInput = Omit<PendingJavaScriptDialog, 'id' | 'targetId' | 'native' | 'role'>
type DialogEntry = {
  target: number
  snapshot: PendingJavaScriptDialog
  source: 'native' | 'cdp'
  result: Promise<BrowserShellJavaScriptDialogResponse>
  settle: (response: BrowserShellJavaScriptDialogResponse) => void
  close: (response: BrowserShellJavaScriptDialogResponse) => void | Promise<unknown>
  completion?: Promise<unknown>
}

/** Main-process state survives attachment, tool cells and renderer modal loops. */
export class JavaScriptDialogRegistry {
  private readonly listeners = new Set<(target: number) => void>()
  private readonly pending = new Map<string, DialogEntry>()

  open(target: number, input: DialogInput, close: () => void) {
    // CDP can announce a dialog before the native renderer routes its UI.
    // Preserve the id, but let the native handler own the single response.
    const existing = [...this.pending.values()].find(entry => entry.target === target && entry.source === 'cdp' && entry.snapshot.kind === input.kind)
    if (existing) {
      existing.source = 'native'
      existing.close = close
      return this.handle(existing)
    }
    return this.create(target, input, 'native', close)
  }

  openCdp(target: number, input: DialogInput, respond: DialogEntry['close']) {
    if (this.list(target).length) return null
    return this.create(target, input, 'cdp', respond)
  }

  private handle(entry: DialogEntry) {
    const id = entry.snapshot.id
    return { id, result: entry.result, finish: (response: BrowserShellJavaScriptDialogResponse) => this.finish(entry.target, id, response) }
  }

  private create(target: number, input: DialogInput, source: DialogEntry['source'], close: DialogEntry['close']) {
    const id = randomUUID()
    let settle!: (response: BrowserShellJavaScriptDialogResponse) => void
    const result = new Promise<BrowserShellJavaScriptDialogResponse>((resolve) => { settle = resolve })
    const entry: DialogEntry = { target, snapshot: { ...input, id, targetId: `wc:${target}`, native: true, role: 'dialog' }, source, result, settle, close }
    this.pending.set(id, entry)
    for (const listener of this.listeners) listener(target)
    return this.handle(entry)
  }

  subscribe(listener: (target: number) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  list(target: number): PendingJavaScriptDialog[] {
    return [...this.pending.values()].filter((entry) => entry.target === target).map((entry) => ({ ...entry.snapshot }))
  }

  finish(target: number, id: string, response: BrowserShellJavaScriptDialogResponse): boolean {
    const entry = this.pending.get(id)
    if (!entry || entry.target !== target) return false
    // Reserve the decision before closing native UI: its callback can re-enter.
    this.pending.delete(id)
    try {
      entry.completion = Promise.resolve(entry.close(response))
    } catch (error) {
      entry.completion = Promise.reject(error)
    } finally { entry.settle(response) }
    void entry.completion?.catch(error => console.warn('[javascript-dialogs] dialog response failed', error))
    return true
  }

  async respond(target: number, id: string, response: BrowserShellJavaScriptDialogResponse): Promise<boolean> {
    const entry = this.pending.get(id)
    if (!entry || !this.finish(target, id, response)) return false
    await entry.completion
    return true
  }

  cancelTarget(target: number, source?: DialogEntry['source']): void {
    for (const entry of this.pending.values()) {
      if (entry.target === target && (!source || entry.source === source)) this.finish(target, entry.snapshot.id, { action: 'closed' })
    }
  }
}

export const javaScriptDialogs = new JavaScriptDialogRegistry()

export function nativeDialogSnapshot(target: number) {
  const dialogs = javaScriptDialogs.list(target)
  if (!dialogs.length) return null
  return {
    dialogs,
    ax: {
      text: dialogs.map((dialog) => `- native ${dialog.kind} dialog ${JSON.stringify(dialog.message)} [id=${dialog.id}]\n  Respond with tab.dialogs.accept(${JSON.stringify(dialog.id)}${dialog.kind === 'prompt' ? ', { text: "..." }' : ''}) or tab.dialogs.dismiss(${JSON.stringify(dialog.id)}).`).join('\n'),
      truncated: false, nodeCount: dialogs.length, refCount: 0,
    },
    text: 'The page is blocked by a native JavaScript dialog.',
  }
}

/** A dialog can open while an in-page observation is already awaiting JS. */
export async function readOrNativeDialog<T>(target: number, read: () => Promise<T>, project: (snapshot: NonNullable<ReturnType<typeof nativeDialogSnapshot>>) => T | Promise<T>): Promise<T> {
  const existing = nativeDialogSnapshot(target)
  if (existing) return project(existing)
  let unsubscribe = () => {}
  const opened = new Promise<T>((resolve, reject) => {
    unsubscribe = javaScriptDialogs.subscribe((changed) => {
      if (changed !== target) return
      const snapshot = nativeDialogSnapshot(target)
      if (snapshot) {
        try { resolve(project(snapshot)) } catch (error) { reject(error) }
      }
    })
  })
  try { return await Promise.race([opened, read()]) } finally { unsubscribe() }
}
