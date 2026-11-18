import { readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { ImportCandidate } from './flow'
import type { DiscoveredBrowserImportProfile } from '@shared/profiles/contracts'
import { defaultSpaceLook, type SpaceLook } from '@shared/profiles/space-look'
import { isProfileColorId } from '@shared/profiles/palette'

/** Dia stores named themes, not Chromium's profile highlight color. Match the
 * source hue to Radius's native palette; the two apps render tint differently. */
export function diaSpaceLook(theme: string | undefined): SpaceLook | undefined {
  const name = theme?.toLowerCase()
  const color = name === 'neutral' ? 'graphite' : name === 'yellow' ? 'amber'
    : name === 'red' ? 'crimson' : name
  if (isProfileColorId(color)) return defaultSpaceLook(color)
  const hex = importColor(theme)
  return hex ? { ...defaultSpaceLook(), colors: [{ hex, x: 0.38, y: 0.25 }] } : undefined
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
export function importColor(value: unknown): string | undefined {
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value))
    return value.toUpperCase()
  if (typeof value === 'number' && Number.isFinite(value))
    return `#${((value >>> 0) & 0xffffff).toString(16).padStart(6, '0').toUpperCase()}`
  const c = record(value)
  const parts = [c.red ?? c.r, c.green ?? c.g, c.blue ?? c.b]
  if (parts.every((n) => typeof n === 'number' && n >= 0 && n <= 1))
    return (
      '#' +
      parts
        .map((n) =>
          Math.round(Number(n) * 255)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
        .toUpperCase()
    )
  return undefined
}
export function arcSpaceAppearance(
  root: unknown,
  id: string,
): { color?: string; icon?: string } {
  const queue: unknown[] = [root]
  for (let index = 0; index < queue.length && index < 100000; index++) {
    const item = queue[index]
    if (!item || typeof item !== 'object') continue
    const row = record(item),
      custom = record(row.customInfo)
    if (row.id === id || row.uuid === id) {
      const theme = record(row.windowTheme ?? custom.windowTheme)
      const icon =
        record(record(custom.iconType).emoji_v2)._0 ??
        record(record(row.iconType).emoji_v2)._0 ??
        record(record(custom.iconType).emoji)._0
      const color = importColor(
          record(theme.primaryColor).color ??
            theme.primaryColor ??
            theme.primaryColorComponents,
        )
      if (!color && typeof icon !== 'string') {
        queue.push(...Object.values(row))
        continue // A tab or reference can share an id with the full Space record.
      }
      return {
        color,
        ...(typeof icon === 'string' ? { icon } : {}),
      }
    }
    if (Object.hasOwn(row, id) && row[id] && typeof row[id] === 'object')
      queue.push({ ...record(row[id]), id })
    queue.push(...Object.values(row))
  }
  return {}
}
export async function addImportAppearance(
  candidate: ImportCandidate,
): Promise<ImportCandidate> {
  const original = candidate.data as DiscoveredBrowserImportProfile | undefined
  const root = original?.userDataPath ?? dirname(candidate.profilePath)
  try {
    if (candidate.source === 'arc' && original?.workspaceId) {
      const sidebar = await readFile(
        join(dirname(root), 'StorableSidebar.json'),
        'utf8',
      ).catch(() => readFile(join(root, 'StorableSidebar.json'), 'utf8'))
      return {
        ...candidate,
        ...arcSpaceAppearance(JSON.parse(sidebar), original.workspaceId),
      }
    }
    // Dia's actual Space theme comes from its consented encrypted tab tree;
    // Chromium's profile highlight is not the same color.
    if (candidate.source === 'dia') return candidate
    const state = JSON.parse(await readFile(join(root, 'Local State'), 'utf8'))
    return {
      ...candidate,
      color: importColor(
        state.profile?.info_cache?.[basename(candidate.profilePath)]
          ?.profile_highlight_color,
      ),
    }
  } catch {
    return candidate
  }
}
