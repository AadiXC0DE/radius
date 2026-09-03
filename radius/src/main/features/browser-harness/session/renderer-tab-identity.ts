import type { WebContents } from 'electron'

export type BrowserHarnessRendererTabIdentity = {
  tabId: string
  browserTabId: string
  favicon?: string
}

const identityByWebContents = new WeakMap<WebContents, BrowserHarnessRendererTabIdentity>()

export function setBrowserHarnessRendererTabIdentity(
  webContents: WebContents,
  identity: BrowserHarnessRendererTabIdentity | null,
): void {
  if (identity) identityByWebContents.set(webContents, identity)
  else identityByWebContents.delete(webContents)
}

export function getBrowserHarnessRendererTabIdentity(
  webContents: WebContents,
): BrowserHarnessRendererTabIdentity | null {
  return identityByWebContents.get(webContents) ?? null
}
