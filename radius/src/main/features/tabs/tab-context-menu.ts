import { existsSync, statSync } from 'node:fs'
import path from 'node:path'

import {
  BrowserWindow,
  Menu,
  ipcMain,
  nativeImage,
  shell,
  type MenuItemConstructorOptions,
} from 'electron'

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

function shortcutItem(
  item: MenuItemConstructorOptions,
  accelerator: string,
): MenuItemConstructorOptions {
  return {
    ...item,
    accelerator,
    registerAccelerator: false,
  }
}

const GROUP_COLOR_HEX: Record<string, string> = {
  blue: '#3478f6',
  cyan: '#32ade6',
  gray: '#8e8e93',
  green: '#30d158',
  orange: '#ff9f0a',
  pink: '#ff375f',
  purple: '#bf5af2',
  red: '#ff453a',
  yellow: '#ffd60a',
}

function groupMenuIcon(color: string | undefined) {
  const normalized = color?.trim().toLowerCase() ?? ''
  const fill = GROUP_COLOR_HEX[normalized] ?? (/^#[0-9a-f]{6}$/i.test(normalized) ? normalized : '#1c1c1e')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="6" fill="${fill}"/></svg>`
  return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`)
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
        if (request.sectionId) {
          items.push({
            label: 'New Worktree',
            enabled: request.canCreateWorktree !== false,
            click: () => resolveAction('create-worktree'),
          })
          items.push({
            label: 'Settings',
            click: () => resolveAction('open-project-settings'),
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
        } else if (request.context === 'sidebar-background') {
          items.push(shortcutItem({
            label: 'New tab',
            click: () => resolveAction('new-tab'),
          }, 'CommandOrControl+T'))
          items.push(shortcutItem({
            label: 'Reopen closed tab',
            enabled: request.canReopenClosedEntry === true,
            click: () => resolveAction('reopen-closed-tab'),
          }, 'CommandOrControl+Shift+T'))
          items.push({
            label: 'New group',
            click: () => resolveAction('new-group'),
          })
          pushSeparatorIfNeeded(items)
          items.push(shortcutItem({
            label: 'Enter focus mode',
            click: () => resolveAction('enter-focus-mode'),
          }, 'CommandOrControl+S'))
        } else if (request.tabId !== undefined) {
          items.push({
            label: request.tabPinned ? 'Unpin' : 'Pin',
            enabled: request.canPinTab !== false,
            click: () => resolveAction(request.tabPinned ? 'unpin-tab' : 'pin-tab'),
          })
          pushSeparatorIfNeeded(items)
          items.push({
            label: 'Chat With This Tab',
            click: () => resolveAction('chat-with-tab'),
          })
          items.push({
            label: 'Open as Split',
            click: () => resolveAction('open-as-split'),
          })
          pushSeparatorIfNeeded(items)
          items.push({
            label: 'New Group with Tab',
            click: () => resolveAction('new-group-with-tab'),
          })
          if (availableGroups.length > 0) {
            items.push({
              label: 'Move to Group',
              submenu: availableGroups.map((group) => ({
                icon: groupMenuIcon(group.color),
                label: group.name?.trim() || 'Untitled Group',
                click: () => resolve({
                  action: 'add-tab-to-group',
                  targetGroupId: group.id,
                }),
              })),
            })
          }
          items.push({
            label: 'Move to Window',
            submenu: [{
              label: 'New Window',
              click: () => resolveAction('move-tab-to-new-window'),
            }],
          })
          pushSeparatorIfNeeded(items)
          items.push(shortcutItem({
            label: 'Add to Bookmarks...',
            enabled: request.tabBookmarkable === true,
            click: () => resolveAction('bookmark-tab'),
          }, 'CommandOrControl+D'))
          const bookmarkFolders = request.bookmarkFolders ?? []
          items.push({
            label: 'Add Bookmark to Folder',
            enabled: request.tabBookmarkable === true && bookmarkFolders.length > 0,
            submenu: bookmarkFolders.map((folder) => ({
              label: folder.name?.trim() || 'Untitled Folder',
              click: () => resolve({
                action: 'bookmark-tab-in-folder',
                targetBookmarkFolderId: folder.id,
              }),
            })),
          })
          pushSeparatorIfNeeded(items)
          items.push(shortcutItem({
            label: 'Copy Link',
            click: () => resolveAction('copy-tab-url'),
          }, 'CommandOrControl+Shift+C'))
          pushSeparatorIfNeeded(items)
          items.push({
            label: 'Rename...',
            enabled: request.canRenameTab !== false,
            click: () => resolveAction('rename-tab'),
          })
          items.push({
            label: request.tabMuted ? 'Unmute' : 'Mute',
            click: () => resolveMuteAction(request.tabMuted !== true),
          })
        }

        if (request.groupId && request.tabId === undefined) {
          items.push(shortcutItem({
            label: 'New Tab in Group',
            click: () => resolveAction('new-tab-in-group'),
          }, 'CommandOrControl+N'))
          items.push({
            label: 'Copy All Links',
            enabled: Boolean(request.groupTabIds?.length),
            click: () => resolveAction('copy-group-links'),
          })

          pushSeparatorIfNeeded(items)
          if (request.canRenameGroup) {
            items.push({
              label: 'Rename Group',
              click: () => resolveAction('rename-group'),
            })
          }
          if (request.canPinGroup) {
            items.push({
              label: request.groupPinned ? 'Unpin Group' : 'Pin Group',
              click: () => resolveAction(request.groupPinned ? 'unpin-group' : 'pin-group'),
            })
          }
          if (request.groupTabIds?.length) {
            items.push({
              label: 'Ungroup',
              click: () => resolveAction('ungroup-group'),
            })
          }

          if (finderTargetPath || request.canCreateWorktree || request.canDeleteWorktree) {
            pushSeparatorIfNeeded(items)
          }
          if (finderTargetPath) {
            items.push({
              label: 'Open in Finder',
              click: () => {
                openFinderPath(finderTargetPath)
                resolve({ action: 'open-in-finder', handledInMain: true })
              },
            })
          }
          if (request.canCreateWorktree) {
            items.push({
              label: 'Create Worktree',
              click: () => resolveAction('create-worktree'),
            })
          }
          if (request.canDeleteWorktree) {
            items.push({
              label: 'Delete Worktree...',
              click: () => resolveAction('delete-worktree'),
            })
          }

          if (request.groupMediaCapture === true) {
            pushSeparatorIfNeeded(items)
            items.push({
              label: 'Stop Sharing',
              click: () => resolveAction('stop-media-capture'),
            })
          }
          if (request.canDeleteGroup) {
            pushSeparatorIfNeeded(items)
            items.push({
              label: 'Close Group',
              click: () => resolveAction('close-group'),
            })
          }
        }

        if (request.tabId !== undefined) {
          pushSeparatorIfNeeded(items)
          items.push(shortcutItem({
            label: 'Close',
            click: () => resolveAction('close-tab'),
          }, 'CommandOrControl+W'))
          items.push({
            label: 'Close Other Tabs',
            click: () => resolveAction('close-other-tabs'),
          })
          items.push({
            label: 'Close Tabs Below',
            click: () => resolveAction('close-tabs-to-right'),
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
