import { createRequire } from 'node:module'
import type { PluginOption } from 'vite'

import { readSolBrowserBuildMetadata } from './sol-build-metadata.ts'
import {
  SOL_BROWSER_SENTRY_DSN,
  SOL_BROWSER_SENTRY_PROJECT,
} from '../src/shared/observability/sentry-config.ts'

const require = createRequire(import.meta.url)

export {
  SOL_BROWSER_SENTRY_DSN,
  SOL_BROWSER_SENTRY_PROJECT,
} from '../src/shared/observability/sentry-config.ts'

export function readPackageVersion(packageMetadata: Record<string, unknown>): string {
  const version = packageMetadata.version
  return typeof version === 'string' && version.trim() ? version.trim() : '0.0.0'
}

export function readSentrySourceMapsEnabled(): boolean {
  return Boolean(process.env.SENTRY_AUTH_TOKEN)
}

export function buildRendererSentryDefines(
  packageMetadata: Record<string, unknown>,
): Record<string, string> {
  const metadata = readSolBrowserBuildMetadata(packageMetadata, { isPackaged: false })

  return {
    __SOL_BROWSER_VERSION__: JSON.stringify(readPackageVersion(packageMetadata)),
    __SOL_BROWSER_SENTRY_DSN__: JSON.stringify(
      process.env.SOL_BROWSER_SENTRY_DSN ?? process.env.SENTRY_DSN ?? SOL_BROWSER_SENTRY_DSN,
    ),
    __SOL_BROWSER_SENTRY_ENABLE_DEV__: JSON.stringify(process.env.SOL_BROWSER_SENTRY_ENABLE_DEV === '1'),
    __SOL_BROWSER_RELEASE_LANE__: JSON.stringify(metadata.releaseLane),
    __SOL_BROWSER_RELEASE_CHANNEL__: JSON.stringify(metadata.releaseChannel),
    __SOL_BROWSER_UPDATE_CHECKS_ENABLED__: JSON.stringify(metadata.updateChecksEnabled),
  }
}

export function buildMainSentryDefines(): Record<string, string> {
  return {
    'process.env.SOL_BROWSER_SENTRY_DSN': JSON.stringify(process.env.SOL_BROWSER_SENTRY_DSN ?? SOL_BROWSER_SENTRY_DSN),
    'process.env.SENTRY_DSN': JSON.stringify(process.env.SENTRY_DSN ?? ''),
    'process.env.SOL_BROWSER_SENTRY_ENABLE_DEV': JSON.stringify(process.env.SOL_BROWSER_SENTRY_ENABLE_DEV ?? ''),
  }
}

export function createSentrySourceMapPlugin(packageVersion: string): PluginOption | null {
  if (!process.env.SENTRY_AUTH_TOKEN) return null

  const { sentryVitePlugin } = require('@sentry/vite-plugin') as {
    sentryVitePlugin: (options: Record<string, unknown>) => PluginOption
  }

  return sentryVitePlugin({
    org: process.env.SENTRY_ORG ?? 'example-sentry-org',
    project: process.env.SOL_BROWSER_SENTRY_PROJECT ?? SOL_BROWSER_SENTRY_PROJECT,
    authToken: process.env.SENTRY_AUTH_TOKEN,
    release: {
      name: `solbrowser@${packageVersion}`,
    },
    sourcemaps: {
      filesToDeleteAfterUpload: ['./**/*.map'],
    },
  })
}
