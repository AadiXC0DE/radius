const MAX_TAB_TITLE_OVERRIDE_LENGTH = 160

function recordValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function cloneJsonValue(value: unknown): unknown {
  if (value === undefined) return undefined
  try {
    return JSON.parse(JSON.stringify(value)) as unknown
  } catch {
    return undefined
  }
}

export function normalizeTabTitleOverride(title: string | null | undefined): string | null {
  const normalized = title?.trim().replace(/\s+/g, ' ').slice(0, MAX_TAB_TITLE_OVERRIDE_LENGTH)
  return normalized || null
}

export function tabTitleOverrideFromMetadata(metadata: unknown): string | null {
  const tab = recordValue(recordValue(recordValue(metadata)?.sol)?.tab)
  return normalizeTabTitleOverride(typeof tab?.titleOverride === 'string' ? tab.titleOverride : null)
}

export function metadataWithTabTitleOverride(
  metadata: unknown,
  title: string | null | undefined,
): unknown | undefined {
  const cloned = cloneJsonValue(metadata)
  const clonedRecord = recordValue(cloned)
  const base = clonedRecord ? { ...clonedRecord } : {}
  const existingSol = recordValue(base.sol)
  const sol = existingSol ? { ...existingSol } : {}
  const existingTab = recordValue(sol.tab)
  const tab = existingTab ? { ...existingTab } : {}
  const titleOverride = normalizeTabTitleOverride(title)

  if (titleOverride) {
    tab.titleOverride = titleOverride
  } else {
    delete tab.titleOverride
  }

  if (Object.keys(tab).length > 0) {
    sol.tab = tab
  } else {
    delete sol.tab
  }

  if (Object.keys(sol).length > 0) {
    base.sol = sol
  } else {
    delete base.sol
  }

  return Object.keys(base).length > 0 ? base : undefined
}
