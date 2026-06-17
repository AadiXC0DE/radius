import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  app,
  session,
  type Extension,
  type Session,
} from 'electron'

import {
  SOL_CORE_EXTENSION_ID,
  buildSolExtensionSurfaceUrl,
  parseSolExtensionSurfaceManifest,
  type BuildSolExtensionSurfaceUrlOptions,
  type SolExtensionSurfaceManifest,
} from '@shared/extensions/sol-core-surface-registry'
import {
  resolveSolCoreExtensionPathFromAppPath,
} from '@shared/extensions/sol-core-extension-paths'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { profileAllowsExtensionAccess } from '@shared/profiles/extension-access'

type SolCoreExtensionSession = Session & {
  extensions?: {
    getAllExtensions?: () => Extension[]
    loadExtension?: (
      extensionPath: string,
      options?: { allowFileAccess?: boolean; allowTemporarySession?: boolean },
    ) => Promise<Extension>
  }
  getPreloadScripts?: () => Array<{ id: string }>
  registerPreloadScript?: (script: {
    id?: string
    type: 'frame' | 'service-worker'
    code: string
    allowedSchemes?: string[]
  }) => string
}

export type SolCoreExtensionLoadStatus =
  | 'loaded'
  | 'already-loaded'
  | 'skipped'
  | 'failed'

export interface SolCoreExtensionLoadResult {
  profileId: string
  path: string
  status: SolCoreExtensionLoadStatus
  extensionId?: string
  extensionName?: string
  error?: string
}

interface LoadSolCoreExtensionOptions {
  extensionPath?: string
  sessionFactory?: (partition: string) => SolCoreExtensionSession
  log?: Pick<Console, 'info' | 'warn'>
}

const SOL_CORE_EXTENSION_SURFACES_FILE = 'sol.json'
const SOL_CORE_EXTENSION_BRIDGE_PRELOAD_ID = 'sol-core-extension-contentview-bridge'
const loadPromises = new WeakMap<SolCoreExtensionSession, Promise<SolCoreExtensionLoadResult>>()
const bridgePreloadSessions = new WeakSet<SolCoreExtensionSession>()

const SOL_CORE_EXTENSION_BRIDGE_PRELOAD_SOURCE = `(() => {
  'use strict';
  const SOL_CORE_EXTENSION_HOST = '${SOL_CORE_EXTENSION_ID}';
  const CHANNEL = '__electron_contentview_internal_page__';
  const META_NAME = 'electron-contentview-page-config';
  const TO_HOST_EVENT = '__electron_contentview_internal_page_to_host__';
  const TO_HOST_ATTRIBUTE = 'data-electron-contentview-page-message';
  try {
    if (
      window.location.protocol !== 'chrome-extension:' ||
      window.location.hostname !== SOL_CORE_EXTENSION_HOST
    ) {
      return;
    }
  } catch (_) {
    return;
  }
  const hostBridgeRef = (typeof globalThis !== 'undefined' && globalThis.hostBridge)
    ? globalThis.hostBridge
    : (typeof hostBridge !== 'undefined' ? hostBridge : null);
  function getIpcRenderer() {
    try {
      if (typeof require !== 'function') return null;
      const electron = require('electron');
      return electron && electron.ipcRenderer ? electron.ipcRenderer : null;
    } catch (_) {
      return null;
    }
  }
  const ipcRendererRef = getIpcRenderer();
  if (
    (!hostBridgeRef || typeof hostBridgeRef.send !== 'function') &&
    (!ipcRendererRef || typeof ipcRendererRef.sendToHost !== 'function')
  ) {
    return;
  }
  let cachedPageInfo = null;
  let sentReady = false;
  let lastPageMessageSequence = null;
  function readPageInfo() {
    const meta = document.querySelector('meta[name="' + META_NAME + '"]');
    const raw = meta && meta.getAttribute('content');
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }
  function getPageInfo() {
    if (!cachedPageInfo) cachedPageInfo = readPageInfo();
    return cachedPageInfo;
  }
  function emitToHost(payload) {
    if (hostBridgeRef && typeof hostBridgeRef.send === 'function') {
      hostBridgeRef.send(CHANNEL, payload);
      return;
    }
    ipcRendererRef.sendToHost(CHANNEL, payload);
  }
  function maybeEmitReady() {
    if (sentReady) return;
    const page = getPageInfo();
    if (!page) return;
    sentReady = true;
    emitToHost({ kind: 'ready', page });
  }
  function emitPageMessage(data) {
    if (!data || data.__contentViewInternalPageEvent !== TO_HOST_EVENT) return;
    if (data.sequence && data.sequence === lastPageMessageSequence) return;
    if (data.sequence) lastPageMessageSequence = data.sequence;
    const page = getPageInfo();
    if (!page) return;
    const channel = typeof data.channel === 'string' ? data.channel : '';
    if (!channel || page.allowedPageChannels.indexOf(channel) === -1) return;
    emitToHost({ kind: 'message', channel, args: data.payload, page });
  }
  function readAttributeMessage() {
    const root = document.documentElement;
    if (!root || !root.getAttribute) return;
    const raw = root.getAttribute(TO_HOST_ATTRIBUTE);
    if (!raw) return;
    try {
      emitPageMessage(JSON.parse(raw));
    } catch (_) {}
  }
  window.addEventListener('message', (event) => {
    if (event.source && event.source !== window) {
      try {
        if (event.origin !== window.location.origin) return;
      } catch (_) {
        return;
      }
    }
    emitPageMessage(event.data);
  });
  window.addEventListener(TO_HOST_EVENT, (event) => {
    emitPageMessage(event && event.detail);
  });
  if (typeof MutationObserver === 'function') {
    const installObserver = () => {
      if (!document.documentElement) return;
      const observer = new MutationObserver(() => readAttributeMessage());
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: [TO_HOST_ATTRIBUTE],
      });
      readAttributeMessage();
    };
    if (document.documentElement) {
      installObserver();
    } else {
      document.addEventListener('DOMContentLoaded', installObserver, { once: true });
    }
  }
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', maybeEmitReady, { once: true });
  } else {
    maybeEmitReady();
  }
})();`

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function resolveSolCoreExtensionPath(appPath = app.getAppPath()): string {
  return resolveSolCoreExtensionPathFromAppPath(appPath)
}

export function readSolCoreExtensionSurfaceManifest(
  extensionPath = resolveSolCoreExtensionPath(),
): SolExtensionSurfaceManifest | null {
  try {
    const raw = readFileSync(resolve(extensionPath, SOL_CORE_EXTENSION_SURFACES_FILE), 'utf8')
    return parseSolExtensionSurfaceManifest(JSON.parse(raw))
  } catch {
    return null
  }
}

export function resolveSolCoreExtensionSurfaceUrl(
  extensionId: string,
  surfaceName: string,
  options: BuildSolExtensionSurfaceUrlOptions = {},
  extensionPath = resolveSolCoreExtensionPath(),
): string | null {
  const manifest = readSolCoreExtensionSurfaceManifest(extensionPath)
  if (!manifest) return null
  return buildSolExtensionSurfaceUrl(extensionId, manifest, surfaceName, options)
}

function registerSolCoreExtensionContentViewBridge(
  browserSession: SolCoreExtensionSession,
): void {
  if (bridgePreloadSessions.has(browserSession)) return
  if (typeof browserSession.registerPreloadScript !== 'function') return

  const existing = browserSession.getPreloadScripts?.().some((script) =>
    script.id === SOL_CORE_EXTENSION_BRIDGE_PRELOAD_ID
  )
  if (!existing) {
    browserSession.registerPreloadScript({
      id: SOL_CORE_EXTENSION_BRIDGE_PRELOAD_ID,
      type: 'frame',
      code: SOL_CORE_EXTENSION_BRIDGE_PRELOAD_SOURCE,
      allowedSchemes: ['chrome-extension'],
    })
  }
  bridgePreloadSessions.add(browserSession)
}

function serializeResult(
  profileId: string,
  path: string,
  status: SolCoreExtensionLoadStatus,
  extension?: Extension,
  error?: unknown,
): SolCoreExtensionLoadResult {
  return {
    profileId,
    path,
    status,
    ...(extension?.id ? { extensionId: extension.id } : {}),
    ...(extension?.name ? { extensionName: extension.name } : {}),
    ...(error ? { error: errorMessage(error) } : {}),
  }
}

function findLoadedSolCoreExtension(
  extensions: SolCoreExtensionSession['extensions'],
  extensionPath: string,
): Extension | null {
  const allExtensions = extensions?.getAllExtensions?.() ?? []
  return allExtensions.find((extension) =>
    extension.id === SOL_CORE_EXTENSION_ID ||
    resolve(extension.path) === extensionPath,
  ) ?? null
}

async function loadSolCoreExtension(
  profile: BrowserShellProfileRecord,
  browserSession: SolCoreExtensionSession,
  extensionPath: string,
): Promise<SolCoreExtensionLoadResult> {
  if (!profileAllowsExtensionAccess(profile)) {
    return serializeResult(profile.id, extensionPath, 'skipped')
  }

  if (!existsSync(extensionPath)) {
    return serializeResult(
      profile.id,
      extensionPath,
      'failed',
      undefined,
      'built-in Sol core extension is missing; run `pnpm build:sol-core-extension`',
    )
  }

  const extensions = browserSession.extensions
  if (!extensions?.loadExtension) {
    return serializeResult(
      profile.id,
      extensionPath,
      'failed',
      undefined,
      'session.extensions.loadExtension is unavailable',
    )
  }

  registerSolCoreExtensionContentViewBridge(browserSession)

  const existing = findLoadedSolCoreExtension(extensions, extensionPath)
  if (existing) {
    return serializeResult(profile.id, extensionPath, 'already-loaded', existing)
  }

  try {
    const extension = await extensions.loadExtension(extensionPath, {
      allowFileAccess: true,
      allowTemporarySession: true,
    })
    return serializeResult(profile.id, extensionPath, 'loaded', extension)
  } catch (error) {
    return serializeResult(profile.id, extensionPath, 'failed', undefined, error)
  }
}

export async function loadSolCoreExtensionForProfile(
  profile: BrowserShellProfileRecord,
  options: LoadSolCoreExtensionOptions = {},
): Promise<SolCoreExtensionLoadResult> {
  const extensionPath = resolve(options.extensionPath ?? resolveSolCoreExtensionPath())
  const browserSession = options.sessionFactory?.(profile.partition) ??
    (session.fromPartition(profile.partition) as SolCoreExtensionSession)

  const existingPromise = loadPromises.get(browserSession)
  if (existingPromise) return existingPromise

  const promise = loadSolCoreExtension(profile, browserSession, extensionPath)
  loadPromises.set(browserSession, promise)
  const result = await promise
  if (result.status === 'failed' || result.status === 'skipped') {
    loadPromises.delete(browserSession)
  }
  const log = options.log ?? console
  if (result.status === 'loaded' || result.status === 'already-loaded') {
    log.info('[browser-shell:sol-core-extension] loaded built-in extension', {
      profileId: result.profileId,
      path: result.path,
      extensionId: result.extensionId,
      extensionName: result.extensionName,
      status: result.status,
    })
  } else if (result.status === 'failed') {
    log.warn('[browser-shell:sol-core-extension] failed to load built-in extension', {
      profileId: result.profileId,
      path: result.path,
      error: result.error,
    })
  }
  return result
}

export async function loadSolCoreExtensionForProfiles(
  profiles: readonly BrowserShellProfileRecord[],
  options: LoadSolCoreExtensionOptions = {},
): Promise<SolCoreExtensionLoadResult[]> {
  const results: SolCoreExtensionLoadResult[] = []
  for (const profile of profiles) {
    results.push(await loadSolCoreExtensionForProfile(profile, options))
  }
  return results
}
