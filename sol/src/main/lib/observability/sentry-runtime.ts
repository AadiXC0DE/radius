import * as Sentry from '@sentry/electron/main'
import { IPCMode } from '@sentry/electron/main'
import { app, session, type Session } from 'electron'

import {
  buildSolBrowserSentryRelease,
  buildSolBrowserSentryTags,
  getSolBrowserSentryEnvironment,
  readSolBrowserSentryDsn,
  shouldEnableSolBrowserSentry,
  SOL_BROWSER_SENTRY_DSN,
  SOL_BROWSER_SENTRY_IGNORE_ERRORS_MAIN,
} from '@shared/observability/sentry-config'
import { getSolBrowserBuildMetadata } from '@main/lib/build-metadata'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'

let initialized = false
let enabled = false

// IMPORTANT: `@sentry/electron` reads `getSessions` once per integration
// during init time (see sol/node_modules/@sentry/electron/main/ipc.js — the
// protocol registration loop iterates `options.getSessions()` exactly once
// during `setupIpc`). Profiles created AFTER Sentry init therefore won't
// have the Sentry IPC protocol / preload / header-injection wired into
// their partitioned session. Profile-window crash reports still surface
// because the parent main process catches them, but renderer-side telemetry
// emitted from a session created post-init may miss enriched headers.
//
// Follow-up: when a new profile partition is added at runtime
// (`profile-registry.onProfileAdded`), re-invoke the relevant Sentry init
// helpers for that session, or call `app.whenReady` → restart. For now we
// accept the limitation: the default partition (the only one used during
// most of the app lifetime) is always covered, and any other profile is
// usually opened from the menu after Sentry init completes anyway.
export function getSolBrowserSentrySessions(): Session[] {
  const sessions = new Set<Session>()
  sessions.add(session.defaultSession)

  for (const profile of getProfileRegistry().listProfiles()) {
    if (profile.partition) {
      sessions.add(session.fromPartition(profile.partition))
    }
  }

  return Array.from(sessions)
}

export function initSentryMain(): void {
  if (initialized) return

  const metadata = getSolBrowserBuildMetadata()
  const dsn = readSolBrowserSentryDsn(
    process.env.SOL_BROWSER_SENTRY_DSN,
    process.env.SENTRY_DSN || SOL_BROWSER_SENTRY_DSN,
  )
  const forceEnableInDev = process.env.SOL_BROWSER_SENTRY_ENABLE_DEV === '1'
  enabled = shouldEnableSolBrowserSentry({
    dsn,
    forceEnableInDev,
    isPackaged: app.isPackaged,
  })

  if (!enabled) {
    initialized = true
    return
  }

  try {
    Sentry.init({
      dsn,
      environment: getSolBrowserSentryEnvironment(metadata, app.isPackaged),
      release: buildSolBrowserSentryRelease(app.getVersion()),
      tracesSampleRate: app.isPackaged ? 0.3 : 1.0,
      profilesSampleRate: app.isPackaged ? 0 : 1.0,
      enableLogs: true,
      ipcMode: IPCMode.Both,
      integrations: (integrations) => [
        ...integrations.filter((integration) => integration.name !== 'PreloadInjection'),
        Sentry.startupTracingIntegration(),
      ],
      getSessions: getSolBrowserSentrySessions,
      transportOptions: {
        maxAgeDays: 30,
        maxQueueSize: 50,
        flushAtStartup: true,
      },
      ignoreErrors: [...SOL_BROWSER_SENTRY_IGNORE_ERRORS_MAIN],
    })
    Sentry.setTags(buildSolBrowserSentryTags(metadata))
    initialized = true
  } catch (error) {
    console.warn('[sol:sentry-runtime] Failed to initialize:', error)
    initialized = true
    enabled = false
  }
}

export function isSentryMainEnabled(): boolean {
  return enabled
}

// Single gated entry point to the Sentry SDK from the main process. All
// observability adapters should call `withSentryMain` rather than reading
// the SDK directly, so the enabled-check is consolidated and any future
// instrumentation gating (e.g. per-feature kill switches) can be added in
// one place.
export function withSentryMain<T>(fn: (sentry: typeof Sentry) => T): T | undefined {
  if (!enabled) return undefined
  return fn(Sentry)
}

// Type-only re-export so adapters can reference SDK types without taking a
// runtime dependency on the SDK at module-load time.
export type SentryMainSdk = typeof Sentry
