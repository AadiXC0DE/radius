import type {
  BrowserShellProfileRecord,
  CreateProfileInput,
  CurrentProfileContext,
  OpenProfileWindowResult,
} from '@shared/profiles/contracts'
import {
  createProfile,
  getCurrentProfile,
  getCurrentProfileSync,
  listProfiles,
  onProfilesUpdated,
  openProfileWindow,
  switchProfile,
} from '@renderer/features/profiles/lib/profile-window-actions'

const PROFILE_REFRESH_TIMEOUT_MS = 8_000

export interface RendererProfilesSnapshot {
  ready: boolean
  currentProfile: BrowserShellProfileRecord | null
  profiles: readonly BrowserShellProfileRecord[]
}

export interface RendererProfilesHost {
  createProfile: (input?: CreateProfileInput) => Promise<BrowserShellProfileRecord>
  getCurrentProfile: () => Promise<CurrentProfileContext>
  getCurrentProfileSync: () => CurrentProfileContext | null
  listProfiles: () => Promise<BrowserShellProfileRecord[]>
  onProfilesUpdated: (listener: () => void) => () => void
  onSpaceThemeUpdated?: (listener: (colorHex: string) => void) => () => void
  openProfileWindow: (profileId: string) => Promise<OpenProfileWindowResult>
  switchProfile: (profileId: string) => Promise<OpenProfileWindowResult>
  reportRefreshFallback: (detail: {
    currentError: unknown
    fallbackProfileId: string | null
    profilesError: unknown
  }) => void
}

export function createWindowRendererProfilesHost(): RendererProfilesHost {
  return {
    createProfile,
    getCurrentProfile,
    getCurrentProfileSync,
    listProfiles,
    onProfilesUpdated,
    onSpaceThemeUpdated: listener => window.browserShell?.profiles?.onSpaceThemeUpdated?.(listener) ?? (() => {}),
    openProfileWindow,
    switchProfile,
    reportRefreshFallback: (detail) => {
      if (typeof window !== 'undefined') {
        console.warn('[browser-shell:profiles] profile refresh completed with fallback', detail)
      }
    },
  }
}

function createDefaultProfileFallback(): BrowserShellProfileRecord {
  return {
    id: 'default',
    name: 'Default',
    avatar: '',
    partition: 'persist:profile-default',
    createdAtMs: 0,
    allowChromeHistory: true,
    allowChromeSettings: true,
    allowChromeWebUI: true,
  }
}

function snapshotsEqual(
  left: RendererProfilesSnapshot,
  right: RendererProfilesSnapshot,
): boolean {
  return left.ready === right.ready
    && JSON.stringify(left.currentProfile) === JSON.stringify(right.currentProfile)
    && JSON.stringify(left.profiles) === JSON.stringify(right.profiles)
}

function withProfileTimeout<T>(label: string, promise: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = globalThis.setTimeout(() => {
      reject(new Error(`${label} timed out after ${PROFILE_REFRESH_TIMEOUT_MS}ms`))
    }, PROFILE_REFRESH_TIMEOUT_MS)
    promise.then(
      (value) => {
        globalThis.clearTimeout(timeout)
        resolve(value)
      },
      (error) => {
        globalThis.clearTimeout(timeout)
        reject(error)
      },
    )
  })
}

/**
 * Per-renderer-window projection of the main-process profile registry.
 * It owns subscription and request ordering, never durable profile state.
 */
export class RendererProfilesStore {
  private snapshot: RendererProfilesSnapshot
  private readonly listeners = new Set<() => void>()
  private unsubscribeHost: (() => void) | null = null
  private unsubscribeTheme: (() => void) | null = null
  private latestThemeColor: string | undefined
  private refreshGeneration = 0

  constructor(private readonly host: RendererProfilesHost) {
    let initialProfile: BrowserShellProfileRecord | null = null
    try {
      initialProfile = host.getCurrentProfileSync()?.profile ?? null
    } catch {
      // Tests and non-browser renderer entry points may not expose the profile
      // preload API. The first real subscriber still performs an async refresh.
    }
    this.snapshot = {
      ready: initialProfile !== null,
      currentProfile: initialProfile,
      profiles: initialProfile ? [initialProfile] : [],
    }
  }

  readonly getSnapshot = (): RendererProfilesSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    const shouldActivate = this.listeners.size === 0
    this.listeners.add(listener)
    if (shouldActivate) {
      void this.refreshProfiles()
      try {
        this.unsubscribeTheme = this.host.onSpaceThemeUpdated?.(colorHex => {
          if (!/^#[0-9a-f]{6}$/i.test(colorHex)) return
          this.latestThemeColor = colorHex
          const profile = this.snapshot.currentProfile
          if (!profile || profile.spaceColorHex === colorHex) return
          this.snapshot = { ...this.snapshot, currentProfile: { ...profile, spaceColorHex: colorHex } }
          for (const listener of this.listeners) listener()
        }) ?? null
        this.unsubscribeHost = this.host.onProfilesUpdated(() => {
          void this.refreshProfiles()
        })
      } catch {
        // Native-shell contract tests and non-browser renderer entry points do
        // not install the preload API. The snapshot fallback remains usable.
        this.unsubscribeHost = null
      }
    }
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size !== 0) return
      this.unsubscribeHost?.()
      this.unsubscribeTheme?.()
      this.unsubscribeTheme = null
      this.unsubscribeHost = null
    }
  }

  readonly refreshProfiles = async (): Promise<void> => {
    const generation = ++this.refreshGeneration
    const themeAtStart = this.latestThemeColor
    const [currentResult, profilesResult] = await Promise.allSettled([
      withProfileTimeout(
        'getCurrentProfile',
        Promise.resolve().then(() => this.host.getCurrentProfile()),
      ),
      withProfileTimeout(
        'listProfiles',
        Promise.resolve().then(() => this.host.listProfiles()),
      ),
    ])
    if (generation !== this.refreshGeneration) return

    const nextProfiles = profilesResult.status === 'fulfilled'
      ? profilesResult.value
      : this.snapshot.profiles
    const resolvedCurrentProfile = currentResult.status === 'fulfilled'
      ? currentResult.value.profile && this.latestThemeColor !== themeAtStart
        ? { ...currentResult.value.profile, spaceColorHex: this.latestThemeColor }
        : currentResult.value.profile
      : null
    const nextCurrentProfile = resolvedCurrentProfile
      ?? this.snapshot.currentProfile
      ?? nextProfiles[0]
      ?? (profilesResult.status === 'rejected' ? createDefaultProfileFallback() : null)
    const nextProfileList = nextProfiles.length > 0
      ? nextProfiles
      : nextCurrentProfile
        ? [nextCurrentProfile]
        : []

    if (currentResult.status === 'rejected' || profilesResult.status === 'rejected') {
      this.host.reportRefreshFallback({
        currentError: currentResult.status === 'rejected' ? currentResult.reason : null,
        profilesError: profilesResult.status === 'rejected' ? profilesResult.reason : null,
        fallbackProfileId: nextCurrentProfile?.id ?? null,
      })
    }

    this.commit({
      ready: true,
      currentProfile: nextCurrentProfile,
      profiles: nextProfileList,
    })
  }

  readonly openProfileWindow = async (profileId: string): Promise<void> => {
    await this.host.openProfileWindow(profileId)
    await this.refreshProfiles()
  }

  readonly switchProfile = async (profileId: string): Promise<void> => {
    await this.host.switchProfile(profileId)
    await this.refreshProfiles()
  }

  readonly createAndOpenProfile = async (
    name?: string,
  ): Promise<BrowserShellProfileRecord | null> => {
    const profile = await this.host.createProfile({ name })
    await this.host.openProfileWindow(profile.id)
    await this.refreshProfiles()
    return profile
  }

  private commit(next: RendererProfilesSnapshot): void {
    if (snapshotsEqual(this.snapshot, next)) return
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }
}

export const rendererProfilesStore = new RendererProfilesStore(
  createWindowRendererProfilesHost(),
)
