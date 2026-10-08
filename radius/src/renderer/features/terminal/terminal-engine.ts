import { instantiateGhostty } from '@inspector/ghostty-terminal'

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
    const retrying = state.status === 'failed'
    state = { status: 'loading' }
    loading = Promise.resolve().then(async () => {
      // Keep the asset lazy for closed chat docks, but load it through the
      // module loader just like the rest of the terminal. A separate fetch of
      // a local .wasm URL fails in file-backed packaged surfaces and depends
      // on custom-scheme fetch permissions in radius:// pages.
      const { default: dataUrl } = await import('@inspector/ghostty-terminal/ghostty-vt.wasm?url&inline')
      const prefix = /^data:[^,]*;base64,/.exec(dataUrl)
      if (!prefix) throw new Error('libghostty bundled asset is invalid')
      const binary = atob(dataUrl.slice(prefix[0].length))
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
      // Retain SHA-256, export validation and the real parser's self-test.
      return instantiateGhostty(bytes)
    }).then(engine => {
      state = { status: 'ready', engine }
      for (const listener of listeners) listener()
      return engine
    }, error => {
      loading = undefined
      state = { status: 'failed', error: error instanceof Error ? error.message : String(error) }
      for (const listener of listeners) listener()
      throw error
    })
    if (retrying) for (const listener of listeners) listener()
  }
  return loading
}

export function requireTerminalEngine(): Engine {
  if (state.status !== 'ready') throw new Error('libghostty is not ready')
  return state.engine
}
