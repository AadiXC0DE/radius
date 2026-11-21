import type { NativeBrowserShellTabsSource, NativeBrowserShellTabsSourceSnapshot } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  rendererProfilesStore,
  type RendererProfilesStore,
} from '@renderer/features/profiles/state/renderer-profiles-store'
import {
  subscribeToNewtabReady,
  type NewtabReadyRequest,
} from '@renderer/features/tabs/internal-pages/newtab-events'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import { resolveProfileColor } from '@shared/profiles/palette'

export type InternalPageProfileStatePayload = {
  profileId: string
  colorId: string
  colorHex: string
  offTheRecord: boolean
}

export type ProfileStateWebContents = WebContentsHandle & {
  internalPages?: {
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
  }
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

interface RendererInternalPageProfileEvents {
  available: () => boolean
  subscribeReady: (handler: (request: NewtabReadyRequest) => void) => () => void
}

interface RendererInternalPageProfileScheduler {
  cancel: (timer: ReturnType<typeof setTimeout>) => void
  schedule: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>
}

type ProfileTabSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot' | 'subscribe'>

const PROFILE_STATE_RETRY_DELAYS_MS = [100, 500, 1_500] as const

export function postProfileStateToInternalPage(
  wc: ProfileStateWebContents | null,
  payload: InternalPageProfileStatePayload,
): void {
  if (!wc) return
  wc.internalPages?.postMessage?.('profiles:updated', payload)
  wc.internalPages?.send?.('profiles:updated', payload)
  wc.sendToInternalPage?.('profiles:updated', payload)
}

export function internalPageProfilePayload(
  currentProfile: ReturnType<RendererProfilesStore['getSnapshot']>['currentProfile'],
): InternalPageProfileStatePayload {
  const color = resolveProfileColor(currentProfile)
  return {
    profileId: currentProfile?.id ?? '',
    colorId: color.id,
    colorHex: color.hex,
    offTheRecord: currentProfile?.offTheRecord === true,
  }
}

function profilePayloadSignature(payload: InternalPageProfileStatePayload): string {
  return [
    payload.profileId,
    payload.colorId,
    payload.colorHex,
    payload.offTheRecord,
  ].join(':')
}

function visibleProfileTabIds(snapshot: NativeBrowserShellTabsSourceSnapshot): number[] {
  const ids = new Set<number>()
  if (snapshot.activeTabId !== null) ids.add(snapshot.activeTabId)
  for (const slot of snapshot.tabSlots) {
    if (slot.active) for (const leaf of slot.leaves) ids.add(leaf.tabId)
  }
  return [...ids].sort((a, b) => a - b)
}

/** Publishes visible internal-page profile state without a React lifecycle. */
export class RendererInternalPageProfileService {
  private owner: object | null = null
  private source: ProfileTabSource | null = null
  private unsubscribeSource: (() => void) | null = null
  private unsubscribeProfiles: (() => void) | null = null
  private unsubscribeReady: (() => void) | null = null
  private visibleSignature = ''
  private readonly retryTimers = new Set<ReturnType<typeof setTimeout>>()

  constructor(
    private readonly profiles: Pick<RendererProfilesStore, 'getSnapshot' | 'subscribe'> =
      rendererProfilesStore,
    private readonly events: RendererInternalPageProfileEvents = {
      available: () => typeof window !== 'undefined'
        && typeof window.browserShell?.profiles?.onProfilesUpdated === 'function',
      subscribeReady: subscribeToNewtabReady,
    },
    private readonly scheduler: RendererInternalPageProfileScheduler = {
      cancel: (timer) => globalThis.clearTimeout(timer),
      schedule: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
    },
  ) {}

  bind(owner: object, source: ProfileTabSource): void {
    if (this.owner !== owner || this.source !== source) this.stop()
    this.owner = owner
    this.source = source
    if (!this.events.available()) return
    if (!this.unsubscribeSource) this.unsubscribeSource = source.subscribe(this.refresh)
    if (!this.unsubscribeProfiles) this.unsubscribeProfiles = this.profiles.subscribe(this.refresh)
    if (!this.unsubscribeReady) {
      this.unsubscribeReady = this.events.subscribeReady(({ browserTabId }) => {
        const snapshot = this.source?.getSnapshot()
        if (!snapshot || !visibleProfileTabIds(snapshot).includes(browserTabId)) return
        this.publish(true)
      })
    }
    this.publish()
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private readonly refresh = (): void => {
    this.publish()
  }

  private publish(force = false): void {
    const snapshot = this.source?.getSnapshot()
    const targets = snapshot ? visibleProfileTabIds(snapshot).flatMap(tabId => {
      const webContents = snapshot.getWebContentsById(tabId) as ProfileStateWebContents | null
      return webContents ? [{ tabId, webContents }] : []
    }) : []
    if (!targets.length) {
      this.visibleSignature = ''
      this.cancelRetries()
      return
    }
    const payload = internalPageProfilePayload(this.profiles.getSnapshot().currentProfile)
    const signature = `${targets.map(({ webContents }) => webContents.id).join(',')}:${profilePayloadSignature(payload)}`
    if (!force && this.visibleSignature === signature) return
    this.visibleSignature = signature
    this.cancelRetries()
    for (const { webContents } of targets) postProfileStateToInternalPage(webContents, payload)
    for (const delayMs of PROFILE_STATE_RETRY_DELAYS_MS) {
      let timer: ReturnType<typeof setTimeout>
      timer = this.scheduler.schedule(() => {
        this.retryTimers.delete(timer)
        const latest = this.source?.getSnapshot()
        if (!latest || this.visibleSignature !== signature) return
        const visibleIds = new Set(visibleProfileTabIds(latest))
        for (const { tabId, webContents } of targets) {
          if (!visibleIds.has(tabId)) continue
          const current = latest.getWebContentsById(tabId) as ProfileStateWebContents | null
          if (current?.id === webContents.id) postProfileStateToInternalPage(current, payload)
        }
      }, delayMs)
      this.retryTimers.add(timer)
    }
  }

  private cancelRetries(): void {
    for (const timer of this.retryTimers) this.scheduler.cancel(timer)
    this.retryTimers.clear()
  }

  private stop(): void {
    this.unsubscribeSource?.()
    this.unsubscribeProfiles?.()
    this.unsubscribeReady?.()
    this.unsubscribeSource = null
    this.unsubscribeProfiles = null
    this.unsubscribeReady = null
    this.owner = null
    this.source = null
    this.visibleSignature = ''
    this.cancelRetries()
  }
}

export const rendererInternalPageProfileService =
  new RendererInternalPageProfileService()
