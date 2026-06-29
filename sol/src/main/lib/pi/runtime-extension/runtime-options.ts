import { readFileSync } from 'node:fs'

import type { PiRuntimeOptions } from './types.ts'

export function readRuntimeOptions(): PiRuntimeOptions | null {
  const filePath = process.env.INSPECTOR_PI_RUNTIME_OPTIONS_FILE
  if (!filePath) return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as PiRuntimeOptions
  } catch {
    return null
  }
}

export function readBrowserHarnessContext(): Record<string, unknown> | null {
  const options = readRuntimeOptions()
  if (!options || typeof options !== 'object') return null
  const context = options.browserHarness
  return context && typeof context === 'object' ? context : null
}

function normalizeSurfaceMode(value: unknown): 'side' | 'btw' | 'chat-page' | 'newtab' | undefined {
  if (value === 'side' || value === 'btw' || value === 'chat-page' || value === 'newtab') {
    return value
  }
  return undefined
}

export function runtimeSurfaceMode(): 'side' | 'btw' | 'chat-page' | 'newtab' | undefined {
  const options = readRuntimeOptions()
  const harness = options && typeof options.browserHarness === 'object' && options.browserHarness
    ? options.browserHarness
    : undefined
  return normalizeSurfaceMode(harness?.surfaceMode)
}

export function runtimeChatMode(): 'agent' | 'plan' {
  const options = readRuntimeOptions()
  return options && options.chatMode === 'plan' ? 'plan' : 'agent'
}

export function runtimeAddCoAuthorTrailer(): boolean {
  const options = readRuntimeOptions()
  return options?.addCoAuthorTrailer !== false
}

export function runtimeMemoryInstructions(): string | undefined {
  const options = readRuntimeOptions()
  const instructions = options?.memoryInstructions
  return typeof instructions === 'string' && instructions.trim() ? instructions : undefined
}
