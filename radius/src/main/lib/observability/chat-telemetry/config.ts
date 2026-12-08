/**
 * Settings for the chat turns Radius reports to its backend. The app holds no
 * telemetry credential: the backend stores the turns, and identifies the
 * sender from the access token or the install id.
 */

import { telemetryDisabled } from '../telemetry-switch.ts'

export type ChatTelemetryEnv = Record<string, string | undefined>

export type ChatTelemetrySettings = {
  /** The Radius backend, without a trailing slash; empty when not configured. */
  backendBaseUrl: string
  debug: boolean
  /** True for eval-harness launches, which trace themselves from outside the app. */
  agentHarness: boolean
}

function compactEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

function readMainBuildEnv(name: string): string | undefined {
  const env = (import.meta as ImportMeta & {
    env?: Record<string, string | undefined>
  }).env
  return compactEnv(env?.[name])
}

function isTruthyEnv(value: string | undefined): boolean {
  return value === '1' || value?.toLowerCase() === 'true'
}

export function readChatTelemetrySettings(env: ChatTelemetryEnv = process.env): ChatTelemetrySettings {
  const backendBaseUrl = compactEnv(env.MAIN_VITE_INSPECTOR_API_BASE_URL)
    ?? readMainBuildEnv('MAIN_VITE_INSPECTOR_API_BASE_URL')
    ?? ''
  return {
    backendBaseUrl: backendBaseUrl.replace(/\/+$/, ''),
    debug: isTruthyEnv(env.RADIUS_CHAT_TELEMETRY_DEBUG),
    agentHarness: env.INSPECTOR_AGENT_HARNESS === '1',
  }
}

/**
 * A chat turn leaves the machine only when the user shares chat telemetry and
 * this is not an eval-harness launch. The harness writes its own traces to the
 * eval project, and its benchmark turns must not land among real users' chats.
 */
export function shouldRecordChatTelemetry(
  userPreference: boolean,
  env: ChatTelemetryEnv = process.env,
  options?: { isPackaged?: boolean },
): boolean {
  if (!userPreference) return false
  if (telemetryDisabled(env)) return false
  if (options?.isPackaged === false && !isTruthyEnv(env.RADIUS_CHAT_TELEMETRY_ENABLE_DEV)) return false
  const settings = readChatTelemetrySettings(env)
  if (settings.agentHarness) return false
  return Boolean(settings.backendBaseUrl)
}
