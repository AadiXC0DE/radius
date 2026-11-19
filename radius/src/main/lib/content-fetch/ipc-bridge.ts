/**
 * Main-side bridge that turns `setRendererTransport`'s callable shape
 * into the `webContents.send → ipcMain.once` round-trip pattern Electron
 * uses for renderer ↔ main IPC.
 *
 * The chosen renderer is the focused window's WebContents (a sane
 * default — the conversation lives in the same window the chat panel
 * renders in). Tests pass `setRendererTransport` directly so this
 * bridge is only loaded in the production main bundle.
 */

import { BrowserWindow, ipcMain, type WebContents } from 'electron'
import {
  CONTENT_FETCH_EXTRACT_CHANNEL,
  CONTENT_FETCH_PREFETCH_HINT_CHANNEL,
  CONTENT_FETCH_SOURCES_GET_CHANNEL,
  type ExtractRequest,
  type ExtractResponse,
  type PrefetchHintPayload,
  type SourcesGetRequest,
  type SourcesGetResponse,
} from '../../../shared/content-fetch/tab-attachment-contracts.ts'
import { fetchTabAttachment, setRendererTransport } from './content-fetch-controller.ts'
import { tabContextDebugLog } from './debug-log.ts'
import { getContentPrefetcher } from './content-prefetcher.ts'
import { snapshotSources } from './conversation-sources-registry.ts'
import { browserShellWindowForWindow } from '../browser-shell-windows'

const DEFAULT_TIMEOUT_MS = 20_000

function responseChannel(requestId: string): string {
  return `${CONTENT_FETCH_EXTRACT_CHANNEL}:reply:${requestId}`
}

function pickRendererWebContents(): WebContents | null {
  const focused = BrowserWindow.getFocusedWindow()
  for (const candidate of [focused, ...BrowserWindow.getAllWindows()]) {
    // A presentation host has an empty renderer; auxiliary windows may not
    // install the extraction listener either. Resolve a live shell runtime
    // in BOTH focused and background dispatch paths.
    const runtime = browserShellWindowForWindow(candidate)
    if (runtime && !runtime.isDestroyed() && !runtime.webContents.isDestroyed()) return runtime.webContents
  }
  return null
}

let installed = false

export function installContentFetchIpcBridge(): () => void {
  if (installed) return () => undefined
  installed = true

  setRendererTransport(async (request: ExtractRequest): Promise<ExtractResponse> => {
    const wc = pickRendererWebContents()
    if (!wc) {
      return {
        ok: false,
        requestId: request.requestId,
        tabId: request.tabId,
        code: 'tabClosedDuringFetch',
        message: 'No renderer WebContents available to dispatch extract request',
      }
    }
    const channel = responseChannel(request.requestId)
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS

    return await new Promise<ExtractResponse>((resolve) => {
      let settled = false
      const onReply = (_event: Electron.IpcMainEvent, response: ExtractResponse): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        ipcMain.removeListener(channel, onReply)
        tabContextDebugLog('[CF][bridge] reply', request.requestId, response.ok)
        resolve(response)
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        ipcMain.removeListener(channel, onReply)
        tabContextDebugLog('[CF][bridge] timeout', request.requestId)
        resolve({
          ok: false,
          requestId: request.requestId,
          tabId: request.tabId,
          code: 'extractorTimeout',
          message: `Content-fetch bridge timed out after ${timeoutMs}ms`,
        })
      }, timeoutMs)
      ipcMain.on(channel, onReply)
      try {
        wc.send(CONTENT_FETCH_EXTRACT_CHANNEL, request)
      } catch (err) {
        clearTimeout(timer)
        settled = true
        ipcMain.removeListener(channel, onReply)
        resolve({
          ok: false,
          requestId: request.requestId,
          tabId: request.tabId,
          code: 'extractorThrew',
          message: err instanceof Error ? err.message : String(err),
        })
      }
    })
  })

  // Drain renderer prefetch hints into the prefetcher queue. Each hint
  // schedules a low-priority `fetchTabAttachment` so the cache is warm
  // by the time the user actually attaches the tab to a chat.
  const prefetcher = getContentPrefetcher()
  const onHint = (_event: Electron.IpcMainEvent, payload: PrefetchHintPayload): void => {
    if (!payload || typeof payload.url !== 'string' || !payload.url) return
    void prefetcher
      .enqueue({
        url: payload.url,
        partition: payload.partition ?? 'default',
        reason: payload.reason ?? 'manual',
        priority: 'speculative',
        dispatch: async () => {
          await fetchTabAttachment(
            {
              kind: 'browser-tab',
              tabId: payload.tabId,
              tabIds: [payload.tabId],
              url: payload.url,
              partition: payload.partition,
            },
            {
              source: 'prefetcher',
              callSource: 'prefetch',
              partition: payload.partition,
            },
          )
        },
      })
      .catch((err) => tabContextDebugLog('[PREFETCH] dispatch threw', err instanceof Error ? err.message : String(err)))
  }
  ipcMain.on(CONTENT_FETCH_PREFETCH_HINT_CHANNEL, onHint)

  // Sources snapshot — renderer asks for citation sources tied to a
  // conversation id so the chat surface can hydrate `[src:N]` chips.
  const onSourcesGet = (
    _event: Electron.IpcMainInvokeEvent,
    request: SourcesGetRequest,
  ): SourcesGetResponse => {
    const sources = snapshotSources(request.conversationId)
    return {
      conversationId: request.conversationId,
      sources: sources.map((s) => ({
        sourceId: s.sourceId,
        title: s.title,
        canonicalUrl: s.canonicalUrl,
        favicon: s.favicon,
        snippet: s.snippet,
      })),
    }
  }
  ipcMain.handle(CONTENT_FETCH_SOURCES_GET_CHANNEL, onSourcesGet)

  return () => {
    ipcMain.removeListener(CONTENT_FETCH_PREFETCH_HINT_CHANNEL, onHint)
    ipcMain.removeHandler(CONTENT_FETCH_SOURCES_GET_CHANNEL)
    setRendererTransport(null)
    installed = false
  }
}
