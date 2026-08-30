import {
  NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH,
  NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT,
  type NativeBrowserShellMetrics,
  type NativeBrowserShellMotionConfiguration,
  type NativeBrowserShellState,
  type NativeBrowserShellTabSlotNode,
} from './contracts'

function finiteNumber(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const number = Number(value)
  return Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, number)) : fallback
}

function identifier(value: unknown, maximumLength = 256): string {
  return String(value ?? '').slice(0, maximumLength)
}

function sanitizeTabSlotNode(value: unknown, depth = 0): NativeBrowserShellTabSlotNode | null {
  if (!value || typeof value !== 'object' || depth > 16) return null
  const input = value as Record<string, unknown>
  const id = identifier(input.id)
  if (!id) return null
  if (input.kind === 'leaf') {
    const tabId = Number(input.tabId)
    return Number.isInteger(tabId) && tabId > 0 ? { kind: 'leaf', id, tabId } : null
  }
  if (input.kind !== 'split' || (input.axis !== 'horizontal' && input.axis !== 'vertical')) {
    return null
  }
  const children = Array.isArray(input.children)
    ? input.children.slice(0, 16).flatMap((child) => {
        const sanitized = sanitizeTabSlotNode(child, depth + 1)
        return sanitized ? [sanitized] : []
      })
    : []
  if (children.length === 0) return null
  const sizes = Array.isArray(input.sizes)
    ? input.sizes.slice(0, children.length).map((size) => finiteNumber(size, 1, 0.01, 100))
    : undefined
  return {
    kind: 'split',
    id,
    axis: input.axis,
    children,
    ...(sizes?.length ? { sizes } : {}),
  }
}

function sanitizeMetrics(value: unknown): NativeBrowserShellMetrics {
  const input = value && typeof value === 'object' ? value as Partial<NativeBrowserShellMetrics> : {}
  return {
    sidebarWidth: finiteNumber(input.sidebarWidth, NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH, 160, 600),
    sidebarMinimumWidth: finiteNumber(input.sidebarMinimumWidth, 180, 160, 600),
    sidebarMaximumWidth: finiteNumber(input.sidebarMaximumWidth, 360, 160, 600),
    toolbarHeight: finiteNumber(input.toolbarHeight, NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT, 28, 120),
    sidebarHeaderHeight: finiteNumber(input.sidebarHeaderHeight, 40, 28, 120),
    listTopInset: finiteNumber(input.listTopInset, 8, 0, 64),
    listBottomInset: finiteNumber(input.listBottomInset, 4, 0, 64),
    normalLeftInset: finiteNumber(input.normalLeftInset, 8, 0, 64),
    normalRightInset: finiteNumber(input.normalRightInset, 2, 0, 64),
    groupedLeftInset: finiteNumber(input.groupedLeftInset, 32, 0, 96),
    groupedRightInset: finiteNumber(input.groupedRightInset, 6, 0, 64),
    groupHeaderRightInset: finiteNumber(input.groupHeaderRightInset, 8, 0, 64),
    rowHeight: finiteNumber(input.rowHeight, 34, 20, 80),
    rowSpacing: finiteNumber(input.rowSpacing, 4, 0, 32),
    rowCornerRadius: finiteNumber(input.rowCornerRadius, 12, 0, 40),
    groupHeaderHeight: finiteNumber(input.groupHeaderHeight, 34, 20, 80),
    pinnedTileHeight: finiteNumber(input.pinnedTileHeight, 40, 20, 100),
    pinnedTileMinimumWidth: finiteNumber(input.pinnedTileMinimumWidth, 50, 20, 160),
    pinnedTileSpacing: finiteNumber(input.pinnedTileSpacing, 6, 0, 32),
    pinnedTileCornerRadius: finiteNumber(input.pinnedTileCornerRadius, 11, 0, 40),
    pinnedSectionBottomInset: finiteNumber(input.pinnedSectionBottomInset, 6, 0, 64),
  }
}

function sanitizeMotion(value: unknown): NativeBrowserShellMotionConfiguration {
  const input = value && typeof value === 'object'
    ? value as Partial<NativeBrowserShellMotionConfiguration>
    : {}
  return {
    rowDurationMilliseconds: finiteNumber(input.rowDurationMilliseconds, 200, 0, 2_000),
    fastDurationMilliseconds: finiteNumber(input.fastDurationMilliseconds, 120, 0, 2_000),
    collapseDurationMilliseconds: finiteNumber(input.collapseDurationMilliseconds, 220, 0, 2_000),
    springResponse: finiteNumber(input.springResponse, 0.3, 0.05, 2),
    springDampingRatio: finiteNumber(input.springDampingRatio, 0.82, 0.05, 2),
    dragLiftScale: finiteNumber(input.dragLiftScale, 1.015, 0.8, 1.4),
    dragLiftShadowOpacity: finiteNumber(input.dragLiftShadowOpacity, 0.18, 0, 1),
    reducedMotion: Boolean(input.reducedMotion),
  }
}

export function sanitizeNativeBrowserShellState(value: unknown): NativeBrowserShellState {
  const input = value && typeof value === 'object' ? (value as Partial<NativeBrowserShellState>) : {}
  const shellId = String(input.shellId ?? '').slice(0, 256)
  return {
    shellId,
    profileName: String(input.profileName ?? 'Profile').slice(0, 160),
    accentColor: String(input.accentColor ?? '#7c5cff').slice(0, 16),
    dark: Boolean(input.dark),
    sidebarCollapsed: Boolean(input.sidebarCollapsed),
    activeTabId:
      typeof input.activeTabId === 'number' &&
      Number.isInteger(input.activeTabId) &&
      input.activeTabId > 0
        ? input.activeTabId
        : null,
    activeUrl: String(input.activeUrl ?? '').slice(0, 16_384),
    activeAddressDisplayValue: String(input.activeAddressDisplayValue ?? input.activeUrl ?? '')
      .slice(0, 16_384),
    activeAddressEditValue: String(input.activeAddressEditValue ?? input.activeUrl ?? '')
      .slice(0, 16_384),
    canGoBack: Boolean(input.canGoBack),
    canGoForward: Boolean(input.canGoForward),
    loading: Boolean(input.loading),
    tabs: Array.isArray(input.tabs)
      ? input.tabs.slice(0, 500).flatMap((tab) => {
          const tabId = Number(tab?.tabId)
          if (!Number.isInteger(tabId) || tabId <= 0) return []
          return [
            {
              tabId,
              title: String(tab?.title ?? '').slice(0, 1_000),
              url: String(tab?.url ?? '').slice(0, 16_384),
              active: Boolean(tab?.active),
              pinned: Boolean(tab?.pinned),
              loading: Boolean(tab?.loading),
              audible: Boolean(tab?.audible),
              muted: Boolean(tab?.muted),
              favicons: Array.isArray(tab?.favicons)
                ? tab.favicons.slice(0, 8).map((favicon) => String(favicon).slice(0, 16_384))
                : [],
            },
          ]
        })
      : [],
    tabGroups: Array.isArray(input.tabGroups)
      ? input.tabGroups.slice(0, 250).flatMap((group) => {
          const id = identifier(group?.id)
          if (!id) return []
          return [{
            id,
            name: String(group?.name ?? 'Tab Group').slice(0, 1_000),
            tabIds: Array.isArray(group?.tabIds)
              ? group.tabIds.slice(0, 500).map(Number).filter((tabId) => Number.isInteger(tabId) && tabId > 0)
              : [],
            collapsed: Boolean(group?.collapsed),
            ...(typeof group?.color === 'string' ? { color: group.color.slice(0, 32) } : {}),
            pinned: Boolean(group?.pinned),
            ...(typeof group?.kind === 'string' ? { kind: group.kind.slice(0, 64) } : {}),
            managed: Boolean(group?.managed),
          }]
        })
      : [],
    splitLayout: {
      slots: Array.isArray(input.splitLayout?.slots)
        ? input.splitLayout.slots.slice(0, 500).flatMap((slot) => {
            const id = identifier(slot?.id)
            const root = sanitizeTabSlotNode(slot?.root)
            return id && root ? [{ id, root }] : []
          })
        : [],
      activeSlotId: input.splitLayout?.activeSlotId == null
        ? null
        : identifier(input.splitLayout.activeSlotId),
      focusedCellId: input.splitLayout?.focusedCellId == null
        ? null
        : identifier(input.splitLayout.focusedCellId),
    },
    metrics: sanitizeMetrics(input.metrics),
    motion: sanitizeMotion(input.motion),
  }
}
