// SPDX-License-Identifier: Apache-2.0
// Adapted from Ardia ChromiumSessions.swift and expo-windows/src/import/sessions.ts.
// Copyright 2026 Mantra Patel. Reference revision: 7680d16979b3df05ea568933516e5fe4bfdcd540.
// Radius changes: strict diagnostics/recovery, source identities, full navigation paths,
// stable source ordering and injected record decryption. Split support is carried
// forward from Radius's existing profile-extractor.ts parser. No GPL engine code used.
import type { ProfileExtractorWarning } from './types.js'
import type { ChromiumReadResult, ChromiumSessionReadOptions, ChromiumSessionSnapshot } from './chromium-reader-types.js'

const COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange']
const MAX_BYTES = 64 * 1024 * 1024

class Reader {
  offset = 0
  constructor(readonly data: Buffer) {}
  take(size: number): Buffer {
    if (!Number.isSafeInteger(size) || size < 0 || size > this.data.length - this.offset) throw new Error('Truncated command payload')
    const bytes = this.data.subarray(this.offset, this.offset + size)
    this.offset += size
    return bytes
  }
  i32(): number { return this.take(4).readInt32LE() }
  u32(): number { return this.take(4).readUInt32LE() }
  double(): number { return this.take(8).readDoubleLE() }
  token(): string { return this.take(8).readBigUInt64LE().toString(16).padStart(16, '0').toUpperCase() }
  string(wide = false): string {
    const length = this.i32()
    if (length < 0) throw new Error('Negative string length')
    const value = new TextDecoder(wide ? 'utf-16le' : 'utf-8', { fatal: true }).decode(this.take(length * (wide ? 2 : 1)))
    this.take((4 - this.offset % 4) % 4)
    return value
  }
  static pickle(data: Buffer): Reader {
    const r = new Reader(data)
    const size = r.u32()
    if (size !== data.length - 4) throw new Error('Invalid Pickle payload length')
    return r
  }
}

type Navigation = { index: number; url: string; title: string }
type Tab = { id: number; window?: number; position?: number; current: number; navigations: Map<number, Navigation>; pinned: boolean; group?: string; split?: string; lastActiveTime?: number }
type Window = { id: number; type?: number; selected?: number }
type Group = { name: string; color: string; collapsed: boolean }
type Split = { axis: 'horizontal' | 'vertical'; ratio?: number }

/** SessionService SNSS only, NOT TabRestoreService's different Current/Last Tabs command dialect. */
export function parseChromiumSession(data: Buffer, options: ChromiumSessionReadOptions = {}): ChromiumReadResult<ChromiumSessionSnapshot | null> {
  const warnings: ProfileExtractorWarning[] = []
  const warn = (code: string, message: string, consent = false): void => {
    warnings.push({ code, message, surface: 'tabs', path: options.sourcePath, recoverable: true,
      ...(consent ? { requiresUserConsent: true } : {}) })
  }
  const fail = (status: 'error' | 'unsupported' | 'locked', code: string, message: string): ChromiumReadResult<null> => {
    warn(code, message, status === 'locked')
    return { status, value: null, warnings, sourcePath: options.sourcePath }
  }
  if (data.length > (options.maxBytes ?? MAX_BYTES)) return fail('error', 'chromium-session-too-large', 'Session exceeds the configured read limit.')
  if (data.length < 8 || data.toString('ascii', 0, 4) !== 'SNSS') return fail('error', 'chromium-session-header', 'Not a Chromium SNSS session file.')
  const version = data.readUInt32LE(4)
  if (![1, 3, 5].includes(version)) return fail('unsupported', 'chromium-session-version', `Unsupported Chromium session version ${version}.`)
  if (version === 5 && !options.decryptRecord) return fail('locked', 'chromium-session-locked', 'Encrypted session needs an explicitly supplied record decryptor.')
  const namespace = options.sourceIdentity ?? options.sourcePath ?? 'chromium-session'
  const identity = (kind: string, id: string | number): string => `${namespace}:${kind}:${id}`
  const tabs = new Map<number, Tab>()
  const windows = new Map<number, Window>()
  const groups = new Map<string, Group>()
  const splits = new Map<string, Split>()
  let activeWindow: number | undefined
  const tabOf = (id: number): Tab => {
    let tab = tabs.get(id)
    if (!tab) { tab = { id, current: 0, navigations: new Map(), pinned: false }; tabs.set(id, tab) }
    return tab
  }
  const windowOf = (id: number): Window => {
    let window = windows.get(id)
    if (!window) { window = { id }; windows.set(id, window) }
    return window
  }
  const prune = (tab: Tab, index: number, count: number): void => {
    if (index < 0 || count <= 0) throw new Error('Invalid navigation prune range')
    if (tab.current >= index && tab.current < index + count) tab.current = index - 1
    else if (tab.current >= index + count) tab.current -= count
    tab.navigations = new Map([...tab.navigations.values()]
      .filter(n => n.index < index || n.index >= index + count)
      .map(n => { const next = { ...n, index: n.index >= index ? n.index - count : n.index }; return [next.index, next] }))
  }
  const unknown = new Set<number>()
  let warnedNavigationTail = false
  const apply = (id: number, payload: Buffer): void => {
    const r = new Reader(payload)
    switch (id) {
      case 0: { const window = r.i32(), tab = r.i32(); tabOf(tab).window = window; windowOf(window); break }
      case 2: { const tab = r.i32(), position = r.i32(); tabOf(tab).position = position; break }
      case 5: {
        const tab = r.i32(), index = r.i32()
        if (index < 0) throw new Error('Invalid navigation prune index')
        const t = tabOf(tab)
        for (const key of t.navigations.keys()) if (key >= index) t.navigations.delete(key)
        break
      }
      case 6: {
        const p = Reader.pickle(payload)
        const tab = p.i32(), index = p.i32(), url = p.string(), title = p.string(true)
        if (index < 0) throw new Error('Negative navigation index')
        tabOf(tab).navigations.set(index, { index, url, title })
        if (p.offset < payload.length && !warnedNavigationTail) {
          warnedNavigationTail = true
          warn('chromium-session-navigation-metadata-unsupported', 'Navigation contains fields beyond URL/title; serialized page state, referrer, transition and other extended fields are not restored.')
        }
        break
      }
      case 7: { const tab = r.i32(), index = r.i32(); tabOf(tab).current = index; break }
      case 8: { const window = r.i32(), index = r.i32(); windowOf(window).selected = index; break }
      case 9: { const window = r.i32(), type = r.i32(); windowOf(window).type = type; break }
      case 11: { const tab = r.i32(), count = r.i32(); prune(tabOf(tab), 0, count); break }
      case 12: { const tab = r.i32(), pinned = r.take(1)[0] !== 0; tabOf(tab).pinned = pinned; break }
      case 16: { tabs.delete(r.i32()); break }
      case 17: {
        const window = r.i32(); windows.delete(window)
        for (const [id, tab] of tabs) if (tab.window === window) tabs.delete(id)
        break
      }
      case 20: { activeWindow = r.i32(); break }
      case 21: {
        const tab = r.i32(); r.take(4)
        const time = Number(r.take(8).readBigInt64LE() / 1000n) - 11_644_473_600_000
        tabOf(tab).lastActiveTime = time
        break
      }
      case 24: { const tab = r.i32(), index = r.i32(), count = r.i32(); prune(tabOf(tab), index, count); break }
      case 25: {
        const tab = r.i32(); r.take(4)
        const token = r.token() + r.token(), present = r.take(1)[0] !== 0
        tabOf(tab).group = present ? token : undefined
        break
      }
      case 27: {
        const p = Reader.pickle(payload)
        const token = p.token() + p.token(), name = p.string(true), color = p.u32(), collapsed = p.i32() !== 0
        groups.set(token, { name, color: COLORS[color] ?? 'grey', collapsed })
        break
      }
      case 36: {
        const tab = r.i32(); r.take(4)
        const token = r.token() + r.token()
        tabOf(tab).split = token === '0'.repeat(32) ? undefined : token
        break
      }
      case 37: {
        const p = Reader.pickle(payload)
        const token = p.token() + p.token(), ratio = p.double(), orientation = p.string().toLowerCase()
        // Chromium stores divider orientation: a vertical divider makes left/right panes.
        const axis = orientation === 'horizontal' ? 'vertical' : 'horizontal'
        if (orientation !== 'horizontal' && orientation !== 'vertical') {
          warn('chromium-session-split-orientation-unsupported', `Split ${token} has an unknown divider orientation; retained with the legacy horizontal-axis fallback.`)
        }
        const validRatio = Number.isFinite(ratio) && ratio > 0 && ratio < 1
        if (!validRatio) warn('chromium-session-split-ratio-invalid', `Split ${token} has an invalid ratio; membership is retained without explicit pane sizes.`)
        if (p.offset < payload.length) warn('chromium-session-split-metadata-unsupported', `Split ${token} has additional metadata fields that are not restored.`)
        splits.set(token, { axis, ...(validRatio ? { ratio } : {}) })
        break
      }
      default:
        if (!unknown.has(id)) { unknown.add(id); warn('chromium-session-command-unsupported', `Session command ${id} is not supported; associated metadata may be absent.`) }
    }
  }
  let offset = 8, recordIndex = 0, sawMarker = false, decryptFailed = false
  while (offset < data.length) {
    const width = version === 5 ? 4 : 2
    if (data.length - offset < width) { warn('chromium-session-truncated', 'Session ends inside a record length.'); break }
    const length = width === 4 ? data.readUInt32LE(offset) : data.readUInt16LE(offset)
    offset += width
    if (length < 1 || length > data.length - offset) { warn('chromium-session-truncated', 'Session ends inside a record or has an invalid record length.'); break }
    let body: Buffer | null = data.subarray(offset, offset + length)
    offset += length
    if (version === 5) {
      try { body = options.decryptRecord!(body, { sourcePath: options.sourcePath, recordIndex }) }
      catch { body = null }
      if (!Buffer.isBuffer(body) || body.length === 0) {
        decryptFailed = true
        warn('chromium-session-decrypt-failed', `Could not decrypt session record ${recordIndex}; later records were not applied.`, true)
        break
      }
    }
    const command = body[0]
    if (command === 255 && body.length === 1) sawMarker = true
    else {
      try { apply(command, body.subarray(1)) }
      catch { warn('chromium-session-command-corrupt', `Invalid payload in session record ${recordIndex} (command ${command}).`) }
    }
    recordIndex++
  }
  if (!recordIndex) warn('chromium-session-empty-stream', 'Session contains no readable commands establishing source state.')
  if (version !== 1 && !sawMarker) warn('chromium-session-incomplete', 'Session initial-state completion marker is missing; recovered data is partial.')
  const snapshot: ChromiumSessionSnapshot = { version: 1, tabs: [], groups: [], windows: [], activeTabIndex: null }
  const members = new Map<string, number[]>()
  const splitMembers = new Map<string, number[]>()
  for (const window of windows.values()) {
    snapshot.windows.push({ id: identity('window', window.id), sourceId: window.id, type: window.type,
      selectedTabIndex: window.selected, active: activeWindow === window.id })
    const ordered = [...tabs.values()].filter(tab => tab.window === window.id)
      .sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER))
    for (const tab of ordered) {
      const navigations = [...tab.navigations.values()].sort((a, b) => a.index - b.index)
      if (!navigations.length) { warn('chromium-session-navigation-missing', `Tab ${tab.id} has no recoverable navigation.`); continue }
      let current = navigations.findIndex(n => n.index === tab.current)
      if (current < 0) {
        current = navigations.findIndex(n => n.index >= tab.current)
        if (current < 0) current = navigations.length - 1
        warn('chromium-session-navigation-recovered', `Tab ${tab.id} selected navigation is unavailable; used its nearest surviving entry.`)
      }
      const navigation = navigations[current]
      if (!navigation.url) { warn('chromium-session-url-missing', `Tab ${tab.id} selected navigation has an empty URL.`); continue }
      // Do not filter history before choosing current: that can resurrect a different page.
      const index = snapshot.tabs.length
      const selected = window.selected !== undefined && tab.position === window.selected
      snapshot.tabs.push({ sourceId: identity('tab', tab.id), url: navigation.url, title: navigation.title,
        pinned: tab.pinned, windowId: identity('window', window.id), active: selected,
        ...(tab.group ? { groupId: identity('group', tab.group) } : {}),
        navigationHistory: { activeIndex: current, entries: navigations.map(n => ({ url: n.url, title: n.title })) },
        metadata: { chromiumTabId: tab.id, chromiumWindowId: window.id, visualIndex: tab.position,
          currentNavigationIndex: tab.current, navigationIndexes: navigations.map(n => n.index),
          ...(tab.split ? { chromiumSplitToken: tab.split } : {}),
          ...(tab.lastActiveTime !== undefined ? { lastActiveTime: tab.lastActiveTime } : {}) } })
      if (selected && (activeWindow === window.id || (activeWindow === undefined && snapshot.activeTabIndex === null))) snapshot.activeTabIndex = index
      if (tab.group) members.set(tab.group, [...(members.get(tab.group) ?? []), index])
      if (tab.split) splitMembers.set(tab.split, [...(splitMembers.get(tab.split) ?? []), index])
    }
  }
  for (const tab of tabs.values()) if (tab.window === undefined || !windows.has(tab.window)) warn('chromium-session-window-missing', `Tab ${tab.id} has no recoverable source window; it was not assigned to an invented window.`)
  for (const [token, tabIndexes] of members) {
    const group = groups.get(token)
    if (!group) warn('chromium-session-group-metadata-missing', `Source group ${token} has no recoverable metadata.`)
    snapshot.groups.push({ id: identity('group', token), name: group?.name ?? '', collapsed: group?.collapsed ?? false,
      color: group?.color, createdAt: 0, tabIndexes, metadata: { chromiumGroupToken: token } })
  }
  for (const [token, tabIndexes] of splitMembers) {
    if (tabIndexes.length < 2) {
      warn('chromium-session-split-member-missing', `Split ${token} has fewer than two surviving members; its tab is retained without an invented partner.`)
      continue
    }
    if (new Set(tabIndexes.map(index => snapshot.tabs[index].windowId)).size !== 1) {
      warn('chromium-session-split-window-mismatch', `Split ${token} spans source windows; tabs are retained without creating a cross-window split.`)
      continue
    }
    const split = splits.get(token)
    if (!split) warn('chromium-session-split-metadata-missing', `Split ${token} has no recoverable metadata; source membership is retained with the legacy horizontal-axis fallback.`)
    if (tabIndexes.length > 2 && split?.ratio !== undefined) warn('chromium-session-split-sizes-unsupported', `Split ${token} has more than two members; a two-pane ratio cannot represent all pane sizes.`)
    const ratio = split?.ratio
    const sizes = ratio !== undefined && tabIndexes.length === 2 ? [ratio, 1 - ratio] : undefined
    const targetSplits = snapshot.splits ??= []
    targetSplits.push({ id: identity('split', token), axis: split?.axis ?? 'horizontal', tabIndexes,
      ...(sizes ? { sizes } : {}),
      ...(snapshot.activeTabIndex !== null && tabIndexes.includes(snapshot.activeTabIndex) ? { activeTabIndex: snapshot.activeTabIndex } : {}) })
  }
  const status = warnings.length ? (snapshot.tabs.length ? 'partial' : decryptFailed ? 'locked' : 'error') : 'complete'
  return { status, value: status === 'error' || status === 'locked' ? null : snapshot, warnings, sourcePath: options.sourcePath }
}
