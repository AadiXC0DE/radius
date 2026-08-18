import type {
  BrowserTabAttachmentDescriptor,
  BrowserTabContext,
  MentionContextDescriptor,
} from '@inspector/contracts'

import {
  BROWSER_SHELL_MENTION_PATHS,
  TAB_ATTACHMENT_MENTION_PATHS,
  mentionKindForPath,
} from './browser-shell-mention-paths.ts'

type MentionKind = ReturnType<typeof mentionKindForPath>

function normalizeLine(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value, 10)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function mentionKey(descriptor: MentionContextDescriptor): string {
  return [
    descriptor.path,
    descriptor.id ?? '',
    descriptor.commandId ?? '',
    descriptor.startLine ?? '',
    descriptor.endLine ?? '',
  ].join('|')
}

function normalizeMentionKind(path: string, value: unknown): MentionKind {
  if (
    value === 'file' ||
    value === 'browser-tab' ||
    value === 'tab-group' ||
    value === 'all-tabs' ||
    value === 'skill' ||
    value === 'web-url'
  ) {
    return value
  }
  return mentionKindForPath(path)
}

function normalizeTabContexts(value: unknown): BrowserTabContext[] | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed)) return undefined
    const contexts = parsed.flatMap((entry): BrowserTabContext[] => {
      if (!entry || typeof entry !== 'object') return []
      const candidate = entry as Partial<Record<keyof BrowserTabContext, unknown>>
      if (
        typeof candidate.tabId !== 'string' ||
        typeof candidate.title !== 'string' ||
        typeof candidate.url !== 'string'
      ) {
        return []
      }
      return [{
        tabId: candidate.tabId,
        title: candidate.title,
        url: candidate.url,
        ...(typeof candidate.favicon === 'string' && candidate.favicon ? { favicon: candidate.favicon } : {}),
      }]
    })
    return contexts.length ? contexts : undefined
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

function visitNode(node: unknown, seen: Set<string>, acc: MentionContextDescriptor[]): void {
  if (!isRecord(node)) return

  if (node.type === 'mention' || node.type === 'slashCommand') {
    const attrs = isRecord(node.attrs) ? node.attrs : {}
    const path = typeof attrs.path === 'string' ? attrs.path.trim() : ''
    if (path) {
      const kind = normalizeMentionKind(path, attrs.kind)
      const id = typeof attrs.id === 'string' ? attrs.id : undefined
      const tabId = typeof attrs.tabId === 'string' ? attrs.tabId : undefined
      const url = typeof attrs.url === 'string' ? attrs.url : undefined
      const favicon = typeof attrs.favicon === 'string' ? attrs.favicon : undefined
      const tabIdsRaw = typeof attrs.tabIds === 'string' ? attrs.tabIds : ''
      const tabContexts = normalizeTabContexts(attrs.tabContexts)
      const descriptor: MentionContextDescriptor & { embeddedTabIds?: string } = {
        path,
        kind,
        id,
        label: typeof attrs.label === 'string' ? attrs.label : undefined,
        startLine: normalizeLine(attrs.startLine),
        endLine: normalizeLine(attrs.endLine),
        commandId: typeof attrs.commandId === 'string' ? attrs.commandId : undefined,
        url,
        favicon,
        tabContexts,
        tabId:
          kind === 'browser-tab' || kind === 'tab-group' || kind === 'all-tabs'
            ? tabId ?? id
            : undefined,
        embeddedTabIds: tabIdsRaw || undefined,
      } as MentionContextDescriptor & { embeddedTabIds?: string }
      const key = mentionKey(descriptor)
      if (!seen.has(key)) {
        seen.add(key)
        acc.push(descriptor)
      }
    }
  }

  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      visitNode(child, seen, acc)
    }
  }
}

export function extractMentionContextsFromJSON(doc: unknown): MentionContextDescriptor[] {
  const seen = new Set<string>()
  const acc: MentionContextDescriptor[] = []
  visitNode(doc, seen, acc)
  return acc
}

/**
 * Partition mention descriptors into the categories the chat-send
 * pipeline cares about. Skill mentions get their own bucket because they
 * route to a different prompt-builder block.
 */
export interface PartitionedMentionContexts {
  fileMentions: MentionContextDescriptor[]
  tabMentions: MentionContextDescriptor[]
  skillMentions: MentionContextDescriptor[]
}

export function partitionMentionContexts(
  descriptors: readonly MentionContextDescriptor[],
): PartitionedMentionContexts {
  const fileMentions: MentionContextDescriptor[] = []
  const tabMentions: MentionContextDescriptor[] = []
  const skillMentions: MentionContextDescriptor[] = []
  for (const descriptor of descriptors) {
    const kind = descriptor.kind ?? mentionKindForPath(descriptor.path)
    if (kind === 'skill' || descriptor.path === BROWSER_SHELL_MENTION_PATHS.skill) {
      skillMentions.push(descriptor)
    } else if (TAB_ATTACHMENT_MENTION_PATHS.has(descriptor.path)) {
      tabMentions.push(descriptor)
    } else {
      fileMentions.push(descriptor)
    }
  }
  return { fileMentions, tabMentions, skillMentions }
}

/**
 * Convert a tab mention descriptor into a `BrowserTabAttachmentDescriptor`
 * the content-fetch controller can consume. Tab-group / all-tabs descriptors
 * carry `tabIds` arrays via comma-separated id strings on the chip; the
 * v1 single-tab path simply wraps a single id.
 */
export function descriptorToTabAttachment(
  descriptor: MentionContextDescriptor,
  context: {
    activeWindowId?: number
    activePartition?: string
    /** Used to expand `tab-group` / `all-tabs` chips into their member tab ids. */
    expandGroup?: (descriptor: MentionContextDescriptor) => string[]
  } = {},
): BrowserTabAttachmentDescriptor | null {
  const kind = descriptor.kind ?? mentionKindForPath(descriptor.path)
  if (kind !== 'browser-tab' && kind !== 'tab-group' && kind !== 'all-tabs') {
    return null
  }

  if (kind === 'browser-tab') {
    if (!descriptor.tabId && !descriptor.id) return null
    const tabId = descriptor.tabId ?? descriptor.id ?? ''
    return {
      kind: 'browser-tab',
      tabId,
      tabIds: [tabId],
      url: descriptor.url,
      title: descriptor.label,
      label: descriptor.label,
      favicon: descriptor.favicon,
      windowId: context.activeWindowId,
      partition: context.activePartition,
    }
  }

  // tab-group / all-tabs: caller may provide an expansion strategy; if
  // the chip embedded a comma-separated `tabIds` attribute (Phase 7), use
  // that as the source of truth so resolution doesn't need a live tab
  // manager handle.
  const embeddedRaw = (descriptor as { embeddedTabIds?: string }).embeddedTabIds
  const tabIds = embeddedRaw
    ? embeddedRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : context.expandGroup?.(descriptor) ?? []
  return {
    kind,
    tabIds,
    tabContexts: descriptor.tabContexts,
    label: descriptor.label,
    windowId: context.activeWindowId,
    partition: context.activePartition,
  }
}
