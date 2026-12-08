import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { queryFaviconCache } from './favicon-cache-snapshot.ts'

export type SourceFaviconMaps = {
  byUrl: Map<string, string>
  byOrigin: Map<string, string>
  byHost: Map<string, string>
}

export type SourceFaviconTab = {
  url: string
  sourceId?: string
}

export type SourceFaviconContext = {
  browser?: string
  profilePath?: string
  userDataPath?: string
}

/** Longest favicon data URL the import previews accept. */
export const SOURCE_FAVICON_MAX_DATA_URL_LENGTH = 128 * 1024

export type DiaCachedFavicon = { dataUrl: string; width: number }

/** Per-tab artwork Dia keeps outside the Chromium Favicons store. Lookups are
 * lazy: only the files of tabs being imported are read, at most once each. */
export type DiaFaviconCache = {
  get(contentPaneId: string): DiaCachedFavicon | undefined
}

export type SourceFaviconLookup = {
  maps: SourceFaviconMaps
  arcSidebarCache: Map<string, string>
  diaFaviconCache: DiaFaviconCache
}

export function normalizeSourceFaviconUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    return parsed.href
  } catch {
    return null
  }
}

function originForUrl(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

function hostForUrl(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return null
  }
}

function emptyFaviconMaps(): SourceFaviconMaps {
  return { byUrl: new Map(), byOrigin: new Map(), byHost: new Map() }
}

export function loadFaviconMaps(profilePath: string | undefined): SourceFaviconMaps {
  const maps = emptyFaviconMaps()
  if (!profilePath) return maps

  const dbPath = join(profilePath, 'Favicons')
  if (!existsSync(dbPath)) return maps

  try {
    // An icon is shared by every page of its site. Joining the bitmaps onto
    // the pages repeats each image once per page, which for a long-lived
    // profile is more than one query can return. Read each image once and
    // match it to its pages here.
    const [bitmaps, pages] = queryFaviconCache(dbPath, [`
      SELECT icon_id, width, hex(image_data) AS image_data_hex
      FROM favicon_bitmaps
      WHERE length(image_data) > 0
      ORDER BY width DESC
    `, `
      SELECT icon_mapping.page_url, icon_mapping.icon_id
      FROM icon_mapping
      JOIN favicons ON icon_mapping.icon_id = favicons.id
    `])
    const widestByIcon = new Map<unknown, { width: number; dataUrl: string }>()
    for (const row of bitmaps) {
      const imageHex = String(row.image_data_hex ?? '')
      if (!imageHex || widestByIcon.has(row.icon_id)) continue
      widestByIcon.set(row.icon_id, {
        width: Number(row.width) || 0,
        dataUrl: `data:image/png;base64,${Buffer.from(imageHex, 'hex').toString('base64')}`,
      })
    }
    const icons = pages.flatMap((row) => {
      const icon = widestByIcon.get(row.icon_id)
      return icon ? [{ pageUrl: String(row.page_url ?? ''), ...icon }] : []
    })
    // Widest first, so a page, its origin and its host each keep their sharpest icon.
    icons.sort((a, b) => b.width - a.width)
    for (const { pageUrl, dataUrl } of icons) {
      const normalized = normalizeSourceFaviconUrl(pageUrl) ?? pageUrl
      if (!pageUrl || maps.byUrl.has(normalized)) continue
      maps.byUrl.set(normalized, dataUrl)
      const origin = originForUrl(pageUrl)
      if (origin && !maps.byOrigin.has(origin)) maps.byOrigin.set(origin, dataUrl)
      const host = hostForUrl(pageUrl)
      if (host && !maps.byHost.has(host)) maps.byHost.set(host, dataUrl)
    }
  } catch {
    return maps
  }

  return maps
}

export function loadArcSidebarFaviconCache(userDataPath: string | undefined): Map<string, string> {
  const cache = new Map<string, string>()
  if (!userDataPath) return cache

  const cacheDir = join(dirname(userDataPath), 'SidebarItemsFaviconCache')
  if (!existsSync(cacheDir)) return cache

  let entries: string[] = []
  try {
    entries = readdirSync(cacheDir)
  } catch {
    return cache
  }

  for (const entry of entries) {
    const path = join(cacheDir, entry)
    try {
      cache.set(entry, `data:image/png;base64,${readFileSync(path).toString('base64')}`)
    } catch {
      // Arc can rotate this cache while running; missing one icon is harmless.
    }
  }

  return cache
}

export function arcSidebarCacheKeyForItemId(itemId: string): string {
  return createHash('md5').update(itemId).digest('hex')
}

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,'
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
// Largest PNG whose data URL still fits the preview limit.
const DIA_FAVICON_MAX_BYTES = Math.floor((SOURCE_FAVICON_MAX_DATA_URL_LENGTH - PNG_DATA_URL_PREFIX.length) / 4) * 3
const PREFERRED_FAVICON_MIN_WIDTH = 32

/** Width from a PNG's IHDR, or 0 when the bytes are not a PNG header. */
function pngWidth(header: Buffer): number {
  return header.length >= 24 && header.subarray(0, 8).equals(PNG_SIGNATURE) && header.toString('latin1', 12, 16) === 'IHDR'
    ? header.readUInt32BE(16)
    : 0
}

function pngDataUrlWidth(dataUrl: string): number {
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) return 0
  const start = PNG_DATA_URL_PREFIX.length
  return pngWidth(Buffer.from(dataUrl.slice(start, start + 32), 'base64'))
}

/** Dia's FaviconStore (a hashed-filename disk cache) names each tab's PNG
 * md5("content_" + content pane id): e.g. pane 11111111-2222-4333-8444-555555555555
 * is stored as Favicons/ed73c06f09802885cf61385ec4a63dbe. Imported Dia tabs
 * carry the pane id as sourceId once tabs.db has been read. */
export function diaFaviconCacheKeyForContentPaneId(contentPaneId: string): string {
  return createHash('md5').update(`content_${contentPaneId}`).digest('hex')
}

function readDiaCachedFavicon(path: string): DiaCachedFavicon | undefined {
  try {
    const stats = statSync(path)
    if (!stats.isFile() || stats.size > DIA_FAVICON_MAX_BYTES) return undefined
    const png = readFileSync(path)
    const width = png.length <= DIA_FAVICON_MAX_BYTES ? pngWidth(png) : 0
    return width > 0 ? { dataUrl: `${PNG_DATA_URL_PREFIX}${png.toString('base64')}`, width } : undefined
  } catch {
    // Dia rewrites this cache while running; a missing icon is harmless.
    return undefined
  }
}

/** Reads <Dia>/Favicons, the sibling of "User Data". Local files only. */
export function loadDiaFaviconCache(userDataPath: string | undefined): DiaFaviconCache {
  const directory = userDataPath ? join(dirname(userDataPath), 'Favicons') : undefined
  const icons = new Map<string, DiaCachedFavicon | undefined>()
  return {
    get(contentPaneId) {
      if (!directory || !contentPaneId) return undefined
      if (!icons.has(contentPaneId)) {
        // Dia writes Swift's upper-case UUID string; tolerate a lower-cased id.
        let icon: DiaCachedFavicon | undefined
        for (const id of new Set([contentPaneId, contentPaneId.toUpperCase()])) {
          icon ??= readDiaCachedFavicon(join(directory, diaFaviconCacheKeyForContentPaneId(id)))
        }
        icons.set(contentPaneId, icon)
      }
      return icons.get(contentPaneId)
    },
  }
}

export function faviconForUrl(maps: SourceFaviconMaps, url: string): string | undefined {
  const normalized = normalizeSourceFaviconUrl(url) ?? url
  return maps.byUrl.get(normalized)
    ?? maps.byOrigin.get(originForUrl(url) ?? '')
    ?? maps.byHost.get(hostForUrl(url) ?? '')
}

// Dia's cache sits beside "User Data"; hydrated candidates may carry only the profile path.
function diaUserDataPathForContext(context: Pick<SourceFaviconContext, 'profilePath' | 'userDataPath'>): string | undefined {
  return context.userDataPath ?? (context.profilePath ? dirname(context.profilePath) : undefined)
}

export function createSourceFaviconLookup(context: SourceFaviconContext): SourceFaviconLookup {
  return {
    maps: loadFaviconMaps(context.profilePath),
    arcSidebarCache: context.browser === 'arc'
      ? loadArcSidebarFaviconCache(context.userDataPath)
      : new Map<string, string>(),
    diaFaviconCache: loadDiaFaviconCache(context.browser === 'dia' ? diaUserDataPathForContext(context) : undefined),
  }
}

export function faviconForImportedTab(
  tab: SourceFaviconTab,
  lookup: SourceFaviconLookup,
): string | undefined {
  const cached = faviconForUrl(lookup.maps, tab.url)
  if (!tab.sourceId) return cached
  const arc = lookup.arcSidebarCache.get(arcSidebarCacheKeyForItemId(tab.sourceId))
  if (arc) return arc
  const dia = lookup.diaFaviconCache.get(tab.sourceId)
  if (!dia) return cached
  // Prefer a sharp icon: Dia's own artwork at >= 32 px, then a >= 32 px
  // Chromium bitmap for the page, and only then Dia's small (16 px) image.
  if (dia.width >= PREFERRED_FAVICON_MIN_WIDTH) return dia.dataUrl
  // A sharper Chromium bitmap only wins when previews can carry it; otherwise
  // the usable Dia image would be replaced by one the caller has to drop.
  return cached && cached.length <= SOURCE_FAVICON_MAX_DATA_URL_LENGTH && pngDataUrlWidth(cached) >= PREFERRED_FAVICON_MIN_WIDTH
    ? cached
    : dia.dataUrl
}

/** Best local icon for each imported Dia tab, aligned with `tabs`. Returns plain
 * data so the import worker can post it; oversized images are dropped. */
export function diaFaviconsForImportedTabs(
  context: Pick<SourceFaviconContext, 'profilePath' | 'userDataPath'>,
  tabs: readonly SourceFaviconTab[],
): Array<string | null> {
  const diaFaviconCache = loadDiaFaviconCache(diaUserDataPathForContext(context))
  // Copying and reading the Chromium Favicons database is the expensive part;
  // skip it entirely when Dia's own artwork already covers every tab sharply.
  let lookup: SourceFaviconLookup | undefined
  const chromiumLookup = (): SourceFaviconLookup => (lookup ??= {
    maps: loadFaviconMaps(context.profilePath),
    arcSidebarCache: new Map<string, string>(),
    diaFaviconCache,
  })
  return tabs.map((tab) => {
    const dia = tab.sourceId ? diaFaviconCache.get(tab.sourceId) : undefined
    const favicon = dia && dia.width >= PREFERRED_FAVICON_MIN_WIDTH
      ? dia.dataUrl
      : faviconForImportedTab(tab, chromiumLookup())
    return favicon && favicon.length <= SOURCE_FAVICON_MAX_DATA_URL_LENGTH ? favicon : null
  })
}
