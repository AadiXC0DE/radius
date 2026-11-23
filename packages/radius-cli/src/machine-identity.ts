import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'

/** Radius's per-user state folder. `RADIUS_HOME` relocates it (tests). */
export function radiusHome(): string {
  return process.env.RADIUS_HOME?.trim() || join(homedir(), '.radius')
}

const MACHINE_ID_PATTERN = /^m_[0-9a-f]{32}$/u

function hardwareUuid(): string | null {
  if (process.platform !== 'darwin') return null
  try {
    const output = execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5_000,
    })
    return /"IOPlatformUUID"\s*=\s*"([^"]+)"/u.exec(output)?.[1] ?? null
  } catch {
    return null
  }
}

function userKey(): string {
  try {
    return String(userInfo().uid)
  } catch {
    return process.env.USER ?? 'user'
  }
}

/** A stored id for hosts where the hardware id cannot be read. */
function storedMachineId(): string {
  const directory = radiusHome()
  const path = join(directory, 'machine-id')
  const read = (): string | null => {
    try {
      const value = readFileSync(path, 'utf8').trim()
      return MACHINE_ID_PATTERN.test(value) ? value : null
    } catch {
      return null
    }
  }
  const existing = read()
  if (existing) return existing
  const created = `m_${randomUUID().replace(/-/gu, '')}`
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    // `wx`: a second process creating it at the same moment keeps the first id.
    writeFileSync(path, `${created}\n`, { flag: 'wx', mode: 0o600 })
    return created
  } catch {
    return read() ?? created
  }
}

let cached: string | null = null

/**
 * A permanent id for this macOS user on this Mac. Unlike the automation
 * `instanceId`, it is the same for every launch, channel and profile.
 *
 * It is derived from the hardware UUID and the uid, so a migrated or cloned
 * home folder does not carry another Mac's identity with it. The hardware
 * UUID itself never leaves the machine.
 */
export function machineId(): string {
  if (cached) return cached
  const override = process.env.RADIUS_MACHINE_ID?.trim()
  if (override && MACHINE_ID_PATTERN.test(override)) return (cached = override)
  const hardware = hardwareUuid()
  cached = hardware
    ? `m_${createHash('sha256').update(`radius-machine:${hardware}:${userKey()}`).digest('hex').slice(0, 32)}`
    : storedMachineId()
  return cached
}
