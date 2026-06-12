import { app } from 'electron'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { DEFAULT_FIGMA_BRIDGE_PORT, figmaBridgeRelay } from './figma-bridge-relay.ts'

// Bootstraps the Track B Figma bridge relay at startup and publishes its connection details to a
// 0600 discovery file (so the "Sol Bridge" plugin / a dev driver can read the token). Mirrors the
// remote-driver bootstrap: 127.0.0.1 only, bearer token, file deleted on quit.
//
// The token is PERSISTED and reused across restarts, so the user pastes it into the plugin once
// instead of every launch. Disable the whole feature with SOL_FIGMA_BRIDGE_DISABLE=1; relax the
// token gate (local testing only) with SOL_FIGMA_BRIDGE_INSECURE=1.

const DISCOVERY_DIR = path.join(os.homedir(), '.inspector')
const DISCOVERY_FILENAME = 'figma-bridge.json'

let bootstrapStarted = false

export function figmaBridgeDiscoveryPath(): string {
  return path.join(DISCOVERY_DIR, DISCOVERY_FILENAME)
}

function resolvePort(): number {
  const raw = process.env.SOL_FIGMA_BRIDGE_PORT
  const parsed = raw ? Number.parseInt(raw, 10) : NaN
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65_536 ? parsed : DEFAULT_FIGMA_BRIDGE_PORT
}

async function readPersistedToken(): Promise<string | undefined> {
  try {
    const raw = await readFile(figmaBridgeDiscoveryPath(), 'utf8')
    const parsed = JSON.parse(raw) as { token?: unknown }
    return typeof parsed.token === 'string' && parsed.token.length > 0 ? parsed.token : undefined
  } catch {
    return undefined
  }
}

export async function bootstrapFigmaBridge(): Promise<void> {
  if (bootstrapStarted) return
  if (process.env.SOL_FIGMA_BRIDGE_DISABLE === '1') return
  bootstrapStarted = true

  const requireToken = process.env.SOL_FIGMA_BRIDGE_INSECURE !== '1'
  const token = await readPersistedToken()
  const port = resolvePort()

  let started: { port: number; token: string }
  try {
    started = await figmaBridgeRelay.start({ port, token, requireToken })
  } catch (error) {
    bootstrapStarted = false
    console.warn('[figma-bridge] relay failed to start (port in use?):', error)
    return
  }

  const discoveryPath = figmaBridgeDiscoveryPath()
  const payload = {
    url: `ws://127.0.0.1:${started.port}`,
    token: started.token,
    port: started.port,
    requireToken,
    pid: process.pid,
    createdAt: Date.now(),
  }
  try {
    await mkdir(DISCOVERY_DIR, { recursive: true })
    await writeFile(discoveryPath, JSON.stringify(payload, null, 2), { mode: 0o600 })
    await chmod(discoveryPath, 0o600).catch(() => {})
  } catch (error) {
    console.warn('[figma-bridge] failed to write discovery file:', error)
  }

  const cleanup = (): void => {
    void rm(discoveryPath, { force: true }).catch(() => {})
    void figmaBridgeRelay.stop().catch(() => {})
  }
  app.once('will-quit', cleanup)

  console.info(
    `[figma-bridge] relay listening on ws://127.0.0.1:${started.port} — token in ${discoveryPath}` +
      (requireToken ? '' : ' (INSECURE: token gate disabled)'),
  )
}

export { figmaBridgeRelay } from './figma-bridge-relay.ts'
