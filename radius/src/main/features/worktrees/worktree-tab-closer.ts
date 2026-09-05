import { randomUUID } from 'node:crypto'

import type { WorktreeCloseTabsRequest, WorktreeTabScope } from '@shared/worktrees/contracts'
import { worktreeOwnsGroupMetadata, worktreeOwnsTabMetadata } from '@shared/worktrees/tab-ownership'

export interface WorktreeTabContents {
  id: number
  isDestroyed(): boolean
  once(event: 'destroyed', listener: () => void): unknown
  removeListener(event: 'destroyed', listener: () => void): unknown
  close(options: { waitForBeforeUnload: false }): void
}

export interface WorktreeNativeTab {
  id: number
  groupId: number
  metadata?: unknown
  contents(): WorktreeTabContents | null
}

export interface WorktreeTabWindow {
  id: number
  tabs(): WorktreeNativeTab[]
  groups(): { id: number; metadata?: unknown }[]
  closeTabs(request: WorktreeCloseTabsRequest): Promise<void>
  forceClose(tab: WorktreeNativeTab): void
  deleteGroup(groupId: number): void
  closeEmptyWindow(): void
}

type RetiringContents = {
  scope: WorktreeTabScope
  contents: WorktreeTabContents
}

export class WorktreeTabCloser {
  private readonly retiring = new Map<number, RetiringContents>()
  private readonly closingTabIds = new Set<number>()

  constructor(
    private readonly windows: () => WorktreeTabWindow[],
    private readonly destructionTimeoutMs = 3_000,
  ) {}

  private ownedTabs(window: WorktreeTabWindow, scope: WorktreeTabScope): WorktreeNativeTab[] {
    const groupIds = new Set(window.groups()
      .filter((group) => worktreeOwnsGroupMetadata(scope, group.metadata))
      .map((group) => group.id))
    return window.tabs().filter((tab) =>
      groupIds.has(tab.groupId) || worktreeOwnsTabMetadata(scope, tab.metadata))
  }

  private retiringFor(scope: WorktreeTabScope): RetiringContents[] {
    return [...this.retiring.values()].filter((entry) =>
      (scope.workspaceId && entry.scope.workspaceId === scope.workspaceId) || entry.scope.rootPath === scope.rootPath)
  }

  hasActive(scope: WorktreeTabScope): boolean {
    return this.retiringFor(scope).length > 0 ||
      this.windows().some((window) => this.ownedTabs(window, scope).length > 0 ||
        window.groups().some((group) => worktreeOwnsGroupMetadata(scope, group.metadata)))
  }

  isClosing(tabId: number): boolean {
    return this.closingTabIds.has(tabId)
  }

  private track(scope: WorktreeTabScope, tab: WorktreeNativeTab): void {
    const contents = tab.contents()
    if (!contents || contents.isDestroyed() || this.retiring.has(contents.id)) return
    this.retiring.set(contents.id, { scope, contents })
    contents.once('destroyed', () => this.retiring.delete(contents.id))
  }

  retire(scope: WorktreeTabScope, window: WorktreeTabWindow, tab: WorktreeNativeTab): void {
    this.track(scope, tab)
    window.forceClose(tab)
  }

  cleanupWindow(scope: WorktreeTabScope, window: WorktreeTabWindow): boolean {
    const tabs = window.tabs()
    if (tabs.length === 0) {
      window.closeEmptyWindow()
      return true
    }
    let changed = false
    for (const group of window.groups()) {
      if (!worktreeOwnsGroupMetadata(scope, group.metadata) || tabs.some((tab) => tab.groupId === group.id)) continue
      window.deleteGroup(group.id)
      changed = true
    }
    return changed
  }

  private waitForDestruction(scope: WorktreeTabScope): Promise<void> {
    const entries = this.retiringFor(scope)
    if (entries.length === 0) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const pending = new Set(entries.map(({ contents }) => contents.id))
      const listeners = entries.map(({ contents }) => {
        const listener = () => {
          pending.delete(contents.id)
          if (pending.size === 0) finish()
        }
        return { contents, listener }
      })
      const finish = (error?: Error) => {
        clearTimeout(timer)
        for (const { contents, listener } of listeners) contents.removeListener('destroyed', listener)
        if (error) reject(error)
        else resolve()
      }
      const timer = setTimeout(() => {
        finish(new Error(`${pending.size} worktree tab resource(s) did not finish closing.`))
      }, this.destructionTimeoutMs)
      for (const { contents, listener } of listeners) {
        contents.once('destroyed', listener)
        if (contents.isDestroyed()) listener()
      }
    })
  }

  async stop(scope: WorktreeTabScope): Promise<void> {
    const operationId = randomUUID()
    const targetIds = new Set<number>()
    const reconcileWindows = new Set<number>()
    const touchedWindows = new Set<number>()
    const initialWindows = this.windows()
    const attempts = initialWindows.map(async (window) => {
      const targets = this.ownedTabs(window, scope)
      if (targets.length === 0) return
      touchedWindows.add(window.id)
      for (const tab of targets) {
        targetIds.add(tab.id)
        this.closingTabIds.add(tab.id)
        this.track(scope, tab)
      }
      try {
        await window.closeTabs({ ...scope, operationId, tabIds: targets.map((tab) => tab.id) })
      } catch {
        reconcileWindows.add(window.id)
      }
    })
    try {
      await Promise.allSettled(attempts)
      const failures: unknown[] = []
      const windows = [...new Map([...initialWindows, ...this.windows()].map((window) => [window.id, window])).values()]
      for (const window of windows) {
        const ownedIds = new Set(this.ownedTabs(window, scope).map((tab) => tab.id))
        for (const tab of window.tabs()) {
          if (!targetIds.has(tab.id) && !ownedIds.has(tab.id)) continue
          reconcileWindows.add(window.id)
          touchedWindows.add(window.id)
          try {
            this.retire(scope, window, tab)
          } catch (error) {
            failures.push(error)
          }
        }
        try {
          if ((touchedWindows.has(window.id) || window.tabs().length > 0) && this.cleanupWindow(scope, window)) {
            reconcileWindows.add(window.id)
          }
        } catch (error) {
          failures.push(error)
        }
      }
      for (const { contents } of this.retiringFor(scope)) {
        try {
          if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false })
        } catch (error) {
          failures.push(error)
        }
      }
      await this.waitForDestruction(scope)
      if (failures.length > 0 || this.hasActive(scope)) {
        throw new Error('Some worktree tabs could not be closed. The worktree was preserved.')
      }
      await Promise.allSettled(this.windows()
        .filter((window) => reconcileWindows.has(window.id))
        .map((window) => window.closeTabs({ ...scope, operationId: randomUUID(), tabIds: [] })))
    } finally {
      for (const tabId of targetIds) this.closingTabIds.delete(tabId)
    }
  }
}
