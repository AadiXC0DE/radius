import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(repoRoot, '..')

const EXPECTED_RADIUS_PERMISSION_KINDS = [
  'geolocation',
  'notifications',
  'camera',
  'microphone',
  'display-capture',
  'clipboard-read',
  'local-fonts',
  'window-management',
  'persistent-storage',
  'storage-access',
  'automatic-fullscreen',
  'keyboard-lock',
  'protocol-handler',
  'midi-sysex',
  'idle-detection',
  'wake-lock-screen',
  'sensors',
  'background-sync',
  'background-fetch',
] as const

const CONTENT_SETTING_BACKED_KINDS: Record<string, {
  group: string
  permissionType: string
}> = {
  geolocation: { group: 'location', permissionType: 'GEOLOCATION' },
  notifications: { group: 'notifications', permissionType: 'NOTIFICATIONS' },
  camera: { group: 'media-stream-camera', permissionType: 'VIDEO_CAPTURE' },
  microphone: { group: 'media-stream-mic', permissionType: 'AUDIO_CAPTURE' },
  'clipboard-read': { group: 'clipboard', permissionType: 'CLIPBOARD_READ_WRITE' },
  'local-fonts': { group: 'local-fonts', permissionType: 'LOCAL_FONTS' },
  'window-management': { group: 'window-management', permissionType: 'WINDOW_MANAGEMENT' },
  'persistent-storage': { group: 'persistent-storage', permissionType: 'PERSISTENT_STORAGE' },
  'storage-access': { group: 'storage-access', permissionType: 'STORAGE_ACCESS_GRANT' },
  'automatic-fullscreen': { group: 'automatic-fullscreen', permissionType: 'AUTOMATIC_FULLSCREEN' },
  'keyboard-lock': { group: 'keyboard-lock', permissionType: 'KEYBOARD_LOCK' },
  'midi-sysex': { group: 'midi-sysex', permissionType: 'MIDI_SYSEX' },
  'idle-detection': { group: 'idle-detection', permissionType: 'IDLE_DETECTION' },
  'wake-lock-screen': { group: 'wake-lock-screen', permissionType: 'WAKE_LOCK_SCREEN' },
  sensors: { group: 'sensors', permissionType: 'SENSORS' },
  'background-sync': { group: 'background-sync', permissionType: 'BACKGROUND_SYNC' },
  'background-fetch': { group: 'background-fetch', permissionType: 'BACKGROUND_FETCH' },
}

const CONTENT_SETTING_TYPE_ALIASES: Record<string, string> = {
  'clipboard-read': 'clipboard-read-write',
  geolocation: 'geolocation',
  notifications: 'notifications',
  camera: 'media-stream-camera',
  microphone: 'media-stream-mic',
}

function readSource(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

function resolveWorkspaceSource(relativePath: string): string {
  const primary = resolve(workspaceRoot, relativePath)
  if (existsSync(primary)) return primary
  const electronPrefix = 'electron-dev/src/'
  const configuredElectronSourceRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT?.trim()
  if (configuredElectronSourceRoot && relativePath.startsWith(electronPrefix)) {
    const configured = resolve(
      configuredElectronSourceRoot,
      relativePath.slice(electronPrefix.length),
    )
    if (existsSync(configured)) return configured
  }
  return primary
}

function readWorkspaceSource(relativePath: string): string {
  return readFileSync(resolveWorkspaceSource(relativePath), 'utf8')
}

function skipWhenWorkspaceSourcesMissing(paths: readonly string[]): string | false {
  const missingPath = paths.find((path) => !existsSync(resolveWorkspaceSource(path)))
  return missingPath
    ? `Full Electron source checkout is not available in this workspace. Missing ${missingPath}.`
    : false
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function extractStringArray(source: string, name: string): string[] {
  const match = source.match(new RegExp(`${escapeRegExp(name)}\\s*=\\s*\\[([\\s\\S]*?)\\]`))
  assert.ok(match, `Expected to find ${name}`)
  return Array.from(match[1].matchAll(/['"]([^'"]+)['"]/g), (item) => item[1])
}

function extractNewSetStringArray(source: string, name: string): string[] {
  const match = source.match(new RegExp(`${escapeRegExp(name)}[\\s\\S]*?new Set\\(\\[([\\s\\S]*?)\\]\\)`))
  assert.ok(match, `Expected to find ${name}`)
  return Array.from(match[1].matchAll(/['"]([^'"]+)['"]/g), (item) => item[1])
}

function extractCppStringArray(source: string, name: string): string[] {
  const match = source.match(new RegExp(`${escapeRegExp(name)}\\[\\]\\s*=\\s*\\{([\\s\\S]*?)\\};`))
  assert.ok(match, `Expected to find ${name}`)
  return Array.from(match[1].matchAll(/"([^"]+)"/g), (item) => item[1])
}

function extractRegistryPromptKinds(source: string): Map<string, {
  group: string
  contentSettingsType: string
  backing: string
}> {
  const entries = new Map<string, {
    group: string
    contentSettingsType: string
    backing: string
  }>()
  const entryPattern = /\{\s*"([^"]+)"\s*,\s*ContentSettingsType::([A-Z0-9_]+),([\s\S]*?)\},/g
  for (const match of source.matchAll(entryPattern)) {
    const body = match[3]
    const promptMatch = body.match(/Backing::k(Prompt|Special),\s*"([^"]+)"/)
    if (!promptMatch) continue
    const promptKind = promptMatch[2]
    if (!promptKind.startsWith('permission-')) continue
    entries.set(promptKind.slice('permission-'.length), {
      group: match[1],
      contentSettingsType: match[2],
      backing: promptMatch[1],
    })
  }
  return entries
}

test('Radius permission popover catalog has explicit cross-layer coverage', {
  skip: skipWhenWorkspaceSourcesMissing([
    'electron-dev/src/electron/lib/renderer/content-view/prompt-kinds.ts',
    'electron-dev/src/electron/lib/renderer/content-view/content-view-permissions.ts',
    'electron-dev/src/electron/shell/browser/api/contents_view_prompt_manager.cc',
    'electron-dev/src/electron/shell/browser/api/electron_api_contents_view_host.cc',
    'electron-dev/src/electron/shell/browser/electron_permission_manager.cc',
    'electron-dev/src/electron/shell/browser/permissions/content_settings_registry.cc',
  ]),
}, () => {
  const radiusContracts = readSource('src/shared/permissions/contracts.ts')
  const permissionSession = readSource(
    'src/renderer/features/permissions/renderer-permission-prompt-session.ts',
  )
  const nativePopover = readSource('native/macos-permission-popover/src/permission_popover_bridge.mm')
  const radiusKinds = extractStringArray(radiusContracts, 'PERMISSION_POPOVER_KINDS')

  assert.deepEqual(radiusKinds, [...EXPECTED_RADIUS_PERMISSION_KINDS])

  const promptKinds = new Set(extractStringArray(
    readWorkspaceSource('electron-dev/src/electron/lib/renderer/content-view/prompt-kinds.ts'),
    'PROMPT_KINDS',
  ))
  const allowedPromptKinds = new Set(extractCppStringArray(
    readWorkspaceSource('electron-dev/src/electron/shell/browser/api/contents_view_prompt_manager.cc'),
    'kAllowedPromptKinds',
  ))
  const typedPermissionKinds = new Set(extractNewSetStringArray(
    readWorkspaceSource('electron-dev/src/electron/lib/renderer/content-view/content-view-permissions.ts'),
    'GRADUATED_PERMISSION_KINDS',
  ))
  const registry = extractRegistryPromptKinds(
    readWorkspaceSource('electron-dev/src/electron/shell/browser/permissions/content_settings_registry.cc'),
  )
  const permissionManager = readWorkspaceSource(
    'electron-dev/src/electron/shell/browser/electron_permission_manager.cc',
  )
  const contentsViewHost = readWorkspaceSource(
    'electron-dev/src/electron/shell/browser/api/electron_api_contents_view_host.cc',
  )

  for (const kind of radiusKinds) {
    assert.ok(promptKinds.has(`permission-${kind}`), `${kind} missing from Electron PROMPT_KINDS`)
    assert.ok(allowedPromptKinds.has(`permission-${kind}`), `${kind} missing from C++ kAllowedPromptKinds`)
    assert.match(
      nativePopover,
      new RegExp(`isEqualToString:@"${escapeRegExp(kind)}"`),
      `${kind} missing native popover copy/icon handling`,
    )
  }

  for (const [kind, { group, permissionType }] of Object.entries(CONTENT_SETTING_BACKED_KINDS)) {
    const registryEntry = registry.get(kind)
    assert.ok(registryEntry, `${kind} missing prompt-backed content settings registry entry`)
    assert.equal(registryEntry.group, group)
    assert.equal(registryEntry.backing, 'Prompt')
    assert.match(
      permissionManager,
      new RegExp(`PermissionType::${permissionType}:[\\s\\S]*?return "${escapeRegExp(group)}";`),
      `${kind} missing ContentSettingGroupForPermission mapping`,
    )
    assert.ok(typedPermissionKinds.has(kind), `${kind} missing from cv.permissions typed event set`)

    const radiusContentSettingType = CONTENT_SETTING_TYPE_ALIASES[kind] ?? group
    assert.match(
      permissionSession,
      new RegExp(`(?:'${escapeRegExp(kind)}'|${escapeRegExp(kind)}): '${escapeRegExp(radiusContentSettingType)}'`),
      `${kind} missing Radius content setting persistence mapping`,
    )
  }

  assert.match(
    permissionManager,
    /permission == blink::PermissionType::DISPLAY_CAPTURE\)\s*return "permission-display-capture";/,
    'display-capture should stay explicitly request-scoped in the permission manager',
  )
  assert.ok(typedPermissionKinds.has('display-capture'))
  assert.match(
    contentsViewHost,
    /RequestPrompt\(\s*"permission-protocol-handler"/,
    'protocol-handler should be routed as a special permission prompt',
  )
  assert.match(
    permissionSession,
    /kind === 'protocol-handler'[\s\S]*?accept: response\.decision === 'grant'/,
    'Radius should answer protocol-handler prompts with the accept/proceed response shape',
  )
})
