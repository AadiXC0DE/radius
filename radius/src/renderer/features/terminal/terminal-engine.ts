import { instantiateGhostty } from '@inspector/ghostty-terminal'
import wasmUrl from '@inspector/ghostty-terminal/ghostty-vt.wasm?url'

type Engine = Awaited<ReturnType<typeof instantiateGhostty>>
type EngineState = { status: 'loading' } | { status: 'ready'; engine: Engine } | { status: 'failed'; error: string }
let state: EngineState = { status: 'loading' }
let loading: Promise<Engine> | undefined
const listeners = new Set<() => void>()

export function getTerminalEngineState(): EngineState { return state }
export function subscribeTerminalEngine(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function loadTerminalEngine(): Promise<Engine> {
  if (!loading) {
    loading = (async () => {
      const response = await fetch(wasmUrl)
      if (!response.ok) throw new Error(`libghostty could not load: HTTP ${response.status}`)
      return instantiateGhostty(new Uint8Array(await response.arrayBuffer()))
    })().then(engine => {
      state = { status: 'ready', engine }
      for (const listener of listeners) listener()
      return engine
    }, error => {
      state = { status: 'failed', error: error instanceof Error ? error.message : String(error) }
      for (const listener of listeners) listener()
      throw error
    })
  }
  return loading
}

export function requireTerminalEngine(): Engine {
  if (state.status !== 'ready') throw new Error('libghostty is not ready')
  return state.engine
}
