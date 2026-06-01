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

export function runtimeChatMode(): 'agent' | 'plan' {
  const options = readRuntimeOptions()
  return options && options.chatMode === 'plan' ? 'plan' : 'agent'
}
