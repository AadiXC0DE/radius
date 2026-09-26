export const CHAT_RESOLVE_APPLICATION_ICON_CHANNEL = 'browser-shell:chat:resolve-application-icon'

export type ChatApplicationIconRequest = {
  applicationId?: string
  applicationName?: string
}

export function normalizeApplicationIconRequest(request: ChatApplicationIconRequest): ChatApplicationIconRequest {
  const normalize = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 256).trim() || undefined : undefined
  return { applicationId: normalize(request?.applicationId), applicationName: normalize(request?.applicationName) }
}

export function applicationIconRequestKey(request: ChatApplicationIconRequest): string {
  const { applicationId, applicationName } = normalizeApplicationIconRequest(request)
  return JSON.stringify([applicationId ?? '', applicationName ?? ''])
}
