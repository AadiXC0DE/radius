import { spawn } from 'node:child_process'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

/** Own every child before returning it, including during cancellation. */
export function createVisualizationChildLifecycle({ graceMs = 2000, onSignal = () => {} } = {}) {
  const children = new Map()
  let stopping
  let signal
  const exited = child => child.exitCode !== null || child.signalCode !== null
  async function stopChild(child) {
    if (exited(child)) return
    const done = children.get(child)
    child.kill('SIGTERM')
    const timer = setTimeout(() => { if (!exited(child)) child.kill('SIGKILL') }, graceMs)
    try { await done } finally { clearTimeout(timer) }
  }
  const stop = () => stopping ??= Promise.all([...children.keys()].map(stopChild))
  const handlers = new Map(['SIGINT', 'SIGTERM'].map(name => [name, () => {
    if (signal) return
    signal = name
    void stop().then(() => onSignal(name)).then(
      () => process.exit(name === 'SIGINT' ? 130 : 143),
      error => { console.error(error); process.exit(1) },
    )
  }]))
  for (const [name, handler] of handlers) process.on(name, handler)
  return {
    spawn(...args) {
      if (stopping) throw new Error('Visualization launcher is stopping')
      const child = spawn(...args)
      children.set(child, new Promise(resolve => {
        child.once('exit', resolve)
        child.once('error', resolve)
      }))
      return child
    },
    stop,
    get cancelled() { return Boolean(signal) },
    dispose() { for (const [name, handler] of handlers) process.off(name, handler) },
  }
}
