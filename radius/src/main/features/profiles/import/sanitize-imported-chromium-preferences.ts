import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function containsInternalContentSettingScheme(value: string): boolean {
  const normalized = value.toLowerCase()
  return normalized.includes('chrome://') || normalized.includes('devtools://')
}

function hasInternalContentSettingPattern(value: unknown): boolean {
  if (!isRecord(value)) return false
  return ['primary_pattern', 'secondary_pattern'].some((field) => {
    const pattern = value[field]
    return typeof pattern === 'string' && containsInternalContentSettingScheme(pattern)
  })
}

function sanitizeContentSettingsValue(value: unknown): number {
  if (Array.isArray(value)) {
    let removedCount = 0
    for (let index = value.length - 1; index >= 0; index -= 1) {
      const entry = value[index]
      if (hasInternalContentSettingPattern(entry)) {
        value.splice(index, 1)
        removedCount += 1
      } else {
        removedCount += sanitizeContentSettingsValue(entry)
      }
    }
    return removedCount
  }

  if (!isRecord(value)) return 0
  let removedCount = 0
  for (const [key, child] of Object.entries(value)) {
    if (containsInternalContentSettingScheme(key) || hasInternalContentSettingPattern(child)) {
      delete value[key]
      removedCount += 1
    } else {
      removedCount += sanitizeContentSettingsValue(child)
    }
  }
  return removedCount
}

export function sanitizeImportedChromiumPreferences(profilePath: string): { removedCount: number } {
  const preferencesPath = join(profilePath, 'Preferences')
  const preferences = JSON.parse(readFileSync(preferencesPath, 'utf8')) as JsonRecord
  const profile = isRecord(preferences.profile) ? preferences.profile : null
  const contentSettings = profile && isRecord(profile.content_settings)
    ? profile.content_settings
    : null
  if (!contentSettings) return { removedCount: 0 }

  const removedCount = sanitizeContentSettingsValue(contentSettings)
  if (removedCount > 0) {
    writeFileSync(preferencesPath, JSON.stringify(preferences, null, 2))
  }
  return { removedCount }
}
