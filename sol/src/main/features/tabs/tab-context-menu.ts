import { existsSync, statSync } from 'node:fs'
import path from 'node:path'

import { BrowserWindow, Menu, ipcMain, shell, type MenuItemConstructorOptions } from 'electron'

import {
  TAB_CONTEXT_MENU_SHOW_CHANNEL,
  type TabContextMenuAction,
  type TabContextMenuShowRequest,
  type TabContextMenuShowResponse,
} from '@shared/tabs/tab-context-menu'

type BrowserWindowWithTabMute = BrowserWindow & {
  setBrowserTabMuted?: (tabId: number, muted: boolean) => unknown
}

function validateFinderTargetPath(rawPath: string | null | undefined): string | null {
  const targetPath = rawPath?.trim()
  if (!targetPath || !path.isAbsolute(targetPath)) return null
  try {
    if (!existsSync(targetPath)) return null
    if (!statSync(targetPath).isDirectory()) return null
    return targetPath
  } catch {
    return null
  }
}

function openFinderPath(targetPath: string): void {
  void shell.openPath(targetPath).then((errorMessage) => {
    if (errorMessage) {
      console.warn('[tab-context-menu] failed to open Finder target:', errorMessage)
    }
  })
}

function pushSeparatorIfNeeded(items: MenuItemConstructorOptions[]): void {
  if (items.length === 0) return
  if (items[items.length - 1]?.type === 'separator') return
  items.push({ type: 'separator' })
}

function reopenClosedEntryLabel(type: TabContextMenuShowRequest['recentlyClosedEntryType']): string {
  if (type === 'tabGroup') return 'Reopen Closed Group'
  if (type === 'window') return 'Reopen Closed Window'
  return 'Reopen Closed Tab'
}

export function registerTabContextMenuHandlers(): void {
  ipcMain.handle(
    TAB_CONTEXT_MENU_SHOW_CHANNEL,
    async (event, request: TabContextMenuShowRequest): Promise<TabContextMenuShowResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) {
        return { action: null }
      }

      const finderTargetPath = request.canOpenInFinder
        ? validateFinderTargetPath(request.finderTargetPath)
        : null
      const availableGroups = (request.groups ?? []).filter((group) => {
        return group.id && group.id !== request.groupId
      })
      const savedGroupId = request.savedGroupId?.trim() || undefined

      const response = await new Promise<TabContextMenuShowResponse>((resolve) => {
        const items: MenuItemConstructorOptions[] = []
        const resolveAction = (action: TabContextMenuAction) => resolve({ action })
        const resolveMuteAction = (muted: boolean) => {
          const action = muted ? 'mute-tab' : 'unmute-tab'
          const mutableWindow = sourceWindow as BrowserWindowWithTabMute
          if (
            request.tabId !== undefined &&
            typeof mutableWindow.setBrowserTabMuted === 'function' &&
            mutableWindow.setBrowserTabMuted(request.tabId, muted)
          ) {
            resolve({ action, handledInMain: true })
            return
          }
          resolveAction(action)
        }
        const resolveGroupMuteAction = (muted: boolean) => {
          const action = muted ? 'mute-group' : 'unmute-group'
          const mutableWindow = sourceWindow as BrowserWindowWithTabMute
          const groupTabIds = request.groupTabIds ?? []
          if (
            groupTabIds.length > 0 &&
            typeof mutableWindow.setBrowserTabMuted === 'function'
          ) {
            let handled = false
            for (const tabId of groupTabIds) {
              handled = Boolean(mutableWindow.setBrowserTabMuted(tabId, muted)) || handled
            }
            if (handled) {
              resolve({ action, handledInMain: true })
              return
            }
          }
          resolveAction(action)
        }

        if (request.sectionId) {
          items.push({
            label: 'New Worktree',
            enabled: request.canCreateWorktree !== false,
            click: () => resolveAction('create-worktree'),
          })
          items.push({
            label: request.sectionCollapsed ? 'Expand Section' : 'Collapse Section',
            click: () => resolveAction('toggle-section-collapsed'),
          })
          pushSeparatorIfNeeded(items)
          items.push({
            label: 'Close Project',
            enabled: request.canCloseProjectSection !== false,
            click: () => resolveAction('close-project-section'),
          })
        } else if (request.tabId !== undefined) {
          items.push({
            label: 'New Tab',
            click: () => resolveAction('new-tab'),
          })
          items.push({
            label: 'New Tab to the Right',
            click: () => resolveAction('new-tab-to-right'),
          })
          pushSeparatorIfNeeded(items)
          // Split tab moving is not user-facing yet.
          // items.push({
          //   label: 'Move Left',
          //   enabled: request.canMoveTabLeft === true,
          //   click: () => resolveAction('move-tab-left'),
          // })
          // items.push({
          //   label: 'Move Right',
          //   enabled: request.canMoveTabRight === true,
          //   click: () => resolveAction('move-tab-right'),
          // })
          pushSeparatorIfNeeded(items)
          items.push({
            label: 'Add Right Split',
            click: () => resolveAction('add-right-split'),
          })
          items.push({
            label: 'Add Left Split',
            click: () => resolveAction('add-left-split'),
          })
          if (request.canSeparateTabFromSplit === true) {
            pushSeparatorIfNeeded(items)
            items.push({
              label: 'Separate Tab from Split',
              click: () => resolveAction('separate-tab-from-split'),
            })
          }
          pushSeparatorIfNeeded(items)
          items.push({
            label: 'Reload Tab',
            click: () => resolveAction('reload-tab'),
          })
          items.push({
            label: 'Duplicate Tab',
            click: () => resolveAction('duplicate-tab'),
          })
          if (request.canRenameTab === true) {
            items.push({
              label: 'Rename Tab',
              click: () => resolveAction('rename-tab'),
            })
          }
          items.push({
            label: request.tabBookmarked ? 'Edit Bookmark...' : 'Bookmark Tab...',
            enabled: request.tabBookmarkable === true,
            click: () => resolveAction('bookmark-tab'),
          })
          items.push({
            label: 'Copy URL',
            click: () => resolveAction('copy-tab-url'),
          })
          items.push({
            label: request.tabMuted ? 'Unmute Tab' : 'Mute Tab',
            click: () => resolveMuteAction(request.tabMuted !== true),
          })
          if (request.tabMediaCapture === true) {
            items.push({
              label: 'Stop Sharing',
              click: () => resolveAction('stop-media-capture'),
            })
          }
          items.push({
            label: request.tabPinned ? 'Unpin Tab' : 'Pin Tab',
            enabled: request.canPinTab !== false,
            click: () => resolveAction(request.tabPinned ? 'unpin-tab' : 'pin-tab'),
          })
          pushSeparatorIfNeeded(items)
          items.push({
            label: 'New Group with Tab',
            click: () => resolveAction('new-group-with-tab'),
          })
          if (availableGroups.length > 0) {
            items.push({
              label: 'Add Tab to Group',
              submenu: availableGroups.map((group) => ({
                label: group.name?.trim() || 'Untitled Group',
                click: () => resolve({
                  action: 'add-tab-to-group',
                  targetGroupId: group.id,
                }),
              })),
            })
          }
        }

        if (finderTargetPath) {
          pushSeparatorIfNeeded(items)
          items.push({
            label: 'Open in Finder',
            click: () => {
              openFinderPath(finderTargetPath)
              resolve({ action: 'open-in-finder', handledInMain: true })
            },
          })
        }

        if (request.groupId && request.canPinGroup) {
          pushSeparatorIfNeeded(items)
          items.push({
            label: request.groupPinned ? 'Unpin Group' : 'Pin Group',
            click: () => resolveAction(request.groupPinned ? 'unpin-group' : 'pin-group'),
          })
        }

        if (request.groupId) {
          const groupEditItems: MenuItemConstructorOptions[] = []
          groupEditItems.push({
            label: 'New Tab in Group',
            click: () => resolveAction('new-tab-in-group'),
          })
          if (request.canCreateWorktree) {
            groupEditItems.push({
              label: 'Create Worktree',
              click: () => resolveAction('create-worktree'),
            })
          }
          if (request.canRenameGroup) {
            groupEditItems.push({
              label: 'Rename Group',
              click: () => resolveAction('rename-group'),
            })
          }
          groupEditItems.push({
            label: savedGroupId ? 'Unsave Group' : 'Save Group',
            enabled: Boolean(savedGroupId) || request.canSaveGroup === true,
            click: () => {
              if (savedGroupId) {
                resolve({
                  action: 'remove-saved-group',
                  targetSavedGroupId: savedGroupId,
                })
                return
              }
              resolveAction('save-group')
            },
          })
          if (request.groupTabIds?.length) {
            groupEditItems.push({
              label: request.groupMuted ? 'Unmute Group' : 'Mute Group',
              click: () => resolveGroupMuteAction(request.groupMuted !== true),
            })
          }
          if (request.tabId === undefined && request.groupMediaCapture === true) {
            groupEditItems.push({
              label: 'Stop Sharing',
              click: () => resolveAction('stop-media-capture'),
            })
          }
          groupEditItems.push({
            label: request.groupCollapsed ? 'Expand Group' : 'Collapse Group',
            click: () => resolveAction('toggle-group-collapsed'),
          })
          groupEditItems.push({
            label: 'Move Group Left',
            enabled: request.canMoveGroupLeft === true,
            click: () => resolveAction('move-group-left'),
          })
          groupEditItems.push({
            label: 'Move Group Right',
            enabled: request.canMoveGroupRight === true,
            click: () => resolveAction('move-group-right'),
          })
          if (request.tabId !== undefined && request.canUngroupTab) {
            groupEditItems.push({
              label: 'Ungroup Tab',
              click: () => resolveAction('ungroup-tab'),
            })
          }
          if (request.groupTabIds?.length) {
            groupEditItems.push({
              label: 'Ungroup',
              click: () => resolveAction('ungroup-group'),
            })
          }

          if (groupEditItems.length > 0) {
            pushSeparatorIfNeeded(items)
            items.push(...groupEditItems)
          }

          if (request.canDeleteGroup) {
            pushSeparatorIfNeeded(items)
            items.push({
              label: 'Close Group',
              click: () => resolveAction('close-group'),
            })
          }
          if (request.canDeleteWorktree) {
            pushSeparatorIfNeeded(items)
            items.push({
              label: 'Delete Worktree…',
              click: () => resolveAction('delete-worktree'),
            })
          }
          if (request.tabId === undefined) {
            items.push({
              label: 'Close Other Tabs',
              enabled: request.canCloseTabsOutsideGroup === true,
              click: () => resolveAction('close-other-tabs'),
            })
            items.push({
              label: 'Close Tabs to the Right',
              enabled: request.canCloseTabsToRightOfGroup === true,
              click: () => resolveAction('close-tabs-to-right'),
            })
            items.push({
              label: reopenClosedEntryLabel(request.recentlyClosedEntryType),
              enabled: request.canReopenClosedEntry === true,
              click: () => resolveAction('reopen-closed-tab'),
            })
          }
        }

        if (request.tabId !== undefined) {
          pushSeparatorIfNeeded(items)
          items.push({
            label: 'Close Tab',
            click: () => resolveAction('close-tab'),
          })
          items.push({
            label: 'Close Other Tabs',
            click: () => resolveAction('close-other-tabs'),
          })
          items.push({
            label: 'Close Tabs to the Right',
            click: () => resolveAction('close-tabs-to-right'),
          })
          items.push({
            label: reopenClosedEntryLabel(request.recentlyClosedEntryType),
            enabled: request.canReopenClosedEntry === true,
            click: () => resolveAction('reopen-closed-tab'),
          })
        }

        while (items[items.length - 1]?.type === 'separator') {
          items.pop()
        }

        const menu = Menu.buildFromTemplate(items)

        menu.popup({
          window: sourceWindow,
          x: Math.round(request.screenX - sourceWindow.getBounds().x),
          y: Math.round(request.screenY - sourceWindow.getBounds().y),
          callback: () => resolve({ action: null }),
        })
      })

      return response
    },
  )
}
