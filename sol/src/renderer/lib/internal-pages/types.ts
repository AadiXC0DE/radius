// Mirror of `ContentViewInternalPageInfo` from electron's npm/contentview-element.d.ts.
// Kept local so internal-page bundles do not have to depend on the contentview
// host typings.
export interface ContentViewInternalPageInfo {
  scheme: string
  url: string
  path: string
  pattern: string
  params: Record<string, string>
  query: Record<string, string>
  allowedEmbedderChannels: string[]
  allowedPageChannels: string[]
}

// Shape of `window.contentViewPage`, the bridge that
// `session.contentViewPages.registerPage(...)` injects into every internal page
// before user scripts run. See `lib/browser/api/content-view-pages.ts` in the
// Electron fork for the source of truth.
export interface ContentViewPageBridge {
  readonly info: ContentViewInternalPageInfo
  postMessage(channel: string, payload?: unknown): void
  onMessage(channel: string, listener: (payload: unknown) => void): () => void
  offMessage(channel: string, listener: (payload: unknown) => void): void
}

declare global {
  interface Window {
    contentViewPage?: ContentViewPageBridge
  }
}

export {}
