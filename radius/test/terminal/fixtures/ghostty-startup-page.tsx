import React from 'react'
import { createRoot } from 'react-dom/client'
import { Ghostty, Terminal } from '@inspector/ghostty-terminal'
import { getTerminalEngineState } from '../../../src/renderer/features/terminal/terminal-engine'
import { useTerminalViews } from '../../../src/renderer/features/terminal/use-terminal-views'

type Probe = { events: Array<{name: string; start: number; end: number; detail?: unknown}>;
  now(): number; mark(name: string, start?: number, detail?: unknown): void; send(value: unknown): void;
  next?: () => void; cleanup?: () => void; memoryCheck?: () => unknown }
const probe = (window as unknown as { startupProbe: Probe }).startupProbe
probe.mark('bundle.evaluated')
let painted = false
let started = probe.now()
let cycle = 0
let firstOutput = false
let allocations = 0
const create = Ghostty.prototype.createTerminal
Ghostty.prototype.createTerminal = function (...args) {
  const start = probe.now()
  const result = create.apply(this, args)
  probe.mark('terminal.allocate', start, { cols: args[0], rows: args[1] }); allocations++
  return result
}
const open = Terminal.prototype.open
Terminal.prototype.open = function (...args) {
  const start = probe.now(); open.apply(this, args); probe.mark('terminal.open', start)
  const render = this.renderer!.render.bind(this.renderer)
  this.renderer!.render = (...params) => {
    const at = probe.now(); render(...params)
    if (!painted) { probe.mark('canvas.first', at); painted = true }
    if (firstOutput) {
      firstOutput = false
      probe.mark('canvas.output', at)
      requestAnimationFrame(() => {
        const state = getTerminalEngineState()
        const core = state.status === 'ready' ? state.engine.ghostty as unknown as { memory: WebAssembly.Memory } : null
        const canvas = this.element!.querySelector('canvas')!
        probe.send({ cycle, started, ended: probe.now(), events: [...probe.events], allocations,
          wasmBytes: core?.memory.buffer.byteLength, canvasBytes: canvas.width * canvas.height * 4,
          jsHeapBytes: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize,
          rows: this.rows, cols: this.cols, evidence: state.status === 'ready' ? state.engine.evidence : null })
      })
    }
  }
  const write = this.enqueueOutput.bind(this)
  this.enqueueOutput = data => { if (data) firstOutput = true; write(data) }
}
const reset = Terminal.prototype.reset
Terminal.prototype.reset = function () { const at = probe.now(); reset.call(this); probe.mark('terminal.reset', at) }
function Page() {
  const [instance, setInstance] = React.useState('0')
  const api = useTerminalViews({ activeInstanceId: instance, conversationId: 'startup', scopeId: location.href,
    isOpen: true, allowHomeDirectory: true, retentionScope: 'benchmark', projectPath: null })
  probe.next = () => {
    api.stopTerminalInstance(instance)
    started = probe.now(); probe.events.length = 0; allocations = 0; painted = false; firstOutput = false
    cycle++; probe.mark('input.new-terminal'); setInstance(String(cycle))
  }
  probe.cleanup = () => { api.stopTerminalInstance(instance) }
  React.useLayoutEffect(() => { probe.mark('react.commit') }, [instance])
  return <div key={instance} className="surface" ref={api.getTerminalContainerRef(instance)} />
}
probe.mark('react.request')
probe.memoryCheck = () => {
  const state = getTerminalEngineState()
  if (state.status !== 'ready') throw Error('Engine unavailable')
  const ghostty = state.engine.ghostty
  const memory = ghostty as unknown as { memory: WebAssembly.Memory }
  const before = memory.memory.buffer.byteLength
  const live = Array.from({ length: 8 }, () => ghostty.createTerminal(120, 40, { scrollbackLimit: 5000 }))
  try {
    const afterEight = memory.memory.buffer.byteLength
    const cycles: number[] = []
    for (let i = 0; i < 100; i++) {
      const transient = ghostty.createTerminal(120, 40, { scrollbackLimit: 5000 })
      transient.write('short-lived terminal\r\n'.repeat(80)); transient.getLine(0); transient.free()
      if (i % 10 === 0) cycles.push(memory.memory.buffer.byteLength)
    }
    return { before, afterEight, afterChurn: memory.memory.buffer.byteLength, cycles }
  } finally { for (const terminal of live) terminal.free() }
}
createRoot(document.getElementById('root')!).render(<Page />)
