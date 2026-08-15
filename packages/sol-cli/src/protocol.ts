export const SOL_AUTOMATION_PROTOCOL_MIN = 1
export const SOL_AUTOMATION_PROTOCOL_MAX = 1

export const SOL_AUTOMATION_RENDERER_REQUEST_CHANNEL = 'sol:automation:renderer-request'
export const SOL_AUTOMATION_RENDERER_RESPONSE_CHANNEL = 'sol:automation:renderer-response'
export const SOL_AUTOMATION_RENDERER_EVENT_CHANNEL = 'sol:automation:renderer-event'

export type SolAutomationErrorCode =
  | 'SOL_NOT_RUNNING'
  | 'INSTANCE_AMBIGUOUS'
  | 'AUTHENTICATION_FAILED'
  | 'PROTOCOL_INCOMPATIBLE'
  | 'CAPABILITY_UNAVAILABLE'
  | 'WINDOW_NOT_READY'
  | 'REVISION_CONFLICT'
  | 'WINDOW_NOT_FOUND'
  | 'GROUP_NOT_FOUND'
  | 'TAB_NOT_FOUND'
  | 'TAB_NOT_IN_GROUP'
  | 'CROSS_GROUP_MOVE_REQUIRES_FLAG'
  | 'INVALID_SPLIT'
  | 'COMMAND_CONFLICT'
  | 'COMMAND_TIMEOUT'
  | 'INVALID_REQUEST'
  | 'INTERNAL_ERROR'

export type SolAutomationError = {
  code: SolAutomationErrorCode
  message: string
  details?: Record<string, unknown>
}

export type SolAutomationCommand = {
  resource: 'app' | 'window' | 'group' | 'tab'
  verb: string
  subject?: string
  values?: string[]
  options?: Record<string, unknown>
}

export type SolAutomationHandshake = {
  appVersion: string
  capabilities: Record<string, number>
  channel: string
  instanceId: string
  protocol: number
}

export type SolAutomationRequest = {
  id: string
  method: 'handshake' | 'command' | 'subscribe'
  params?: Record<string, unknown>
  token: string
}

export type SolAutomationResponse =
  | { id: string; ok: true; value: unknown }
  | { error: SolAutomationError; id: string; ok: false }

export type SolAutomationEvent = {
  event: string
  payload: unknown
  timestamp: string
  windowId?: string
}

export type SolAutomationRendererRequest = {
  command: SolAutomationCommand
  requestId: string
  windowId: number
}

export type SolAutomationRendererResponse = {
  error?: SolAutomationError
  requestId: string
  value?: unknown
}

export type SolAutomationInstanceDescriptor = {
  appVersion: string
  channel: string
  endpoint: string
  instanceId: string
  pid: number
  protocol: { min: number; max: number }
  token: string
  updatedAt: string
}

export const SOL_AUTOMATION_CAPABILITIES: Record<string, number> = {
  'groups.get': 1,
  'groups.list': 1,
  'groups.rename': 1,
  'groups.show': 1,
  'tabs.close': 1,
  'tabs.focus': 1,
  'tabs.get': 1,
  'tabs.list': 1,
  'tabs.navigate': 1,
  'tabs.open': 1,
  'tabs.openAdjacent': 1,
  'tabs.separate': 1,
  'tabs.split': 1,
  'tabs.wait': 1,
  'windows.focus': 1,
  'windows.get': 1,
  'windows.list': 1,
}

export function encodeTabId(tabId: number): string {
  return `tab_${tabId}`
}

export function decodeTabId(value: string): number | null {
  const match = /^(?:tab_)?([1-9]\d*)$/.exec(value.trim())
  if (!match) return null
  const id = Number(match[1])
  return Number.isSafeInteger(id) ? id : null
}

export function encodeWindowId(windowId: number): string {
  return `window_${windowId}`
}

export function decodeWindowId(value: string): number | null {
  const match = /^(?:window_)?([1-9]\d*)$/.exec(value.trim())
  if (!match) return null
  const id = Number(match[1])
  return Number.isSafeInteger(id) ? id : null
}

export function encodeGroupId(groupId: string): string {
  return `group_${encodeURIComponent(groupId)}`
}

export function decodeGroupId(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (!trimmed.startsWith('group_')) return trimmed
  try {
    return decodeURIComponent(trimmed.slice('group_'.length)) || null
  } catch {
    return null
  }
}
