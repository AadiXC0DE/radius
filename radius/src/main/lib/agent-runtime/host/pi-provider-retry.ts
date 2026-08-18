import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import process from 'node:process'

import type { PiProviderRateLimitError } from '@main/lib/pi/pi-provider-errors'
import { appendUtf8FileSync } from '@main/lib/encoding/safe-utf8'

export type PiProviderRetryState = {
  attempts: number
  pausedMs: number
}

export type PiProviderRetryPolicy = {
  maxRetries: number
  maxPausedMs: number
  baseDelayMs: number
  maxDelayMs: number
  jitterRatio: number
}

export type PiProviderRetryPlan = {
  attempt: number
  delayMs: number
  retryAfterMs: number | null
  pausedMsAfterDelay: number
  exhausted: false
}

export type PiProviderRetryExhausted = {
  exhausted: true
  reason: string
}

const DEFAULT_POLICY: PiProviderRetryPolicy = {
  maxRetries: 10,
  maxPausedMs: 180_000,
  baseDelayMs: 1_000,
  maxDelayMs: 30_000,
  jitterRatio: 0.15,
}

function parsePositiveIntegerEnv(name: string, fallback: number): number {
  const value = process.env[name]
  if (!value) return fallback
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function getPiProviderRetryPolicy(): PiProviderRetryPolicy {
  return {
    maxRetries: parsePositiveIntegerEnv('INSPECTOR_PI_PROVIDER_RETRY_MAX_RETRIES', DEFAULT_POLICY.maxRetries),
    maxPausedMs: parsePositiveIntegerEnv('INSPECTOR_PI_PROVIDER_RETRY_MAX_PAUSED_MS', DEFAULT_POLICY.maxPausedMs),
    baseDelayMs: parsePositiveIntegerEnv('INSPECTOR_PI_PROVIDER_RETRY_BASE_DELAY_MS', DEFAULT_POLICY.baseDelayMs),
    maxDelayMs: parsePositiveIntegerEnv('INSPECTOR_PI_PROVIDER_RETRY_MAX_DELAY_MS', DEFAULT_POLICY.maxDelayMs),
    jitterRatio: DEFAULT_POLICY.jitterRatio,
  }
}

export class PiProviderRetryCoordinator {
  private readonly cooldownUntilByKey = new Map<string, number>()
  readonly policy: PiProviderRetryPolicy
  private readonly now: () => number
  private readonly random: () => number
  private readonly sharedCooldownFilePath: string | null

  constructor(
    policy: PiProviderRetryPolicy = getPiProviderRetryPolicy(),
    now: () => number = () => Date.now(),
    random: () => number = () => Math.random(),
    sharedCooldownFilePath: string | null = process.env.INSPECTOR_PI_PROVIDER_RETRY_COOLDOWN_FILE?.trim() || null,
  ) {
    this.policy = policy
    this.now = now
    this.random = random
    this.sharedCooldownFilePath = sharedCooldownFilePath
  }

  cooldownDelayMs(key: string): number {
    const cooldownUntil = Math.max(
      this.cooldownUntilByKey.get(key) ?? 0,
      this.readSharedCooldownUntil(key),
    )
    return Math.max(0, cooldownUntil - this.now())
  }

  planRetry(
    key: string,
    state: PiProviderRetryState,
    error: PiProviderRateLimitError,
  ): PiProviderRetryPlan | PiProviderRetryExhausted {
    if (state.attempts >= this.policy.maxRetries) {
      return { exhausted: true, reason: `Provider retry limit reached (${this.policy.maxRetries}).` }
    }

    const attempt = state.attempts + 1
    const retryAfterMs = error.retryAfterMs
    const exponentialDelayMs = Math.min(
      this.policy.maxDelayMs,
      this.policy.baseDelayMs * (2 ** Math.max(0, attempt - 1)),
    )
    const existingCooldownMs = this.cooldownDelayMs(key)
    const baseDelayMs = Math.max(retryAfterMs ?? 0, exponentialDelayMs, existingCooldownMs)
    const jitterMs = Math.round(baseDelayMs * this.policy.jitterRatio * this.random())
    const delayMs = Math.max(0, baseDelayMs + jitterMs)
    const pausedMsAfterDelay = state.pausedMs + delayMs

    if (pausedMsAfterDelay > this.policy.maxPausedMs) {
      return {
        exhausted: true,
        reason: `Provider retry pause budget reached (${this.policy.maxPausedMs}ms).`,
      }
    }

    this.setCooldownUntil(key, this.now() + delayMs)
    return {
      attempt,
      delayMs,
      retryAfterMs,
      pausedMsAfterDelay,
      exhausted: false,
    }
  }

  private readSharedCooldownUntil(key: string): number {
    if (!this.sharedCooldownFilePath) return 0
    try {
      const text = readFileSync(this.sharedCooldownFilePath, 'utf8')
      let cooldownUntil = 0
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        const entry = JSON.parse(line) as { key?: unknown; cooldownUntil?: unknown }
        if (entry.key !== key || typeof entry.cooldownUntil !== 'number') continue
        if (Number.isFinite(entry.cooldownUntil)) {
          cooldownUntil = Math.max(cooldownUntil, entry.cooldownUntil)
        }
      }
      return cooldownUntil
    } catch {
      return 0
    }
  }

  private setCooldownUntil(key: string, cooldownUntil: number): void {
    this.cooldownUntilByKey.set(key, Math.max(this.cooldownUntilByKey.get(key) ?? 0, cooldownUntil))
    if (!this.sharedCooldownFilePath) return
    try {
      mkdirSync(dirname(this.sharedCooldownFilePath), { recursive: true })
      appendUtf8FileSync(
        this.sharedCooldownFilePath,
        `${JSON.stringify({ key, cooldownUntil, writtenAt: this.now() })}\n`,
      )
    } catch {
      // Cross-process coordination is best-effort; the local cooldown still applies.
    }
  }
}

export function formatProviderRetryNotice(options: {
  key: string
  attempt: number
  maxRetries: number
  delayMs: number
  pausedMs: number
}): string {
  return `Waiting for model capacity; retrying in ${formatRetryDelay(options.delayMs)} (attempt ${options.attempt}/${options.maxRetries}).`
}

export function providerRetryKey(provider: string, modelId: string): string {
  return `${provider}/${modelId}`
}

function formatRetryDelay(delayMs: number): string {
  if (!Number.isFinite(delayMs) || delayMs <= 0) return '0ms'
  if (delayMs < 1000) return `${Math.round(delayMs)}ms`
  const seconds = delayMs / 1000
  const rounded = Math.round(seconds * 10) / 10
  return Number.isInteger(rounded) ? `${rounded}s` : `${rounded.toFixed(1)}s`
}
