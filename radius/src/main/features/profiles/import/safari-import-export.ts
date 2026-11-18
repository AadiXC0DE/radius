// Adapted from Ardia SafariExport (Apache-2.0), Copyright 2026 Mantra Patel.
// Reference 7680d16979b3df05ea568933516e5fe4bfdcd540. Radius: consent before payload
// reads; source-file identity rather than display-name merging; explicit unsupported kinds.
import { basename, dirname, extname, resolve } from 'node:path'
import { safariExportFiles, type SafariExportFile } from './safari-import-files'
import { parseBookmarksHtml, parseHistoryJson, parsePasswordsCsv, parseSafariSessionPlist } from './safari-import-parsers'
import { safariCheckCancelled, safariRecord, type SafariImportData, type SafariReadOptions, type SafariImportKind, type SafariSourceProfile } from './safari-import-model'
export { parseBookmarksHtml, parseHistoryJson, parsePasswordsCsv } from './safari-import-parsers'

function profileLabel(name: string): string | undefined {
  const stem = basename(name, extname(name))
  const match = stem.match(/^[^_]+?(?: - |_)\s*(.+)$/)
  return match?.[1].trim() || undefined
}

function jsonKind(type: string): SafariImportKind | undefined {
  if (type === 'payment_cards' || type === 'creditCards') return 'creditCards'
  if (type === 'history' || type === 'extensions' || type === 'tabs') return type
  return undefined
}

/** Exposed separately so tests and adapters can supply bounded, already-owned bytes. */
export function parseSafariExportFiles(files: readonly SafariExportFile[], options: SafariReadOptions & { sourceId: string }): SafariImportData {
  const data: SafariImportData = { sourceId: options.sourceId, profiles: [], bookmarks: [], passwords: [], warnings: [] }
  const found = new Set<SafariImportKind>()
  const selected = (kind: SafariImportKind): boolean => options.stores[kind] === true
  let recognised = false
  const multipleDirectories = new Set(files.map(file => dirname(file.name))).size > 1
  function newProfile(file: SafariExportFile, ordinal: number, top: Record<string, unknown>): SafariSourceProfile {
    const metadata = safariRecord(top.metadata)
    const representedId = typeof metadata.profile_id === 'string' ? metadata.profile_id : undefined
    // Only explicit IDs can join records; display names and URLs never establish ownership.
    const id = representedId ? `${options.sourceId}:profile:${JSON.stringify([dirname(file.name), representedId])}` : `${options.sourceId}:entry:${ordinal}:${file.name}`
    let profile = representedId ? data.profiles.find(p => p.sourceId === id) : undefined
    if (!profile) {
      profile = { sourceId: id, name: typeof metadata.profile_name === 'string' ? metadata.profile_name : profileLabel(file.name), sourcePath: file.name, bookmarks: [], history: [], tabs: [], extensions: [] }
      data.profiles.push(profile)
    }
    return profile
  }
  files.forEach((file, ordinal) => {
    safariCheckCancelled(options.signal)
    if (file.name.split('/').some(part => part.startsWith('.') || part === '__MACOSX')) return
    const sourceExtension = extname(file.name)
    const extension = sourceExtension.toLowerCase()
    const stem = basename(file.name, sourceExtension).toLowerCase()
    let knownKind: SafariImportKind | undefined = extension === '.csv' ? 'passwords' : extension === '.htm' || extension === '.html' ? 'bookmarks' : /^history(?:$|_| - )/.test(stem) ? 'history' : /^extensions(?:$|_| - )/.test(stem) ? 'extensions' : /^paymentcards(?:$|_| - )/.test(stem) ? 'creditCards' : /^tabs(?:$|_| - )/.test(stem) ? 'tabs' : undefined
    if (knownKind) { recognised = true; found.add(knownKind); if (!selected(knownKind)) return }
    // A disk/ZIP descriptor can inspect the metadata without materializing any
    // payload strings. Caller-provided read-only descriptors are not opened to
    // guess their kind. Known deselected files and known card files stay unread.
    let inspectedKind: SafariImportKind | undefined
    if (extension === '.json' && knownKind !== 'creditCards' && file.inspectJsonType
      && (['history', 'tabs', 'extensions', 'creditCards'] as const).some(selected)) {
      try {
        const type = file.inspectJsonType()
        if (type !== undefined) {
          inspectedKind = jsonKind(type)
          if (!inspectedKind) throw new Error('Unsupported Safari JSON kind')
          knownKind = inspectedKind
          recognised = true; found.add(knownKind)
          if (!selected(knownKind)) return
        }
      } catch {
        data.warnings.push({ kind: knownKind ?? 'history', code: 'unreadable', sourceId: `${options.sourceId}:entry:${ordinal}`, message: 'Safari JSON metadata is damaged, ambiguous, encrypted, or unsupported; its payload was not imported.' })
        return
      }
    }
    if (!knownKind) {
      data.warnings.push({ kind: 'bookmarks', code: 'unsupported', sourceId: `${options.sourceId}:entry:${ordinal}`, message: 'An unrecognized Safari export file was not read.' })
      return
    }
    let kind: SafariImportKind = knownKind ?? 'history'
    const report = (message: string): void => { data.warnings.push({ kind, code: 'invalid-record', sourceId: `${options.sourceId}:entry:${ordinal}`, message }) }
    try {
      // Cards are not decrypted, parsed into secret strings, or counted without a writer.
      if (knownKind === 'creditCards') {
        data.warnings.push({ kind, code: 'unsupported', message: 'Safari payment cards were skipped: no safe Radius card writer is available.' })
        return
      }
      const bytes = file.read()
      try {
        const text = bytes.toString('utf8').replace(/^\uFEFF/, '')
        if (kind === 'bookmarks' && extension !== '.json') {
          if (!/NETSCAPE-Bookmark-file/i.test(text)) throw new Error('Not a Netscape bookmark export.')
          const nodes = parseBookmarksHtml(text, `${options.sourceId}:entry:${ordinal}`, report)
          if (profileLabel(file.name) || multipleDirectories) newProfile(file, ordinal, {}).bookmarks.push(...nodes)
          else data.bookmarks.push(...nodes)
        } else if (extension === '.csv') {
          const passwords = parsePasswordsCsv(text, report)
          if (profileLabel(file.name) || multipleDirectories) newProfile(file, ordinal, {}).passwords = passwords
          else data.passwords.push(...passwords)
          // Native password writer only accepts origin/username/password, never claim OTP/notes parity.
          if (/\b(?:notes?|otpauth|httprealm|timecreated|timelastused)\b/i.test(text.split(/\r?\n/, 1)[0])) data.warnings.push({ kind: 'passwords', code: 'unsupported', message: 'Safari password notes, OTP, realm and timestamp metadata are not supported by the Radius password writer.' })
        } else {
          const top = safariRecord(JSON.parse(text))
          const type = safariRecord(top.metadata).data_type ?? (top.history !== undefined ? 'history' : top.extensions !== undefined ? 'extensions' : top.payment_cards !== undefined ? 'payment_cards' : top.SessionWindows !== undefined ? 'tabs' : '')
          if (inspectedKind && jsonKind(String(type)) !== inspectedKind) throw new Error('Safari JSON kind changed after metadata inspection.')
          if (type === 'payment_cards' || type === 'creditCards') {
            found.add('creditCards'); recognised = true
            if (selected('creditCards')) data.warnings.push({ kind: 'creditCards', code: 'unsupported', message: 'Safari payment cards were skipped: no safe Radius card writer is available.' })
            return
          }
          if (type !== 'history' && type !== 'extensions' && type !== 'tabs') throw new Error('Unsupported Safari JSON schema.')
          kind = type
          found.add(kind); recognised = true
          if (!selected(kind)) return
          if (kind === 'extensions' && !Array.isArray(top.extensions)) throw new Error('Invalid Safari extensions schema.')
          const profile = newProfile(file, ordinal, top)
          if (kind === 'history') profile.history.push(...parseHistoryJson(text, `${options.sourceId}:entry:${ordinal}`, report))
          if (kind === 'tabs') profile.tabs.push(...parseSafariSessionPlist(top, `${options.sourceId}:entry:${ordinal}`, report))
          if (kind === 'extensions') {
            profile.extensions.push(...(top.extensions as unknown[]).flatMap(value => typeof safariRecord(value).display_name === 'string' ? [safariRecord(value).display_name as string] : []))
            data.warnings.push({ kind, code: 'unsupported', sourceId: profile.sourceId, message: 'Safari extension names are inventory only; Safari extensions cannot be installed as Chromium extensions.' })
          }
        }
      } finally { bytes.fill(0) }
    } catch {
      data.warnings.push({ kind, code: 'unreadable', sourceId: `${options.sourceId}:entry:${ordinal}`, message: `A Safari ${kind} export entry could not be read (damaged, encrypted, or unsupported schema). Other entries were retained.` })
    }
  })
  if (!recognised) throw new Error('No recognized Safari export data was found.')
  for (const kind of ['bookmarks', 'history', 'passwords', 'tabs', 'extensions', 'creditCards', 'cookies'] as const) {
    if (selected(kind) && !found.has(kind)) data.warnings.push({ kind, code: kind === 'cookies' ? 'unsupported' : 'missing', message: kind === 'cookies' ? 'Safari exports do not contain supported cookie data.' : `Safari export did not include supported ${kind} data.` })
  }
  for (const kind of ['tabGroups', 'autofill', 'preferences', 'siteStorage', 'favicons', 'downloadHistory'] as const) if (options.stores[kind]) data.warnings.push({ kind, code: 'unsupported', message: `Safari export ${kind} is unsupported by this reader; no successful import is claimed.` })
  safariCheckCancelled(options.signal)
  return data
}

export function readSafariExport(options: SafariReadOptions & { sourcePath: string }): SafariImportData {
  safariCheckCancelled(options.signal)
  return parseSafariExportFiles(safariExportFiles(options.sourcePath), { ...options, sourceId: `safari:export:${resolve(options.sourcePath)}` })
}
