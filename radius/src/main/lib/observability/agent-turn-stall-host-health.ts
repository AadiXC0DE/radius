import { app, powerMonitor } from 'electron'

let initialized = false
let suspended = false
let lastSuspendAt: number | null = null
let lastResumeAt: number | null = null

export function initializeTurnStallHostHealth(): void {
  if (initialized) return
  initialized = true
  const register = () => {
    powerMonitor.on('suspend', () => { suspended = true; lastSuspendAt = Date.now() })
    powerMonitor.on('resume', () => { suspended = false; lastResumeAt = Date.now() })
  }
  if (app.isReady()) register()
  else app.once('ready', register)
}

export function readTurnStallHostHealth() {
  return {
    pid: process.pid, rssBytes: process.memoryUsage().rss, uptimeSeconds: process.uptime(),
    suspended, lastSuspendAt, lastResumeAt,
    // The SDK owns its subprocess. Do not infer process liveness from a live
    // JS iterator or replace its spawner just to obtain a PID.
    providerProcessAlive: 'unknown',
  }
}
