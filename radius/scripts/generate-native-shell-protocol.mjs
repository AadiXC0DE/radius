#!/usr/bin/env node

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspect } from 'node:util'

const radiusRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const schemaPath = path.join(radiusRoot, 'src/shared/native-shell/protocol-schema.json')
const typescriptPath = path.join(radiusRoot, 'src/shared/native-shell/protocol.generated.ts')
const swiftPath = path.join(
  radiusRoot,
  'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeShellProtocol.generated.swift',
)
const fixtureDirectory = path.join(
  radiusRoot,
  'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures',
)
const stateFixturePath = path.join(fixtureDirectory, 'native-shell-protocol-state.generated.json')
const intentFixturePath = path.join(fixtureDirectory, 'native-shell-protocol-intents.generated.json')
const checkMode = process.argv.includes('--check')

const schema = JSON.parse(readFileSync(schemaPath, 'utf8'))

function assertStringArray(value, label) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`${label} must be an array of strings`)
  }
  if (new Set(value).size !== value.length) {
    throw new Error(`${label} must not contain duplicates`)
  }
}

function swiftCase(value) {
  const result = value.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(result)) {
    throw new Error(`Cannot represent ${JSON.stringify(value)} as a Swift enum case`)
  }
  const reservedKeywords = new Set([
    'associatedtype', 'class', 'deinit', 'enum', 'extension', 'fileprivate',
    'func', 'import', 'init', 'inout', 'internal', 'let', 'open', 'operator',
    'private', 'precedencegroup', 'protocol', 'public', 'rethrows', 'static',
    'struct', 'subscript', 'typealias', 'var', 'break', 'case', 'continue',
    'default', 'defer', 'do', 'else', 'fallthrough', 'for', 'guard', 'if',
    'in', 'repeat', 'return', 'switch', 'where', 'while', 'as', 'Any',
    'catch', 'false', 'is', 'nil', 'super', 'self', 'Self', 'throw', 'throws',
    'true', 'try', '_',
  ])
  return reservedKeywords.has(result) ? `\`${result}\`` : result
}

function swiftString(value) {
  return JSON.stringify(value)
}

function renderSwiftEnum(name, values) {
  return `public enum ${name}: String, Codable, CaseIterable, Sendable {\n${values
    .map((value) => `  case ${swiftCase(value)} = ${swiftString(value)}`)
    .join('\n')}\n}`
}

function renderSwiftStringArray(values, indentationLevel = 1) {
  if (values.length === 0) return '[]'
  const indentation = '  '.repeat(indentationLevel)
  const itemIndentation = '  '.repeat(indentationLevel + 1)
  return `[\n${values.map((value) => `${itemIndentation}${swiftString(value)},`).join('\n')}\n${indentation}]`
}

function renderSwiftDictionary(entries, indentationLevel = 1) {
  const indentation = '  '.repeat(indentationLevel)
  const entryIndentation = '  '.repeat(indentationLevel + 1)
  return `[\n${entries.map(([key, values]) => (
    `${entryIndentation}${swiftString(key)}: ${renderSwiftStringArray(values, indentationLevel + 1)},`
  )).join('\n')}\n${indentation}]`
}

function renderTypescript(value) {
  return inspect(value, {
    breakLength: 80,
    compact: false,
    depth: null,
    maxArrayLength: null,
  })
}

if (!Number.isInteger(schema.protocolVersion) || schema.protocolVersion < 1) {
  throw new Error('protocolVersion must be a positive integer')
}
if (schema.stateFixture?.protocolVersion !== schema.protocolVersion) {
  throw new Error('stateFixture.protocolVersion must match protocolVersion')
}
for (const [name, value] of Object.entries(schema.channels ?? {})) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`channels.${name} must be a non-empty string`)
  }
}
assertStringArray(schema.commands?.tab, 'commands.tab')
assertStringArray(schema.commands?.group, 'commands.group')
assertStringArray(schema.commands?.bookmarkBar, 'commands.bookmarkBar')
assertStringArray(schema.commands?.pageZoom, 'commands.pageZoom')
assertStringArray(schema.commands?.chatPanel, 'commands.chatPanel')
assertStringArray(schema.commands?.dropPosition, 'commands.dropPosition')
assertStringArray(schema.commands?.commandStatus, 'commands.commandStatus')
assertStringArray(schema.intentEnvelopeFields, 'intentEnvelopeFields')
for (const [name, fields] of Object.entries(schema.models ?? {})) {
  assertStringArray(fields, `models.${name}`)
}
if (!Array.isArray(schema.intents) || schema.intents.length === 0) {
  throw new Error('intents must be a non-empty array')
}
const intentActions = schema.intents.map((intent) => intent.action)
assertStringArray(intentActions, 'intent actions')
for (const intent of schema.intents) {
  assertStringArray(intent.fields, `intent ${intent.action}.fields`)
  assertStringArray(intent.optionalFields ?? [], `intent ${intent.action}.optionalFields`)
  assertStringArray(intent.nullableFields ?? [], `intent ${intent.action}.nullableFields`)
  if (!intent.example || typeof intent.example !== 'object' || Array.isArray(intent.example)) {
    throw new Error(`intent ${intent.action}.example must be an object`)
  }
  const exampleFields = Object.keys(intent.example)
  const requiredFields = intent.fields.filter((field) => !(intent.optionalFields ?? []).includes(field))
  const missing = requiredFields.filter((field) => !exampleFields.includes(field))
  if (missing.length > 0) {
    throw new Error(`intent ${intent.action}.example is missing ${missing.join(', ')}`)
  }
}

const intentFields = Object.fromEntries(schema.intents.map((intent) => [intent.action, intent.fields]))
const optionalIntentFields = Object.fromEntries(
  schema.intents
    .filter((intent) => (intent.optionalFields ?? []).length > 0)
    .map((intent) => [intent.action, intent.optionalFields]),
)
const nullableIntentFields = Object.fromEntries(
  schema.intents
    .filter((intent) => (intent.nullableFields ?? []).length > 0)
    .map((intent) => [intent.action, intent.nullableFields]),
)
const intentFixtures = schema.intents.map((intent, index) => ({
  protocolVersion: schema.protocolVersion,
  commandId: `protocol-fixture-${index + 1}`,
  sourceRevision: schema.stateFixture.revision,
  sourceNativeRevision: schema.stateFixture.nativeRevision,
  sourceNativeLayoutRevision: schema.stateFixture.nativeLayoutRevision,
  shellId: 'shell-contract-fixture',
  action: intent.action,
  ...intent.example,
}))

const typescript = `// Generated by scripts/generate-native-shell-protocol.mjs from protocol-schema.json. Do not edit.
export const NATIVE_BROWSER_SHELL_PROTOCOL_VERSION = ${schema.protocolVersion} as const

export const NATIVE_BROWSER_SHELL_SHOW_CHANNEL = ${renderTypescript(schema.channels.show)}
export const NATIVE_BROWSER_SHELL_UPDATE_CHANNEL = ${renderTypescript(schema.channels.update)}
export const NATIVE_BROWSER_SHELL_HIDE_CHANNEL = ${renderTypescript(schema.channels.hide)}
export const NATIVE_BROWSER_SHELL_INTENT_EVENT = ${renderTypescript(schema.channels.intent)}
export const NATIVE_BROWSER_SHELL_COMMAND_RESULT_CHANNEL = ${renderTypescript(schema.channels.commandResult)}
export const NATIVE_BROWSER_SHELL_VIEWPORT_DIAGNOSTICS_CHANNEL = ${renderTypescript(schema.channels.viewportDiagnostics)}

export const NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH = ${schema.defaults.sidebarWidth}
export const NATIVE_BROWSER_SHELL_SIDEBAR_MINIMUM_WIDTH = ${schema.defaults.sidebarMinimumWidth}
export const NATIVE_BROWSER_SHELL_NAVIGATION_CONTROLS_WIDTH = ${schema.defaults.navigationControlsWidth}
export const NATIVE_BROWSER_SHELL_NAVIGATION_CONTROLS_HEIGHT = ${schema.defaults.navigationControlsHeight}

export const NATIVE_BROWSER_SHELL_TAB_COMMANDS = ${renderTypescript(schema.commands.tab)} as const
export const NATIVE_BROWSER_SHELL_GROUP_COMMANDS = ${renderTypescript(schema.commands.group)} as const
export const NATIVE_BROWSER_SHELL_BOOKMARK_BAR_COMMANDS = ${renderTypescript(schema.commands.bookmarkBar)} as const
export const NATIVE_BROWSER_SHELL_PAGE_ZOOM_COMMANDS = ${renderTypescript(schema.commands.pageZoom)} as const
export const NATIVE_BROWSER_SHELL_CHAT_PANEL_COMMANDS = ${renderTypescript(schema.commands.chatPanel)} as const
export const NATIVE_BROWSER_SHELL_DROP_POSITIONS = ${renderTypescript(schema.commands.dropPosition)} as const
export const NATIVE_BROWSER_SHELL_COMMAND_STATUSES = ${renderTypescript(schema.commands.commandStatus)} as const
export const NATIVE_BROWSER_SHELL_INTENT_ACTIONS = ${renderTypescript(intentActions)} as const
export const NATIVE_BROWSER_SHELL_MODEL_FIELDS = ${renderTypescript(schema.models)} as const
export const NATIVE_BROWSER_SHELL_INTENT_ENVELOPE_FIELDS = ${renderTypescript(schema.intentEnvelopeFields)} as const
export const NATIVE_BROWSER_SHELL_INTENT_FIELDS = ${renderTypescript(intentFields)} as const
export const NATIVE_BROWSER_SHELL_OPTIONAL_INTENT_FIELDS = ${renderTypescript(optionalIntentFields)} as const
export const NATIVE_BROWSER_SHELL_NULLABLE_INTENT_FIELDS = ${renderTypescript(nullableIntentFields)} as const
`

const swift = `// Generated by scripts/generate-native-shell-protocol.mjs from protocol-schema.json. Do not edit.
import Foundation

public enum RadiusNativeShellProtocol {
  public static let version = ${schema.protocolVersion}
  public static let sidebarWidth: Double = ${schema.defaults.sidebarWidth}
  public static let sidebarMinimumWidth: Double = ${schema.defaults.sidebarMinimumWidth}
  public static let navigationControlsWidth: Double = ${schema.defaults.navigationControlsWidth}
  public static let navigationControlsHeight: Double = ${schema.defaults.navigationControlsHeight}
  public static let modelFields: [String: [String]] = ${renderSwiftDictionary(Object.entries(schema.models), 1)}
  public static let intentEnvelopeFields: [String] = ${renderSwiftStringArray(schema.intentEnvelopeFields, 1)}
  public static let intentFields: [String: [String]] = ${renderSwiftDictionary(Object.entries(intentFields), 1)}
}

${renderSwiftEnum('RadiusNativeIntentAction', intentActions)}

${renderSwiftEnum('RadiusNativeTabCommand', schema.commands.tab)}

${renderSwiftEnum('RadiusNativeGroupCommand', schema.commands.group)}

${renderSwiftEnum('RadiusNativeBookmarkBarCommand', schema.commands.bookmarkBar)}

${renderSwiftEnum('RadiusNativePageZoomCommand', schema.commands.pageZoom)}

${renderSwiftEnum('RadiusNativeChatPanelCommand', schema.commands.chatPanel)}

${renderSwiftEnum('RadiusNativeDropPosition', schema.commands.dropPosition)}

${renderSwiftEnum('RadiusNativeCommandStatus', schema.commands.commandStatus)}
`

const outputs = new Map([
  [typescriptPath, typescript],
  [swiftPath, swift],
  [stateFixturePath, `${JSON.stringify(schema.stateFixture, null, 2)}\n`],
  [intentFixturePath, `${JSON.stringify(intentFixtures, null, 2)}\n`],
])

if (checkMode) {
  const stale = [...outputs].flatMap(([outputPath, expected]) => {
    try {
      return readFileSync(outputPath, 'utf8') === expected ? [] : [outputPath]
    } catch {
      return [outputPath]
    }
  })
  if (stale.length > 0) {
    console.error('Native shell protocol outputs are stale.')
    console.error('Run `pnpm generate:native-shell-protocol` in radius/ and commit the result.')
    console.error(stale.map((value) => path.relative(radiusRoot, value)).join('\n'))
    process.exit(1)
  }
  console.log(`Native shell protocol v${schema.protocolVersion} outputs are in sync`)
} else {
  for (const [outputPath, contents] of outputs) {
    mkdirSync(path.dirname(outputPath), { recursive: true })
    writeFileSync(outputPath, contents)
  }
  console.log(`Generated native shell protocol v${schema.protocolVersion}`)
}
