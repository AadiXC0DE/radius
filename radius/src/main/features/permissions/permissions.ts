// Browser-shell main-process glue for the native permission popover.
//
// Wires `browser-shell:permissions:show` IPC from the renderer through to
// the macOS NSPopover bridge in `native-permission-popover-bridge.ts`.
// The native popover is anchored to the indicator-icon rect supplied by
// the renderer; the user's button click flows back as the IPC return
// value, which the renderer translates into a `cv.permissions` `respond()`
// call. See CONTENTVIEW-EMBEDDER-PROMPTS.md §2 for the upstream contract.

import { randomUUID } from 'crypto'
import { app, BrowserWindow, ipcMain } from 'electron'

import {
  PERMISSIONS_HIDE_PROMPT_CHANNEL,
  PERMISSIONS_SHOW_PROMPT_CHANNEL,
  type PermissionPopoverDecision,
  type PermissionPopoverRequest,
} from '@shared/permissions/contracts'
import { getNativePermissionPopoverBridge } from '@main/features/permissions/native-permission-popover-bridge'

interface ActivePermissionPopover {
  promptId: string
  dismiss: () => void
}

function tracePermissionSiteMain(
  message: string,
  data: Record<string, unknown> = {},
): void {
  console.info('[permission-site-trace][radius.main.permissions]', message, data)
}

function summarizePermissionRequest(
  request: PermissionPopoverRequest,
): Record<string, unknown> {
  return {
    kind: request?.kind,
    host: request?.host,
    anchorRect: request?.anchorRect,
    browserSurface: request?.browserSurface
      ? {
        type: request.browserSurface.type,
        permissionKind: request.browserSurface.permissionKind,
        anchorHint: request.browserSurface.anchorHint,
        ownerTabId: request.browserSurface.ownerTabId,
        ownerWindowId: request.browserSurface.ownerWindowId,
      }
      : undefined,
  }
}

export function registerPermissionsHandlers(): void {
  const bridge = getNativePermissionPopoverBridge()
  const activePopovers = new Map<string, ActivePermissionPopover>()
  const activePromptBySender = new Map<number, string>()

  const dismissPrompt = (promptId: string): void => {
    tracePermissionSiteMain('dismiss prompt requested', {
      promptId,
      known: activePopovers.has(promptId),
    })
    activePopovers.get(promptId)?.dismiss()
  }

  const dismissSenderPrompt = (senderId: number): void => {
    const promptId = activePromptBySender.get(senderId)
    if (promptId) dismissPrompt(promptId)
  }

  const dismissAllPrompts = (): void => {
    tracePermissionSiteMain('dismissing all prompts', {
      activeCount: activePopovers.size,
    })
    for (const promptId of Array.from(activePopovers.keys())) {
      dismissPrompt(promptId)
    }
  }

  app.on('before-quit', dismissAllPrompts)
  app.on('will-quit', dismissAllPrompts)

  ipcMain.handle(PERMISSIONS_HIDE_PROMPT_CHANNEL, (event): boolean => {
    tracePermissionSiteMain('hide IPC received', {
      senderId: event.sender.id,
      activePromptId: activePromptBySender.get(event.sender.id),
    })
    dismissSenderPrompt(event.sender.id)
    return true
  })

  ipcMain.handle(
    PERMISSIONS_SHOW_PROMPT_CHANNEL,
    async (
      event,
      request: PermissionPopoverRequest,
    ): Promise<PermissionPopoverDecision> => {
      // Resolve the source BrowserWindow from the IPC sender so we can
      // attach the popover to its content NSView. If the sender is gone
      // by the time we run, treat that as a dismissal — the renderer-side
      // listener will fall back to default-deny.
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) {
        tracePermissionSiteMain('show IPC dismissed: missing source window', {
          senderId: event.sender.id,
          request: summarizePermissionRequest(request),
        })
        return 'dismiss'
      }

      // Native popover only ships on macOS today. On other platforms the
      // bridge reports unavailable; renderer-side handler will fall back
      // to its own deny.
      if (!bridge.isAvailable()) {
        tracePermissionSiteMain('show IPC dismissed: native bridge unavailable', {
          senderId: event.sender.id,
          windowId: sourceWindow.id,
          request: summarizePermissionRequest(request),
        })
        return 'dismiss'
      }

      const sourceWindowHandle = sourceWindow.getNativeWindowHandle()
      const promptId = randomUUID()
      const sender = event.sender
      const senderId = sender.id

      try {
        tracePermissionSiteMain('show IPC received', {
          promptId,
          senderId,
          windowId: sourceWindow.id,
          request: summarizePermissionRequest(request),
          replacingPromptId: activePromptBySender.get(senderId),
        })
        // A renderer can tear down while AppKit is still dismissing the
        // transient popover. Own that lifecycle in main so the native bridge
        // never has to resolve an IPC request after the sender is gone.
        dismissSenderPrompt(senderId)

        return await new Promise<PermissionPopoverDecision>((resolve) => {
          let settled = false
          let dismiss: () => void = () => {}

          const cleanup = (): void => {
            sender.removeListener('destroyed', dismiss)
            sourceWindow.removeListener('close', dismiss)
            activePopovers.delete(promptId)
            if (activePromptBySender.get(senderId) === promptId) {
              activePromptBySender.delete(senderId)
            }
          }

          const settle = (decision: PermissionPopoverDecision): void => {
            if (settled) return
            settled = true
            tracePermissionSiteMain('prompt settled', {
              promptId,
              senderId,
              windowId: sourceWindow.id,
              kind: request?.kind,
              decision,
            })
            cleanup()
            resolve(decision)
          }

          dismiss = (): void => {
            try {
              bridge.hidePermissionPopover(promptId)
            } catch (error) {
              console.error('[browser-shell] permission popover dismiss failed', error)
            }
            settle('dismiss')
          }

          activePopovers.set(promptId, { promptId, dismiss })
          activePromptBySender.set(senderId, promptId)
          tracePermissionSiteMain('calling native permission bridge', {
            promptId,
            senderId,
            windowId: sourceWindow.id,
            request: summarizePermissionRequest(request),
          })

          sender.once('destroyed', dismiss)
          sourceWindow.once('close', dismiss)

          void bridge.showPermissionPopover(
            promptId,
            sourceWindowHandle,
            {
              host: String(request?.host ?? ''),
              kind: request?.kind,
              anchorRect: {
                x: Number(request?.anchorRect?.x) || 0,
                y: Number(request?.anchorRect?.y) || 0,
                width: Math.max(0, Number(request?.anchorRect?.width) || 0),
                height: Math.max(0, Number(request?.anchorRect?.height) || 0),
              },
              browserSurface: request?.browserSurface,
            },
          ).then(settle, (error) => {
            console.error('[browser-shell] permission popover bridge error', error)
            tracePermissionSiteMain('native permission bridge rejected', {
              promptId,
              kind: request?.kind,
              error: error instanceof Error ? error.message : String(error),
            })
            settle('dismiss')
          })
        })
      } catch (error) {
        console.error('[browser-shell] permission popover bridge error', error)
        tracePermissionSiteMain('show IPC failed', {
          promptId,
          kind: request?.kind,
          error: error instanceof Error ? error.message : String(error),
        })
        return 'dismiss'
      }
    },
  )
}
