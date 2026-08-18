import { useCallback, useEffect, useMemo, useState } from 'react'

import type { PwaServiceWorkerCapability } from '@shared/pwa/contracts'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'

type InstalledWebAppRecord = {
  appId: string
  backgroundColor?: string
  manifestId?: string
  name?: string
  scope?: string
  startUrl?: string
  themeColor?: string
}

type PwaInstallabilityResult = {
  installable?: boolean
  manifest?: Partial<InstalledWebAppRecord>
  reason?: string
  serviceWorker?: PwaServiceWorkerCapability
}

type PwaCapableWebContents = WebContentsHandle & {
  pwa?: {
    findLaunchTarget?: (url: string) => Promise<InstalledWebAppRecord | null>
    getInstallability?: () => Promise<PwaInstallabilityResult>
    install?: () => Promise<InstalledWebAppRecord>
  }
  pwaFindLaunchTarget?: (url: string) => Promise<InstalledWebAppRecord | null>
  pwaGetInstallability?: () => Promise<PwaInstallabilityResult>
  pwaInstallCurrentPage?: () => Promise<InstalledWebAppRecord>
}

type PwaBridge = {
  findLaunchTarget?: (url: string) => Promise<InstalledWebAppRecord | null>
  getInstallability: () => Promise<PwaInstallabilityResult>
  installCurrentPage: () => Promise<InstalledWebAppRecord>
}

export type PwaInstallAffordance = {
  appName: string
  available: boolean
  checking: boolean
  install: () => Promise<void>
  installing: boolean
}

function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function appWindowRequest(app: InstalledWebAppRecord, fallbackUrl: string) {
  return {
    appId: app.appId,
    backgroundColor: app.backgroundColor,
    manifestId: app.manifestId,
    name: app.name,
    scope: app.scope,
    themeColor: app.themeColor,
    url: app.startUrl || fallbackUrl,
  }
}

function getPwaBridge(webContents: PwaCapableWebContents | null): PwaBridge | null {
  const getInstallability = webContents?.pwaGetInstallability
    ? webContents.pwaGetInstallability.bind(webContents)
    : webContents?.pwa?.getInstallability?.bind(webContents.pwa)
  const installCurrentPage = webContents?.pwaInstallCurrentPage
    ? webContents.pwaInstallCurrentPage.bind(webContents)
    : webContents?.pwa?.install?.bind(webContents.pwa)
  if (!getInstallability || !installCurrentPage) return null
  return {
    findLaunchTarget: webContents?.pwaFindLaunchTarget
      ? webContents.pwaFindLaunchTarget.bind(webContents)
      : webContents?.pwa?.findLaunchTarget?.bind(webContents.pwa),
    getInstallability,
    installCurrentPage,
  }
}

export function usePwaInstallAffordance(
  webContents: WebContentsHandle | null,
  options: { enabled?: boolean; loading?: boolean; url: string },
): PwaInstallAffordance {
  const [installability, setInstallability] = useState<PwaInstallabilityResult | null>(null)
  const [checking, setChecking] = useState(false)
  const [installing, setInstalling] = useState(false)
  const url = options.url.trim()
  const pwa = webContents as PwaCapableWebContents | null
  const pwaBridge = useMemo(() => getPwaBridge(pwa), [pwa])
  const enabled = options.enabled !== false

  useEffect(() => {
    let cancelled = false

    async function checkInstallability() {
      setInstallability(null)
      if (
        !enabled ||
        options.loading ||
        !url ||
        !isHttpUrl(url) ||
        !pwaBridge
      ) {
        setChecking(false)
        return
      }

      setChecking(true)
      try {
        const existing = await pwaBridge.findLaunchTarget?.(url)
        if (cancelled) return
        if (existing) {
          setInstallability(null)
          return
        }

        const result = await pwaBridge.getInstallability()
        if (cancelled) return
        setInstallability(result?.installable ? result : null)
      } catch (error) {
        if (!cancelled) {
          console.warn('[browser-shell] PWA installability check failed', error)
          setInstallability(null)
        }
      } finally {
        if (!cancelled) setChecking(false)
      }
    }

    void checkInstallability()
    return () => {
      cancelled = true
    }
  }, [enabled, options.loading, pwaBridge, url])

  const appName = useMemo(() => {
    const name = installability?.manifest?.name
    return typeof name === 'string' && name.trim() ? name.trim() : 'App'
  }, [installability])

  const install = useCallback(async () => {
    if (!installability?.installable || !pwaBridge) return
    const manifest = installability.manifest ?? {}
    const decision = await window.browserShell.confirmInstallPwa({
      manifestId: manifest.manifestId,
      name: manifest.name,
      scope: manifest.scope,
      serviceWorker: installability.serviceWorker,
      startUrl: manifest.startUrl,
      url: manifest.startUrl || url,
    })
    if (!decision.install) return

    setInstalling(true)
    try {
      const installed = await pwaBridge.installCurrentPage()
      setInstallability(null)
      if (decision.openAfterInstall) {
        await window.browserShell.openPwaAppWindow(
          appWindowRequest(installed, manifest.startUrl || url),
        )
      }
    } catch (error) {
      console.warn('[browser-shell] PWA install failed', error)
    } finally {
      setInstalling(false)
    }
  }, [installability, pwaBridge, url])

  return {
    appName,
    available: Boolean(installability?.installable),
    checking,
    install,
    installing,
  }
}
