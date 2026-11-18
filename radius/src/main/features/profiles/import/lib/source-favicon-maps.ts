import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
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

export type SourceFaviconLookup = {
  maps: SourceFaviconMaps
  arcSidebarCache: Map<string, string>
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
    const rows = queryFaviconCache(dbPath, `
      SELECT icon_mapping.page_url, hex(favicon_bitmaps.image_data) AS image_data_hex
      FROM icon_mapping
      JOIN favicons ON icon_mapping.icon_id = favicons.id
      JOIN favicon_bitmaps ON favicon_bitmaps.icon_id = favicons.id
      WHERE length(favicon_bitmaps.image_data) > 0
      ORDER BY favicon_bitmaps.width DESC
    `)
    for (const row of rows) {
      const pageUrl = String(row.page_url ?? '')
      const imageHex = String(row.image_data_hex ?? '')
      const normalized = normalizeSourceFaviconUrl(pageUrl) ?? pageUrl
      if (!pageUrl || !imageHex || maps.byUrl.has(normalized)) continue
      const dataUrl = `data:image/png;base64,${Buffer.from(imageHex, 'hex').toString('base64')}`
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

export function faviconForUrl(maps: SourceFaviconMaps, url: string): string | undefined {
  const normalized = normalizeSourceFaviconUrl(url) ?? url
  return maps.byUrl.get(normalized)
    ?? maps.byOrigin.get(originForUrl(url) ?? '')
    ?? maps.byHost.get(hostForUrl(url) ?? '')
}

export function createSourceFaviconLookup(context: SourceFaviconContext): SourceFaviconLookup {
  return {
    maps: loadFaviconMaps(context.profilePath),
    arcSidebarCache: context.browser === 'arc'
      ? loadArcSidebarFaviconCache(context.userDataPath)
      : new Map<string, string>(),
  }
}

export function faviconForImportedTab(
  tab: SourceFaviconTab,
  lookup: SourceFaviconLookup,
): string | undefined {
  return tab.sourceId
    ? lookup.arcSidebarCache.get(arcSidebarCacheKeyForItemId(tab.sourceId)) ?? faviconForUrl(lookup.maps, tab.url)
    : faviconForUrl(lookup.maps, tab.url)
}
