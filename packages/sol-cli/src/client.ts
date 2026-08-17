import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createConnection } from 'node:net'

import type {
  SolAutomationEvent,
  SolAutomationInstanceDescriptor,
  SolAutomationRequest,
  SolAutomationResponse,
} from './protocol.js'

export class SolCliError extends Error {
  readonly code: string
  readonly details?: Record<string, unknown>

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'SolCliError'
    this.code = code
    this.details = details
  }
}

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function envDescriptor(): SolAutomationInstanceDescriptor | null {
  const endpoint = process.env.SOL_AUTOMATION_ENDPOINT?.trim()
  const token = process.env.SOL_AUTOMATION_TOKEN?.trim()
  if (!endpoint || !token) return null
  return {
    appVersion: process.env.SOL_APP_VERSION ?? 'unknown',
    channel: process.env.SOL_CHANNEL ?? 'unknown',
    endpoint,
    instanceId: process.env.SOL_INSTANCE_ID ?? 'injected',
    pid: Number(process.env.SOL_APP_PID ?? 0),
    protocol: { min: 1, max: 1 },
    token,
    updatedAt: new Date().toISOString(),
  }
}

export function discoverInstances(): SolAutomationInstanceDescriptor[] {
  const injected = envDescriptor()
  if (injected) return [injected]
  const directory = process.env.SOL_AUTOMATION_REGISTRY_DIR?.trim() || join(homedir(), '.sol', 'instances')
  if (!existsSync(directory)) return []
  return readdirSync(directory)
    .filter((entry) => entry.endsWith('.json'))
    .flatMap((entry) => {
      try {
        const descriptor = JSON.parse(readFileSync(join(directory, entry), 'utf8')) as SolAutomationInstanceDescriptor
        return descriptor.endpoint && descriptor.token && processExists(descriptor.pid) ? [descriptor] : []
      } catch {
        return []
      }
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function selectInstance(selector?: string): SolAutomationInstanceDescriptor {
  const instances = discoverInstances()
  if (instances.length === 0) throw new SolCliError('SOL_NOT_RUNNING', 'Radius is not running')
  if (selector) {
    const selected = instances.find((instance) =>
      instance.instanceId === selector || instance.channel === selector || String(instance.pid) === selector)
    if (!selected) throw new SolCliError('SOL_NOT_RUNNING', `No running Radius instance matches ${selector}`)
    return selected
  }
  if (instances.length > 1) {
    throw new SolCliError('INSTANCE_AMBIGUOUS', 'Multiple Radius instances are running', {
      instances: instances.map(({ channel, instanceId, pid }) => ({ channel, instanceId, pid })),
    })
  }
  return instances[0]
}

export async function requestInstance(
  instance: SolAutomationInstanceDescriptor,
  method: SolAutomationRequest['method'],
  params: Record<string, unknown> = {},
  timeoutMs = 10_000,
): Promise<unknown> {
  return await new Promise((resolve, reject) => {
    const id = `cli-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
    const socket = createConnection(instance.endpoint)
    let buffer = ''
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new SolCliError('COMMAND_TIMEOUT', `Radius command timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    const finish = (error?: Error, value?: unknown) => {
      clearTimeout(timer)
      socket.destroy()
      if (error) reject(error)
      else resolve(value)
    }
    socket.setEncoding('utf8')
    socket.on('error', (error) => finish(new SolCliError('SOL_NOT_RUNNING', error.message)))
    socket.on('connect', () => {
      const request: SolAutomationRequest = { id, method, params, token: instance.token }
      socket.write(`${JSON.stringify(request)}\n`)
    })
    socket.on('data', (chunk) => {
      buffer += chunk
      const newline = buffer.indexOf('\n')
      if (newline < 0) return
      const raw = buffer.slice(0, newline)
      try {
        const response = JSON.parse(raw) as SolAutomationResponse
        if (!response.ok) {
          finish(new SolCliError(response.error.code, response.error.message, response.error.details))
        } else {
          finish(undefined, response.value)
        }
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)))
      }
    })
  })
}

export async function subscribeInstance(
  instance: SolAutomationInstanceDescriptor,
  params: Record<string, unknown>,
  onEvent: (event: SolAutomationEvent) => void,
): Promise<never> {
  return await new Promise((_resolve, reject) => {
    const id = `cli-events-${process.pid}-${Date.now()}`
    const socket = createConnection(instance.endpoint)
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('error', (error) => reject(new SolCliError('SOL_NOT_RUNNING', error.message)))
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ id, method: 'subscribe', params, token: instance.token })}\n`)
    })
    socket.on('data', (chunk) => {
      buffer += chunk
      while (true) {
        const newline = buffer.indexOf('\n')
        if (newline < 0) break
        const raw = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (!raw) continue
        const value = JSON.parse(raw) as SolAutomationResponse | SolAutomationEvent
        if ('ok' in value) {
          if (!value.ok) reject(new SolCliError(value.error.code, value.error.message, value.error.details))
          continue
        }
        onEvent(value)
      }
    })
  })
}
