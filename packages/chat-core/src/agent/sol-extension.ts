import type { ToolKind, ToolProtocol } from './types'

export const SOL_EXTENSION_PROTOCOL = 'sol.extension' as const
export const SOL_EXTENSION_API_VERSION = 1 as const

export type SolExtensionProtocol = typeof SOL_EXTENSION_PROTOCOL
export type SolExtensionApiVersion = typeof SOL_EXTENSION_API_VERSION

export type SolMaybePromise<T> = T | Promise<T>

export interface SolDisposable {
  dispose(): void
}

export type SolExtensionPermission =
  | 'agent.pi-extension'
  | 'agent.runtime'
  | 'agent.tools'
  | 'agent.context'
  | 'agent.providers'
  | 'agent.compaction'
  | 'filesystem.read'
  | 'filesystem.write'
  | 'shell'
  | 'shell.run'
  | 'shell.approve'
  | 'network'
  | 'network.request'
  | 'browser.tabs.read'
  | 'browser.tabs.write'
  | 'browser.page.read'
  | 'browser.page.write'
  | 'browser.page.inject'
  | 'browser.navigation'
  | 'git'
  | 'mcp'
  | 'secrets'
  | 'ui.renderers'
  | 'ui.panels'
  | 'ui.commands'
  | (string & {})

export type SolExtensionTrustLevel = 'builtin' | 'workspace' | 'user' | 'marketplace'

export const SOL_PERMISSION_IMPLICATIONS: Partial<
  Record<SolExtensionPermission, readonly SolExtensionPermission[]>
> = {
  shell: ['shell.run', 'shell.approve'],
  network: ['network.request'],
  'browser.page.write': ['browser.page.inject', 'browser.navigation'],
}

export interface SolExtensionEntrypoint {
  path: string
  exportName?: string
}

export type SolRendererSlot =
  | 'assistant'
  | 'reasoning'
  | 'interleaved'
  | 'tool'
  | 'system'
  | 'error'
  | 'log'
  | `tool.kind.${ToolKind}`
  | `tool.protocol.${ToolProtocol}`
  | `tool.name.${string}`

export interface SolPiExtensionContribution {
  entry: SolExtensionEntrypoint
  config?: Record<string, unknown>
  permissions?: SolExtensionPermission[]
}

export interface SolAgentExtensionContribution {
  pi?: SolPiExtensionContribution
}

export interface SolUiRendererContributionManifest {
  slot: SolRendererSlot
  entry?: SolExtensionEntrypoint
  priority?: number
  permissions?: SolExtensionPermission[]
}

export interface SolUiPanelContribution {
  id: string
  title: string
  entry: SolExtensionEntrypoint
  placement?: 'right-sidebar' | 'bottom-drawer' | 'modal' | 'tab'
  permissions?: SolExtensionPermission[]
}

export interface SolUiCommandContribution {
  id: string
  title: string
  entry?: SolExtensionEntrypoint
  source?: 'command-palette' | 'composer' | 'context-menu'
  shortcut?: string
  permissions?: SolExtensionPermission[]
}

export interface SolUiExtensionContribution {
  renderers?: SolUiRendererContributionManifest[]
  panels?: SolUiPanelContribution[]
  commands?: SolUiCommandContribution[]
}

export interface SolExtensionManifest {
  protocol: SolExtensionProtocol
  apiVersion: SolExtensionApiVersion
  id: string
  name: string
  version?: string
  description?: string
  publisher?: string
  trustLevel?: SolExtensionTrustLevel
  permissions: SolExtensionPermission[]
  agent?: SolAgentExtensionContribution
  ui?: SolUiExtensionContribution
  metadata?: Record<string, unknown>
}

export type SolExtensionManifestInput =
  Omit<SolExtensionManifest, 'protocol' | 'apiVersion' | 'permissions'> &
  Partial<Pick<SolExtensionManifest, 'protocol' | 'apiVersion' | 'permissions'>>

export function defineSolExtensionManifest<T extends SolExtensionManifestInput>(
  extension: T,
): T & SolExtensionManifest {
  const manifest = {
    ...extension,
    protocol: extension.protocol ?? SOL_EXTENSION_PROTOCOL,
    apiVersion: extension.apiVersion ?? SOL_EXTENSION_API_VERSION,
    permissions: extension.permissions ?? [],
  } as T & SolExtensionManifest

  assertSolExtensionManifest(manifest)
  return manifest
}

export function assertSolExtensionManifest(manifest: SolExtensionManifest): void {
  if (manifest.protocol !== SOL_EXTENSION_PROTOCOL) {
    throw new Error(`Unsupported Radius extension protocol: ${String(manifest.protocol)}`)
  }
  if (manifest.apiVersion !== SOL_EXTENSION_API_VERSION) {
    throw new Error(`Unsupported Radius extension apiVersion: ${String(manifest.apiVersion)}`)
  }
  if (!manifest.id.trim()) {
    throw new Error('Radius extension id is required')
  }
  if (!manifest.name.trim()) {
    throw new Error('Radius extension name is required')
  }
}

export function hasSolPiExtension(manifest: SolExtensionManifest): boolean {
  return Boolean(manifest.agent?.pi?.entry.path)
}

export function getSolExtensionDeclaredPermissions(
  manifest: SolExtensionManifest,
): SolExtensionPermission[] {
  const permissions = new Set<SolExtensionPermission>(manifest.permissions)

  if (manifest.agent?.pi) {
    permissions.add('agent.pi-extension')
    for (const permission of manifest.agent.pi.permissions ?? []) {
      permissions.add(permission)
    }
  }

  for (const renderer of manifest.ui?.renderers ?? []) {
    permissions.add('ui.renderers')
    for (const permission of renderer.permissions ?? []) {
      permissions.add(permission)
    }
  }

  for (const panel of manifest.ui?.panels ?? []) {
    permissions.add('ui.panels')
    for (const permission of panel.permissions ?? []) {
      permissions.add(permission)
    }
  }

  for (const command of manifest.ui?.commands ?? []) {
    permissions.add('ui.commands')
    for (const permission of command.permissions ?? []) {
      permissions.add(permission)
    }
  }

  return Array.from(permissions)
}

export function getSolExtensionEffectivePermissions(
  manifest: SolExtensionManifest,
): SolExtensionPermission[] {
  const permissions = new Set<SolExtensionPermission>()
  const visit = (permission: SolExtensionPermission) => {
    if (permissions.has(permission)) return
    permissions.add(permission)
    for (const implied of SOL_PERMISSION_IMPLICATIONS[permission] ?? []) {
      visit(implied)
    }
  }

  for (const permission of getSolExtensionDeclaredPermissions(manifest)) {
    visit(permission)
  }

  return Array.from(permissions)
}

export function hasSolExtensionPermission(
  manifest: SolExtensionManifest,
  permission: SolExtensionPermission,
): boolean {
  return getSolExtensionEffectivePermissions(manifest).includes(permission)
}

export function assertSolExtensionPermission(
  manifest: SolExtensionManifest,
  permission: SolExtensionPermission,
): void {
  if (hasSolExtensionPermission(manifest, permission)) return
  throw new Error(`Radius extension ${manifest.id} has not declared permission: ${permission}`)
}

export interface SolExtensionLogger {
  debug(message: string, metadata?: Record<string, unknown>): void
  info(message: string, metadata?: Record<string, unknown>): void
  warn(message: string, metadata?: Record<string, unknown>): void
  error(message: string, metadata?: Record<string, unknown>): void
}

export interface SolExtensionStorageArea {
  get<T = unknown>(key: string): Promise<T | undefined>
  set<T = unknown>(key: string, value: T): Promise<void>
  delete(key: string): Promise<void>
  clear(): Promise<void>
  list(prefix?: string): Promise<string[]>
}

export interface SolExtensionSecretsApi {
  get(key: string): Promise<string | undefined>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}

export interface SolBrowserTab {
  id: string
  windowId?: string
  url?: string
  title?: string
  active: boolean
  pinned?: boolean
  incognito?: boolean
}

export interface SolBrowserTabQuery {
  active?: boolean
  currentWindow?: boolean
  url?: string
  windowId?: string
}

export interface SolBrowserTabCreateInput {
  url: string
  active?: boolean
  pinned?: boolean
  windowId?: string
}

export interface SolBrowserTabUpdateInput {
  url?: string
  active?: boolean
  pinned?: boolean
}

export interface SolBrowserTabsApi {
  query(query?: SolBrowserTabQuery): Promise<SolBrowserTab[]>
  get(tabId: string): Promise<SolBrowserTab>
  create(input: SolBrowserTabCreateInput): Promise<SolBrowserTab>
  update(tabId: string, input: SolBrowserTabUpdateInput): Promise<SolBrowserTab>
  close(tabId: string): Promise<void>
  onCreated(listener: (tab: SolBrowserTab) => void): SolDisposable
  onUpdated(listener: (tab: SolBrowserTab) => void): SolDisposable
  onActivated(listener: (tab: SolBrowserTab) => void): SolDisposable
  onClosed(listener: (tabId: string) => void): SolDisposable
}

export interface SolBrowserScreenshot {
  data: string
  mimeType: 'image/png' | 'image/jpeg' | string
}

export interface SolBrowserPageApi {
  readText(tabId?: string): Promise<string>
  readMarkdown(tabId?: string): Promise<string>
  getSelection(tabId?: string): Promise<string>
  captureScreenshot(tabId?: string): Promise<SolBrowserScreenshot>
  writeText(input: { tabId?: string; selector?: string; text: string }): Promise<void>
  click(input: { tabId?: string; selector: string }): Promise<void>
  navigate(input: { tabId?: string; url: string }): Promise<void>
  injectScript(input: { tabId?: string; code: string }): Promise<unknown>
}

export interface SolBrowserApi {
  tabs: SolBrowserTabsApi
  page: SolBrowserPageApi
}

export interface SolAgentContextItem {
  id?: string
  title?: string
  content: string
  mimeType?: string
  priority?: number
  metadata?: Record<string, unknown>
}

export interface SolAgentContextProvider {
  id: string
  title: string
  provideContext(input: { prompt: string; tabId?: string }): SolMaybePromise<SolAgentContextItem[]>
}

export interface SolAgentToolCall<Input = unknown> {
  callId: string
  input: Input
  abortSignal?: AbortSignal
}

export interface SolAgentToolDefinition<Input = unknown, Output = unknown> {
  id: string
  title: string
  description?: string
  inputSchema?: unknown
  permissions?: SolExtensionPermission[]
  run(call: SolAgentToolCall<Input>): SolMaybePromise<Output>
}

export interface SolAgentApi {
  addContext(item: SolAgentContextItem): Promise<void>
  registerContextProvider(provider: SolAgentContextProvider): SolDisposable
  registerTool<Input = unknown, Output = unknown>(
    tool: SolAgentToolDefinition<Input, Output>,
  ): SolDisposable
}

export interface SolShellRunInput {
  command: string
  cwd?: string
  env?: Record<string, string>
  requiresApproval?: boolean
}

export interface SolShellRunResult {
  exitCode: number
  stdout: string
  stderr: string
}

export interface SolShellApi {
  run(input: SolShellRunInput): Promise<SolShellRunResult>
}

export interface SolNetworkRequestInput {
  url: string
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | string
  headers?: Record<string, string>
  body?: string
}

export interface SolNetworkResponse {
  status: number
  headers: Record<string, string>
  body: string
}

export interface SolNetworkApi {
  request(input: SolNetworkRequestInput): Promise<SolNetworkResponse>
}

export interface SolUiRendererApi {
  register(contribution: SolUiRendererContributionManifest): SolDisposable
}

export interface SolUiPanelsApi {
  register(contribution: SolUiPanelContribution): SolDisposable
  open(panelId: string, input?: unknown): Promise<void>
}

export interface SolUiCommandHandler {
  (input?: unknown): SolMaybePromise<unknown>
}

export interface SolUiCommandRuntimeContribution extends SolUiCommandContribution {
  handler: SolUiCommandHandler
}

export interface SolUiCommandsApi {
  register(contribution: SolUiCommandRuntimeContribution): SolDisposable
  execute(commandId: string, input?: unknown): Promise<unknown>
}

export interface SolUiApi {
  renderers: SolUiRendererApi
  panels: SolUiPanelsApi
  commands: SolUiCommandsApi
}

export interface SolExtensionHostApi {
  browser: SolBrowserApi
  agent: SolAgentApi
  shell: SolShellApi
  network: SolNetworkApi
  ui: SolUiApi
  storage: SolExtensionStorageArea
  secrets: SolExtensionSecretsApi
  logger: SolExtensionLogger
}

export interface SolExtensionActivateContext extends SolExtensionHostApi {
  manifest: SolExtensionManifest
  permissions: SolExtensionPermission[]
}

export interface SolExtensionModule {
  manifest: SolExtensionManifest
  activate?(
    context: SolExtensionActivateContext,
  ): SolMaybePromise<void | SolDisposable | SolDisposable[]>
  deactivate?(): SolMaybePromise<void>
}
