import * as React from 'react'

import type { CloudVmViewerSession } from '@shared/cloud-agents/viewer-contracts'

type Listener = () => void

class CloudVmSessionStore {
  private readonly sessions = new Map<string, CloudVmViewerSession>()
  private readonly listeners = new Set<Listener>()
  private version = 0

  upsert(session: CloudVmViewerSession): void {
    if (!session?.conversationId) return
    if (session.state === 'offline') {
      this.sessions.delete(session.conversationId)
    } else {
      this.sessions.set(session.conversationId, session)
    }
    this.emit()
  }

  get(conversationId: string | null | undefined): CloudVmViewerSession | null {
    return conversationId ? this.sessions.get(conversationId) ?? null : null
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getVersion = (): number => this.version

  private emit(): void {
    this.version += 1
    for (const listener of this.listeners) listener()
  }
}

export const cloudVmSessionStore = new CloudVmSessionStore()

let bridgeInstalled = false

export function installCloudVmSessionBridge(): void {
  if (bridgeInstalled) return
  const api = typeof window === 'undefined' ? undefined : window.browserShell?.cloudVms
  if (!api) return
  bridgeInstalled = true
  api.onSessionChanged((session) => cloudVmSessionStore.upsert(session))
}

export function useCloudVmSession(conversationId: string | null | undefined): CloudVmViewerSession | null {
  React.useEffect(() => {
    installCloudVmSessionBridge()
    const api = typeof window === 'undefined' ? undefined : window.browserShell?.cloudVms
    if (!api || !conversationId) return
    let active = true
    void api.getSession(conversationId).then((session) => {
      if (active && session) cloudVmSessionStore.upsert(session)
    }).catch(() => {})
    return () => { active = false }
  }, [conversationId])

  React.useSyncExternalStore(cloudVmSessionStore.subscribe, cloudVmSessionStore.getVersion)
  return cloudVmSessionStore.get(conversationId)
}
