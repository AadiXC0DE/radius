import capabilitiesConfig from './capabilities.json'
import type { SolCoreSurfaceName } from './manifest'

export type SolCoreHostApiPathKind = 'request' | 'subscription'

interface SolCoreSurfaceCapabilityDeclaration {
  pageChannelGroups?: readonly string[]
  hostChannelGroups?: readonly string[]
  requestGroups?: readonly string[]
  subscriptionGroups?: readonly string[]
  requestPaths?: readonly string[]
  subscriptionPaths?: readonly string[]
}

const channelGroups = capabilitiesConfig.channelGroups as Record<string, readonly string[]>
const requestPathGroups = capabilitiesConfig.apiPathGroups.request as Record<string, readonly string[]>
const subscriptionPathGroups =
  capabilitiesConfig.apiPathGroups.subscription as Record<string, readonly string[]>
const surfaceCapabilities =
  capabilitiesConfig.surfaces as Record<string, SolCoreSurfaceCapabilityDeclaration>

function unique(values: readonly string[]): readonly string[] {
  return [...new Set(values.filter(Boolean))]
}

function readSurfaceCapabilities(
  surfaceName: SolCoreSurfaceName,
): SolCoreSurfaceCapabilityDeclaration {
  const capabilities = surfaceCapabilities[surfaceName]
  if (!capabilities) {
    throw new Error(`Unknown Sol Core surface capabilities: ${surfaceName}`)
  }
  return capabilities
}

function resolveGroups(
  groupMap: Record<string, readonly string[]>,
  groupNames: readonly string[] | undefined,
  context: string,
): readonly string[] {
  const values: string[] = []
  for (const groupName of groupNames ?? []) {
    const group = groupMap[groupName]
    if (!group) {
      throw new Error(`Unknown Sol Core capability group "${groupName}" for ${context}`)
    }
    values.push(...group)
  }
  return unique(values)
}

function apiPathGroupsForKind(
  kind: SolCoreHostApiPathKind,
): Record<string, readonly string[]> {
  return kind === 'request' ? requestPathGroups : subscriptionPathGroups
}

function surfaceApiPathGroups(
  capabilities: SolCoreSurfaceCapabilityDeclaration,
  kind: SolCoreHostApiPathKind,
): readonly string[] | undefined {
  return kind === 'request' ? capabilities.requestGroups : capabilities.subscriptionGroups
}

function surfaceApiPaths(
  capabilities: SolCoreSurfaceCapabilityDeclaration,
  kind: SolCoreHostApiPathKind,
): readonly string[] | undefined {
  return kind === 'request' ? capabilities.requestPaths : capabilities.subscriptionPaths
}

export function getSolCoreSurfaceAllowedPageChannels(
  surfaceName: SolCoreSurfaceName,
): readonly string[] {
  return resolveGroups(
    channelGroups,
    readSurfaceCapabilities(surfaceName).pageChannelGroups,
    `${surfaceName} page channels`,
  )
}

export function getSolCoreSurfaceAllowedHostChannels(
  surfaceName: SolCoreSurfaceName,
): readonly string[] {
  return resolveGroups(
    channelGroups,
    readSurfaceCapabilities(surfaceName).hostChannelGroups,
    `${surfaceName} host channels`,
  )
}

/**
 * Compile-time union of every sol-core host-API path. `capabilities.json` is the
 * runtime allow-list, but its JSON import widens arrays to `string[]`, so these
 * `as const` tuples are the typed mirror. `assertSolCorePathParity` (used by the
 * bridge-coverage test) asserts the two never drift — adding a path to the JSON
 * without adding it here (or vice versa) fails the test, and typing the dispatch
 * params against these unions makes an unknown path a compile error.
 */
export const SOL_CORE_REQUEST_PATHS = [
  'projectGit.status',
  'projectGit.branchDiff',
  'projectGit.branchDiffEnumerate',
  'projectGit.branchDiffPathSummary',
  'projectGit.branchDiffFile',
  'projectGit.branchDiffFiles',
  'projectGit.turnDiffEnumerate',
  'projectGit.turnDiffFiles',
  'projectGit.openFile',
  'projectGit.watchChanges',
  'projectGit.unwatchChanges',
  'projectGit.checkoutBranch',
  'projectGit.createAndCheckoutBranch',
  'projectGit.commitAndCheckoutBranch',
  'projectGit.reportHeightTrace',
  'terminal.start',
  'terminal.write',
  'terminal.resize',
  'terminal.stop',
  'terminal.stopSession',
  'terminal.list',
  'settings.getPreferences',
  'skills.load',
  'skills.get',
  'chat.resumeTurn',
  'chat.activeTurnForConversation',
  'chat.hydrateConversation',
] as const

export const SOL_CORE_SUBSCRIPTION_PATHS = [
  'projectGit.onChanged',
  'terminal.onData',
  'terminal.onState',
  'settings.onPreferencesUpdated',
  'skills.onChanged',
  'chat.turnEvents',
  'chat.turnEnd',
] as const

export type SolCoreRequestPath = (typeof SOL_CORE_REQUEST_PATHS)[number]
export type SolCoreSubscriptionPath = (typeof SOL_CORE_SUBSCRIPTION_PATHS)[number]

/** All request paths configured across every group in capabilities.json. */
export function allConfiguredRequestPaths(): readonly string[] {
  return unique(Object.values(requestPathGroups).flat())
}

/** All subscription paths configured across every group in capabilities.json. */
export function allConfiguredSubscriptionPaths(): readonly string[] {
  return unique(Object.values(subscriptionPathGroups).flat())
}

export function getSolCoreHostApiRequestGroupPaths(groupName: string): readonly string[] {
  return resolveGroups(requestPathGroups, [groupName], `request group ${groupName}`)
}

export function getSolCoreHostApiSubscriptionGroupPaths(groupName: string): readonly string[] {
  return resolveGroups(subscriptionPathGroups, [groupName], `subscription group ${groupName}`)
}

export function getSolCoreSurfaceAllowedRequestPaths(
  surfaceName: SolCoreSurfaceName,
): readonly string[] {
  const capabilities = readSurfaceCapabilities(surfaceName)
  return unique([
    ...resolveGroups(
      apiPathGroupsForKind('request'),
      surfaceApiPathGroups(capabilities, 'request'),
      `${surfaceName} request paths`,
    ),
    ...(surfaceApiPaths(capabilities, 'request') ?? []),
  ])
}

export function getSolCoreSurfaceAllowedSubscriptionPaths(
  surfaceName: SolCoreSurfaceName,
): readonly string[] {
  const capabilities = readSurfaceCapabilities(surfaceName)
  return unique([
    ...resolveGroups(
      apiPathGroupsForKind('subscription'),
      surfaceApiPathGroups(capabilities, 'subscription'),
      `${surfaceName} subscription paths`,
    ),
    ...(surfaceApiPaths(capabilities, 'subscription') ?? []),
  ])
}

export function isSolCoreHostApiPathAllowedForSurface(
  surfaceName: SolCoreSurfaceName,
  path: string,
  kind: SolCoreHostApiPathKind,
): boolean {
  const allowedPaths = kind === 'request'
    ? getSolCoreSurfaceAllowedRequestPaths(surfaceName)
    : getSolCoreSurfaceAllowedSubscriptionPaths(surfaceName)
  return allowedPaths.includes(path)
}
