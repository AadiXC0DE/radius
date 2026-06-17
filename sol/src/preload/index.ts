import '@sentry/electron/preload'
import { contextBridge } from 'electron'
import { browserShell } from '@preload/lib/browser-shell'

const STARTUP_TRACE_ARGUMENT_PREFIX = '--browser-shell-startup-trace-id='

function readStartupTraceId(): string | null {
  const argument = process.argv.find((value) => value.startsWith(STARTUP_TRACE_ARGUMENT_PREFIX))
  return argument ? argument.slice(STARTUP_TRACE_ARGUMENT_PREFIX.length) || null : null
}

function startupDebug(event: string, detail: Record<string, unknown> = {}): void {
  const payload = {
    event,
    source: 'preload',
    traceId: readStartupTraceId(),
    at: new Date().toISOString(),
    uptimeMs: Math.round(process.uptime() * 1000),
    pid: process.pid,
    href: typeof location === 'undefined' ? null : location.href,
    readyState: typeof document === 'undefined' ? null : document.readyState,
    ...detail,
  }
  try {
    console.info('[browser-shell:startup]', JSON.stringify(payload))
  } catch {
    console.info('[browser-shell:startup]', event, detail)
  }
}

startupDebug('preload:module-start', {
  argvCount: process.argv.length,
})

contextBridge.exposeInMainWorld('browserShell', browserShell)
startupDebug('preload:browser-shell-exposed')
