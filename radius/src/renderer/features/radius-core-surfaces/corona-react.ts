import * as React from 'react'

type CoronaLiveStateLike<T> = {
  getSnapshot(): Promise<T>
  subscribe(callback: (snapshot: T) => void): () => void
}

type CoronaLike = {
  ready?: Promise<unknown>
  runtime?: Partial<CoronaLiveStateLike<unknown>> & {
    context?: unknown
    whenReady?: () => Promise<unknown>
    getContext?: () => Promise<unknown>
  }
}

function getCorona(): CoronaLike | null {
  return (typeof window === 'undefined'
    ? null
    : (window as Window & { chrome?: { corona?: CoronaLike } }).chrome?.corona) ?? null
}

export function useCoronaReady(): boolean {
  return useCoronaReadyState().ready
}

export function useCoronaReadyState(): {
  ready: boolean
  pending: boolean
  error: Error | null
} {
  const [ready, setReady] = React.useState(false)
  const [pending, setPending] = React.useState(true)
  const [error, setError] = React.useState<Error | null>(null)
  React.useEffect(() => {
    let disposed = false
    const corona = getCorona()
    const readyPromise = corona?.runtime?.whenReady?.() ?? corona?.ready
    if (!readyPromise) {
      setReady(false)
      setPending(false)
      return undefined
    }
    setPending(true)
    setError(null)
    void readyPromise.then(
      () => {
        if (!disposed) {
          setReady(true)
          setPending(false)
        }
      },
      (caught) => {
        if (!disposed) {
          setReady(false)
          setPending(false)
          setError(caught instanceof Error ? caught : new Error(String(caught)))
        }
      },
    )
    return () => {
      disposed = true
    }
  }, [])
  return { ready, pending, error }
}

export function useCoronaContext<T = unknown>(): T | null {
  const [context, setContext] = React.useState<T | null>(() => {
    const value = getCorona()?.runtime?.context
    return value === undefined ? null : value as T
  })

  React.useEffect(() => {
    let disposed = false
    const runtime = getCorona()?.runtime
    if (!runtime?.getContext) return undefined
    void runtime.getContext().then((nextContext) => {
      if (!disposed) setContext(nextContext as T)
    })
    return () => {
      disposed = true
    }
  }, [])

  return context
}

export function useCoronaState<T>(
  state: CoronaLiveStateLike<T> | null | undefined,
  initialSnapshot: T | null = null,
): T | null {
  const [snapshot, setSnapshot] = React.useState<T | null>(initialSnapshot)
  React.useEffect(() => {
    if (!state) {
      setSnapshot(initialSnapshot)
      return undefined
    }
    return state.subscribe(setSnapshot)
  }, [initialSnapshot, state])
  return snapshot
}

export function useCoronaAction<Args extends unknown[], Result>(
  action: ((...args: Args) => Promise<Result>) | null | undefined,
): {
  run: (...args: Args) => Promise<Result>
  pending: boolean
  error: Error | null
} {
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<Error | null>(null)

  const run = React.useCallback(async (...args: Args) => {
    if (!action) {
      const unavailable = new Error('Corona action is unavailable')
      setError(unavailable)
      throw unavailable
    }
    setPending(true)
    setError(null)
    try {
      return await action(...args)
    } catch (caught) {
      const nextError = caught instanceof Error ? caught : new Error(String(caught))
      setError(nextError)
      throw nextError
    } finally {
      setPending(false)
    }
  }, [action])

  return { run, pending, error }
}

export function useCoronaExplain(): {
  explain: unknown | null
  refresh: () => Promise<unknown | null>
  pending: boolean
  error: Error | null
} {
  const [explain, setExplain] = React.useState<unknown | null>(null)
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<Error | null>(null)

  const refresh = React.useCallback(async () => {
    const runtime = getCorona()?.runtime as { explain?: () => Promise<unknown> } | undefined
    if (!runtime?.explain) return null
    setPending(true)
    setError(null)
    try {
      const nextExplain = await runtime.explain()
      setExplain(nextExplain)
      return nextExplain
    } catch (caught) {
      const nextError = caught instanceof Error ? caught : new Error(String(caught))
      setError(nextError)
      throw nextError
    } finally {
      setPending(false)
    }
  }, [])

  return { explain, refresh, pending, error }
}
