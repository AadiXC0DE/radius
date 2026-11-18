#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import type { ExtractableBrowser, ExtractProfilesOptions } from './types.js'
import { discoverBrowserProfiles, extractBrowserProfiles } from './profile-extractor.js'
import { toRadiusDiscoverBrowserImportsResult } from './radius-compat.js'

type CliCommand = 'discover' | 'extract' | 'help'

type ParsedCli = {
  command: CliCommand
  options: ExtractProfilesOptions
  outputPath?: string
  pretty: boolean
  summary: boolean
  radiusCompatible: boolean
}

const BROWSERS = new Set<ExtractableBrowser>(['chrome', 'dia', 'arc', 'brave', 'safari', 'firefox'])

function usage(): string {
  return `
profile-extractor <command> [options]

Commands:
  discover                 List extractable browser profiles.
  extract                  Extract selected browser profiles as JSON.

Options:
  --browser <list>         Comma-separated browsers; repeatable.
  --profile-id <id>        Extract only this profile id. Repeatable.
  --home <path>            Override the home directory for tests or fixtures.
  --out <path>             Write JSON to a file instead of stdout.
  --include-live-tabs      Read live app windows/tabs through AppleScript.
  --allow-keychain         Allow Dia encrypted tabs.db pinned-tab extraction.
  --include-secrets        Extract cookies, passwords, and credit cards.
  --include-cookies        Extract decrypted cookies.
  --include-passwords      Extract decrypted saved passwords.
  --include-credit-cards   Extract decrypted local credit cards.
  --safari-archive <path>  Read Safari export .zip Bookmarks.html / History.json.
  --no-preferences         Skip Preferences / Safari preferences.
  --no-bookmarks           Skip bookmarks and bookmark folders.
  --no-history             Skip history records.
  --no-download-history    Skip Chromium download history records.
  --no-autofill            Skip Chromium Web Data autofill counts.
  --no-favicons            Skip favicon records.
  --no-site-storage        Skip site-storage inventory.
  --timeout-ms <number>    AppleScript timeout for --include-live-tabs.
  --summary                Output compact counts instead of full profile data.
  --radius                    Output Radius-compatible discovery JSON.
  --compact                Minified JSON.
  --help                   Show this help.
`.trim()
}

function parseBrowsers(value: string): ExtractableBrowser[] {
  const browsers = value.split(',').map((entry) => entry.trim()).filter(Boolean)
  for (const browser of browsers) {
    if (!BROWSERS.has(browser as ExtractableBrowser)) {
      throw new Error(`Unknown browser "${browser}". Expected one of: ${[...BROWSERS].join(', ')}`)
    }
  }
  return browsers as ExtractableBrowser[]
}

function parseCli(argv: string[]): ParsedCli {
  const [rawCommand = 'help', ...args] = argv
  const command: CliCommand = rawCommand === 'discover' || rawCommand === 'extract'
    ? rawCommand
    : 'help'
  const options: ExtractProfilesOptions = {}
  let outputPath: string | undefined
  let pretty = true
  let summary = false
  let radiusCompatible = false

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    const next = () => {
      const value = args[index + 1]
      if (!value) throw new Error(`${arg} requires a value.`)
      index += 1
      return value
    }

    switch (arg) {
      case '--':
        break
      case '--browser':
      case '--browsers':
        options.browsers = [...new Set([...(options.browsers ?? []), ...parseBrowsers(next())])]
        break
      case '--profile-id':
        options.profileIds = [...(options.profileIds ?? []), next()]
        break
      case '--home':
        options.homeDir = resolve(next())
        break
      case '--out':
        outputPath = resolve(next())
        break
      case '--include-live-tabs':
        options.includeLiveTabs = true
        break
      case '--allow-keychain':
        options.allowKeychainAccess = true
        break
      case '--include-secrets':
        options.includeCookies = true
        options.includePasswords = true
        options.includeCreditCards = true
        options.allowKeychainAccess = true
        break
      case '--include-cookies':
        options.includeCookies = true
        break
      case '--include-passwords':
        options.includePasswords = true
        break
      case '--include-credit-cards':
        options.includeCreditCards = true
        break
      case '--safari-archive':
        options.safariArchivePath = resolve(next())
        break
      case '--no-preferences':
        options.includePreferences = false
        break
      case '--no-bookmarks':
        options.includeBookmarks = false
        break
      case '--no-history':
        options.includeHistory = false
        break
      case '--no-download-history':
        options.includeDownloadHistory = false
        break
      case '--no-autofill':
        options.includeAutofill = false
        break
      case '--no-favicons':
        options.includeFavicons = false
        break
      case '--no-site-storage':
        options.includeSiteStorage = false
        break
      case '--timeout-ms': {
        const timeout = Number(next())
        if (!Number.isFinite(timeout) || timeout <= 0) throw new Error('--timeout-ms must be a positive number.')
        options.osascriptTimeoutMs = timeout
        break
      }
      case '--compact':
        pretty = false
        break
      case '--pretty':
        pretty = true
        break
      case '--summary':
        summary = true
        break
      case '--radius':
        radiusCompatible = true
        break
      case '--help':
      case '-h':
        return { command: 'help', options, outputPath, pretty, summary, radiusCompatible }
      default:
        throw new Error(`Unknown option "${arg}".`)
    }
  }

  return {
    command,
    options,
    outputPath,
    pretty,
    summary,
    radiusCompatible,
  }
}

function summarizeExtraction(result: ReturnType<typeof extractBrowserProfiles>) {
  return {
    profiles: result.profiles.map((profile) => ({
      id: `${profile.browser}:${profile.profilePath}${profile.workspaceId ? `:${profile.workspaceId}` : ''}`,
      browser: profile.browser,
      profileName: profile.profileName,
      workspaceName: profile.workspaceName,
      tabs: profile.tabs?.tabs.length ?? 0,
      pinnedTabs: profile.tabs?.tabs.filter((tab) => tab.pinned).length ?? 0,
      tabGroups: profile.tabs?.groups.length ?? 0,
      bookmarks: countBookmarks(profile.bookmarks),
      bookmarkFolders: profile.bookmarkFolders.length,
      history: profile.history?.count,
      downloads: profile.downloadHistory?.count,
      cookies: profile.cookies?.count,
      passwords: profile.passwords?.count,
      creditCards: profile.creditCards?.count,
      autofill: profile.autofill
        ? profile.autofill.formEntryCount +
          profile.autofill.addressCount +
          profile.autofill.creditCardCount +
          profile.autofill.maskedCreditCardCount +
          profile.autofill.plusAddressCount
        : undefined,
      favicons: profile.favicons?.count,
      siteStorage: profile.siteStorage?.count,
      liveWindows: profile.liveWindows?.length,
      warnings: profile.warnings.length,
    })),
    warnings: result.warnings.map((entry) => ({
      code: entry.code,
      browser: entry.browser,
      surface: entry.surface,
      permission: entry.permission,
      requiresUserConsent: entry.requiresUserConsent,
      suggestedAction: entry.suggestedAction,
      path: entry.path,
      message: entry.message,
    })),
  }
}

function countBookmarks(nodes: readonly { type: string; children?: unknown[] }[]): number {
  let count = 0
  for (const node of nodes) {
    if (node.type === 'bookmark') {
      count += 1
    } else if (Array.isArray(node.children)) {
      count += countBookmarks(node.children as Array<{ type: string; children?: unknown[] }>)
    }
  }
  return count
}

function writeJson(value: unknown, outputPath: string | undefined, pretty: boolean): void {
  const json = `${JSON.stringify(value, null, pretty ? 2 : 0)}\n`
  if (!outputPath) {
    process.stdout.write(json)
    return
  }
  mkdirSync(dirname(outputPath), { recursive: true })
  writeFileSync(outputPath, json)
}

async function main(): Promise<void> {
  const parsed = parseCli(process.argv.slice(2))
  if (parsed.command === 'help') {
    process.stdout.write(`${usage()}\n`)
    return
  }

  if (parsed.command === 'discover') {
    const result = discoverBrowserProfiles(parsed.options)
    writeJson(parsed.radiusCompatible ? toRadiusDiscoverBrowserImportsResult(result) : result, parsed.outputPath, parsed.pretty)
    return
  }

  const result = extractBrowserProfiles(parsed.options)
  writeJson(parsed.summary ? summarizeExtraction(result) : result, parsed.outputPath, parsed.pretty)
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.stderr.write(`${usage()}\n`)
  process.exitCode = 1
})
