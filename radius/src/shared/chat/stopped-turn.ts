export interface StoppedChatStatusNoticePayload {
  level: 'info'
  message: string
  display: 'status'
  presentation: 'stopped'
}

export function formatStoppedChatDuration(ms: number): string {
  if (ms < 1000) {
    const fractionalSeconds = Math.max(0.1, ms / 1000)
    return `${fractionalSeconds.toFixed(1).replace(/\.0$/, '')}s`
  }
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rem = seconds % 60
  return rem ? `${minutes}m ${rem}s` : `${minutes}m`
}

export function buildStoppedChatStatusMessage(durationMs?: number): string {
  return typeof durationMs === 'number' && Number.isFinite(durationMs)
    ? `You stopped after ${formatStoppedChatDuration(durationMs)}`
    : 'You stopped'
}

export function buildStoppedChatStatusNoticePayload(durationMs?: number): StoppedChatStatusNoticePayload {
  return {
    level: 'info',
    message: buildStoppedChatStatusMessage(durationMs),
    display: 'status',
    presentation: 'stopped',
  }
}

export function getStoppedChatStatusEventId(turnId: string): string {
  return `${turnId}:stopped-status`
}
