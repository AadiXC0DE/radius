/**
 * Consolidated outbound bridge from the host renderer to the active
 * newtab content view. Replaces the per-feature bridges that previously
 * mirrored skills, recent projects, default chat agent, and project
 * attachment individually:
 *
 *   - useNewtabSkillsBridge
 *   - useNewtabDefaultAgentBridge
 *   - useNewtabProjectAttachmentBridge
 *   - recent-projects pushes inside useNewtabAttachProjectSubscription
 *
 * Each of those owned its own load + push + retry + `newtab:ready`
 * resubscribe. The shared lifecycle now lives in
 * {@link usePushSnapshotOnChange} below, and every backing source plugs
 * into one of two consolidated payloads:
 *
 *   - {@link NewtabGlobalSnapshot} — app-wide state (skills,
 *     recentProjects, defaultChatAgent, defaultInferenceProvider). Identical for every mounted
 *     newtab webContents.
 *   - {@link NewtabTabSnapshot} — bound-tab state (projectAttachment).
 *     Fires only when the active newtab's `tabExtras` slice changes.
 *
 * Project-git status keeps its dedicated `project-branches:updated`
 * channel because the branch checkout / commit flow round-trips a
 * `requestId` the snapshot model can't preserve cleanly.
 */

import * as React from 'react'

import type {
  NewtabGlobalSnapshot,
  NewtabTabSnapshot,
} from '@shared/internal-pages/contracts/chat'
import type { DefaultChatAgent, DefaultInferenceProvider } from '@shared/settings/contracts'
import {
  parsePiInferenceProviderId,
  PI_DEFAULT_INFERENCE_PROVIDER_ID,
} from '@shared/pi/inference-providers'
import { applyRuntimeProviderModelsFromSettingsPreferences } from '@renderer/features/chat/runtime/browser-shell-runtime-providers'
import type { BrowserShellTabExtras } from '@renderer/features/tabs/state/tab-extras-store'
import { recentProjectsStore } from '@renderer/features/tabs/state/recent-projects-store'
import { skillsStore } from '@renderer/features/skills/state/skills-store'
import {
  postGlobalSnapshotToNewtabPage,
  postTabSnapshotToNewtabPage,
  type NewtabHostWebContents,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge'
import { subscribeToNewtabReady } from '@renderer/features/tabs/internal-pages/newtab-events'
import type { WebContentsHandle } from '../runtime/tab-manager'

const DEFAULT_AGENT_FALLBACK: DefaultChatAgent = 'Pi'

type DefaultInferenceProviderState = {
  provider: DefaultInferenceProvider
  revision: number
  piRuntimeModelOverrides: Record<string, unknown>
}

/**
 * Retry delays used on mount-like events so the freshly-mounted newtab
 * page picks up the payload even if the contentview bridge is not yet
 * wired. Mount-like events are:
 *
 *   - The bound `activeWebContents` changes (a new newtab tab became
 *     active or replaced the previous one).
 *   - The page announces `newtab:ready` (initial mount or reload).
 *
 * Steady-state payload changes (e.g. a new recent project entered the
 * store) push once with no retries, because the page is already wired
 * by definition.
 */
const PUSH_RETRY_DELAYS_MS = [100, 500, 1_500] as const

/**
 * Schedule the retry triplet around a push for the given (wc, payload)
 * pair. Returns a disposer that cancels every still-pending retry —
 * call it on effect cleanup so a new payload doesn't pile new timers on
 * top of the previous ones.
 */
function scheduleMountRetries<TPayload>(
  wc: NewtabHostWebContents,
  payload: TPayload,
  push: SnapshotPushFn<TPayload>,
): () => void {
  const timeoutIds = PUSH_RETRY_DELAYS_MS.map((delay) =>
    window.setTimeout(() => push(wc, payload), delay),
  )
  return () => {
    for (const id of timeoutIds) window.clearTimeout(id)
  }
}

function isDefaultChatAgent(value: unknown): value is DefaultChatAgent {
  return value === 'Pi'
}

function parseDefaultAgent(value: unknown): DefaultChatAgent {
  return isDefaultChatAgent(value) ? value : DEFAULT_AGENT_FALLBACK
}

/**
 * Reads the `defaultChatAgent` preference and stays subscribed to its
 * updates. Lives here (not in `features/profiles/`) because the only
 * consumer today is the newtab snapshot — colocating keeps the
 * dependency obvious.
 */
function useDefaultChatAgent(): DefaultChatAgent {
  const [agent, setAgent] = React.useState<DefaultChatAgent>(DEFAULT_AGENT_FALLBACK)

  React.useEffect(() => {
    let cancelled = false
    void window.browserShell
      .getSettingsPreferences()
      .then((preferences) => {
        if (cancelled) return
        setAgent(parseDefaultAgent(preferences?.defaultChatAgent))
      })
      .catch(() => {
        if (cancelled) return
        setAgent(DEFAULT_AGENT_FALLBACK)
      })

    const unsubscribe = window.browserShell.onSettingsPreferencesUpdated((preferences) => {
      setAgent(parseDefaultAgent(preferences?.defaultChatAgent))
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return agent
}

function runtimeModelOverridesFromPreferences(
  preferences: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const overrides = preferences?.piRuntimeModelOverrides
  return overrides && typeof overrides === 'object' && !Array.isArray(overrides)
    ? overrides as Record<string, unknown>
    : {}
}

function useDefaultInferenceProvider(): DefaultInferenceProviderState {
  const [state, setState] = React.useState<DefaultInferenceProviderState>({
    provider: PI_DEFAULT_INFERENCE_PROVIDER_ID,
    revision: 0,
    piRuntimeModelOverrides: {},
  })

  React.useEffect(() => {
    let cancelled = false
    const applyPreferences = (preferences: Record<string, unknown> | null | undefined): void => {
      applyRuntimeProviderModelsFromSettingsPreferences(preferences)
      const provider = parsePiInferenceProviderId(preferences?.defaultInferenceProvider)
      setState((prev) => ({
        provider,
        revision: prev.revision + 1,
        piRuntimeModelOverrides: runtimeModelOverridesFromPreferences(preferences),
      }))
    }
    void window.browserShell
      .getSettingsPreferences()
      .then((preferences) => {
        if (cancelled) return
        applyPreferences(preferences)
      })
      .catch(() => {
        if (cancelled) return
        setState((prev) => ({
          provider: PI_DEFAULT_INFERENCE_PROVIDER_ID,
          revision: prev.revision + 1,
          piRuntimeModelOverrides: {},
        }))
      })

    const unsubscribe = window.browserShell.onSettingsPreferencesUpdated((preferences) => {
      applyPreferences(preferences)
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return state
}

type SnapshotPushFn<TPayload> = (wc: NewtabHostWebContents, payload: TPayload) => void

/**
 * Push `payload` to `activeWebContents` on every change. Mount-like
 * transitions (the bound webContents itself changes, or the page
 * announces `newtab:ready`) push immediately AND schedule the retry
 * triplet to cover the contentview's brief post-mount window. Pure
 * payload changes against the same webContents push once with no
 * retries — the page is already wired so the retries would just churn.
 */
function usePushSnapshotOnChange<TPayload>(
  activeWebContents: WebContentsHandle | null,
  payload: TPayload | null,
  push: SnapshotPushFn<TPayload>,
): void {
  const prevWcRef = React.useRef<NewtabHostWebContents | null>(null)
  const latestRef = React.useRef({ activeWebContents, payload })
  latestRef.current = { activeWebContents, payload }

  React.useEffect(() => {
    const wc = activeWebContents as NewtabHostWebContents | null
    if (!wc || payload === null) {
      prevWcRef.current = null
      return
    }
    const isMount = prevWcRef.current !== wc
    prevWcRef.current = wc
    push(wc, payload)
    return isMount ? scheduleMountRetries(wc, payload, push) : undefined
  }, [activeWebContents, payload, push])

  React.useEffect(() => {
    let cancelPendingRetries: (() => void) | null = null
    const unsubscribe = subscribeToNewtabReady(({ browserTabId }) => {
      const latest = latestRef.current
      const wc = latest.activeWebContents as NewtabHostWebContents | null
      if (!wc || wc.id !== browserTabId || latest.payload === null) return
      cancelPendingRetries?.()
      push(wc, latest.payload)
      // `newtab:ready` is a mount-like signal (initial load OR reload)
      // so re-arm the retry triplet. Cancel any in-flight retries from
      // a previous ready event so they don't pile up if ready fires
      // twice in rapid succession (e.g. reload-during-reload).
      cancelPendingRetries = scheduleMountRetries(wc, latest.payload, push)
    })
    return () => {
      cancelPendingRetries?.()
      unsubscribe()
    }
  }, [push])
}

/**
 * Build the app-global snapshot, or return `null` when there's no
 * newtab to push it to. The `useSyncExternalStore` hooks have to fire
 * unconditionally (rules of hooks), but we skip the array-map and
 * object-build work when no newtab is bound so the bridge is inert
 * outside its actual context.
 */
function useGlobalSnapshot(active: boolean): NewtabGlobalSnapshot | null {
  const skillsState = React.useSyncExternalStore(
    skillsStore.subscribe,
    skillsStore.getSnapshot,
    skillsStore.getSnapshot,
  )
  const recentProjects = React.useSyncExternalStore(
    recentProjectsStore.subscribe,
    recentProjectsStore.getSnapshot,
    recentProjectsStore.getSnapshot,
  )
  const defaultChatAgent = useDefaultChatAgent()
  const defaultInferenceProviderState = useDefaultInferenceProvider()

  return React.useMemo<NewtabGlobalSnapshot | null>(
    () => active
      ? {
          skills: [...skillsState.skills],
          recentProjects: recentProjects.map((entry) => ({
            path: entry.path,
            name: entry.name,
            lastOpened: entry.lastOpened,
            ...(entry.kind ? { kind: entry.kind } : {}),
            ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
            ...(entry.sourceProjectPath ? { sourceProjectPath: entry.sourceProjectPath } : {}),
          })),
          defaultChatAgent,
          defaultInferenceProvider: defaultInferenceProviderState.provider,
          piRuntimeModelOverrides: defaultInferenceProviderState.piRuntimeModelOverrides,
        }
      : null,
    [
      active,
      defaultChatAgent,
      defaultInferenceProviderState.piRuntimeModelOverrides,
      defaultInferenceProviderState.provider,
      recentProjects,
      skillsState.skills,
    ],
  )
}

function useTabSnapshot(
  active: boolean,
  activeWebContents: WebContentsHandle | null,
  activeTabExtras: BrowserShellTabExtras | null,
): NewtabTabSnapshot | null {
  const browserTabId = activeWebContents?.id ?? null
  const projectPath = activeTabExtras?.projectPath ?? null
  const projectLabel = activeTabExtras?.projectLabel ?? null
  const workspaceKind = activeTabExtras?.workspaceKind ?? null
  const workspaceId = activeTabExtras?.workspaceId ?? null
  const sourceProjectPath = activeTabExtras?.sourceProjectPath ?? null

  return React.useMemo<NewtabTabSnapshot | null>(
    () => active
      ? {
          browserTabId,
          projectAttachment: {
            projectPath,
            projectLabel,
            workspaceKind,
            workspaceId,
            sourceProjectPath,
          },
        }
      : null,
    [active, browserTabId, projectLabel, projectPath, sourceProjectPath, workspaceId, workspaceKind],
  )
}

export function useNewtabSnapshotBridge(
  activeWebContents: WebContentsHandle | null,
  activeTabExtras: BrowserShellTabExtras | null,
): void {
  const active = activeWebContents !== null
  const globalSnapshot = useGlobalSnapshot(active)
  const tabSnapshot = useTabSnapshot(active, activeWebContents, activeTabExtras)

  usePushSnapshotOnChange(activeWebContents, globalSnapshot, postGlobalSnapshotToNewtabPage)
  usePushSnapshotOnChange(activeWebContents, tabSnapshot, postTabSnapshotToNewtabPage)
}
