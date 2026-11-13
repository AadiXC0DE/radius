import { app, powerMonitor } from 'electron'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import type { SentryMainSdk } from './sentry-runtime'
import { createMainBlockReporter } from './main-block-reporter'

export function startRuntimeHealth(Sentry: SentryMainSdk): () => void {
  const delay = monitorEventLoopDelay({ resolution: 100 })
  delay.enable()
  let cpu = process.cpuUsage()
  let previous = performance.now()
  let sampling = false
  const reportBlock = createMainBlockReporter(Sentry)
  const resetDelay = () => delay.reset()
  powerMonitor.on('resume', resetDelay)
  powerMonitor.on('unlock-screen', resetDelay)
  const timer = setInterval(async () => {
    if (sampling) return
    sampling = true
    try {
      const at = performance.now()
      const usage = process.cpuUsage(cpu)
      const memory = process.memoryUsage()
      const attributes = { process: 'main' }
      for (const [name, value] of Object.entries(memory)) Sentry.metrics.gauge(`runtime.memory.${name}`, value, { unit: 'byte', attributes })
      Sentry.metrics.gauge('runtime.cpu.percent', (usage.user + usage.system) / ((at - previous) * 10), { attributes })
      Sentry.metrics.distribution('runtime.event_loop.p99_ms', delay.percentile(99) / 1e6, { unit: 'millisecond', attributes })
      reportBlock(delay.max / 1e6)
      Sentry.metrics.gauge('runtime.process.uptime', process.uptime(), { unit: 'second', attributes })
      const renderers = app.getAppMetrics().filter(metric => metric.type === 'Tab')
      Sentry.metrics.gauge('runtime.renderers', renderers.length)
      const rendererKb = renderers.reduce((sum, metric) => sum + metric.memory.workingSetSize, 0)
      Sentry.metrics.gauge('runtime.memory.renderer_working_set', rendererKb * 1024, { unit: 'byte' })
      cpu = process.cpuUsage(); previous = at; delay.reset()
    } catch { /* Diagnostics never affect application liveness. */ } finally { sampling = false }
  }, 60_000)
  timer.unref()
  const dispose = () => {
    clearInterval(timer)
    delay.disable()
    powerMonitor.removeListener('resume', resetDelay)
    powerMonitor.removeListener('unlock-screen', resetDelay)
  }
  app.once('before-quit', dispose)
  return dispose
}
