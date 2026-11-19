import { randomUUID } from 'node:crypto'
import type { NuxImportDecision } from './nux-import-outcome'

/** One visible result page, never a nested native modal loop. */
export function createNuxImportResultPage() {
  let pending: { id: string; finish: (decision: NuxImportDecision) => void } | null = null
  const cancel = () => {
    const previous = pending
    pending = null
    previous?.finish('choose-source')
  }
  return {
    cancel,
    show(present: (id: string) => boolean): Promise<NuxImportDecision> {
      cancel()
      return new Promise(resolve => {
        const id = randomUUID()
        pending = { id, finish: resolve }
        if (!present(id)) cancel()
      })
    },
    choose(id: string, decision: NuxImportDecision): boolean {
      if (!pending || pending.id !== id) return false
      const current = pending
      pending = null
      current.finish(decision)
      return true
    },
  }
}
