import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  app,
  session,
  type Session,
} from 'electron'

import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import {
  parseSolWebUiResourceBundleManifest,
  resolveSolWebUiResourceBundlesPathFromAppPath,
  type SolWebUiResourceBundleManifest,
} from '@shared/sol-webui-resource-bundles'

type SolWebUiContentViewPagesApi = {
  registerResourceBundleManifest: (
    manifest: SolWebUiResourceBundleManifest,
    options: { baseDirectory: string },
  ) => Promise<{
    scheme: string
    bundleCount: number
    patternCount: number
  }>
}

type SolWebUiResourceBundleSession = Session & {
  contentViewPages?: SolWebUiContentViewPagesApi
}

export interface SolWebUiResourceBundleRegistrationResult {
  profileId: string
  path: string
  scheme: string
  bundleCount: number
  patternCount: number
}

interface RegisterSolWebUiResourceBundleOptions {
  resourcesPath?: string
  sessionFactory?: (partition: string) => SolWebUiResourceBundleSession
  log?: Pick<Console, 'info'>
}

const SOL_WEBUI_RESOURCE_BUNDLES_MANIFEST_FILE = 'manifest.json'
const registrationPromises = new WeakMap<
  SolWebUiResourceBundleSession,
  Promise<SolWebUiResourceBundleRegistrationResult>
>()

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function resolveSolWebUiResourceBundlesPath(appPath = app.getAppPath()): string {
  return resolveSolWebUiResourceBundlesPathFromAppPath(appPath)
}

function readSolWebUiResourceBundleManifest(
  resourcesPath: string,
): SolWebUiResourceBundleManifest {
  const manifestPath = resolve(resourcesPath, SOL_WEBUI_RESOURCE_BUNDLES_MANIFEST_FILE)
  if (!existsSync(manifestPath)) {
    throw new Error(
      `built-in Radius WebUI resource bundle manifest is missing at ${manifestPath}; run \`pnpm build:sol-webui-resources\``,
    )
  }

  const manifest = parseSolWebUiResourceBundleManifest(
    JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown,
  )
  if (!manifest) {
    throw new Error(`built-in Radius WebUI resource bundle manifest is invalid at ${manifestPath}`)
  }
  return manifest
}

async function registerSolWebUiResourceBundles(
  profile: BrowserShellProfileRecord,
  browserSession: SolWebUiResourceBundleSession,
  resourcesPath: string,
): Promise<SolWebUiResourceBundleRegistrationResult> {
  const contentViewPages = browserSession.contentViewPages
  if (!contentViewPages || typeof contentViewPages.registerResourceBundleManifest !== 'function') {
    throw new Error(
      'session.contentViewPages.registerResourceBundleManifest is unavailable; Radius WebUI resource bundles require the Radius Electron fork',
    )
  }

  const manifest = readSolWebUiResourceBundleManifest(resourcesPath)

  for (const bundle of manifest.bundles) {
    const directory = resolve(resourcesPath, bundle.directory)
    if (!existsSync(resolve(directory, 'index.html'))) {
      throw new Error(`Radius WebUI resource bundle "${bundle.name}" is missing ${resolve(directory, 'index.html')}`)
    }
  }

  const registration = await contentViewPages.registerResourceBundleManifest(manifest, {
    baseDirectory: resourcesPath,
  })

  return {
    profileId: profile.id,
    path: resourcesPath,
    scheme: registration.scheme,
    bundleCount: registration.bundleCount,
    patternCount: registration.patternCount,
  }
}

export async function registerSolWebUiResourceBundlesForProfile(
  profile: BrowserShellProfileRecord,
  options: RegisterSolWebUiResourceBundleOptions = {},
): Promise<SolWebUiResourceBundleRegistrationResult> {
  const resourcesPath = resolve(options.resourcesPath ?? resolveSolWebUiResourceBundlesPath())
  const browserSession = options.sessionFactory?.(profile.partition) ??
    (session.fromPartition(profile.partition) as SolWebUiResourceBundleSession)

  const existingPromise = registrationPromises.get(browserSession)
  if (existingPromise) return existingPromise

  const promise = registerSolWebUiResourceBundles(profile, browserSession, resourcesPath)
  registrationPromises.set(browserSession, promise)

  try {
    const result = await promise
    const log = options.log ?? console
    log.info('[browser-shell:sol-webui-resources] registered built-in resources', {
      profileId: result.profileId,
      path: result.path,
      scheme: result.scheme,
      bundleCount: result.bundleCount,
      patternCount: result.patternCount,
    })
    return result
  } catch (error) {
    registrationPromises.delete(browserSession)
    throw new Error(`failed to register Radius WebUI resource bundles: ${errorMessage(error)}`)
  }
}

export async function registerSolWebUiResourceBundlesForProfiles(
  profiles: readonly BrowserShellProfileRecord[],
  options: RegisterSolWebUiResourceBundleOptions = {},
): Promise<SolWebUiResourceBundleRegistrationResult[]> {
  const results: SolWebUiResourceBundleRegistrationResult[] = []
  for (const profile of profiles) {
    results.push(await registerSolWebUiResourceBundlesForProfile(profile, options))
  }
  return results
}
