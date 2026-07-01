import { readFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'

import { parse as parseYaml } from 'yaml'

import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'

import type {
  AgentHarnessBinaryReference,
  AgentHarnessCapability,
  AgentHarnessExtensionDescriptor,
  AgentHarnessHostApi,
  AgentHarnessManifest,
  BundledAgentHarnessExtensionDefinition,
} from './plugin-types.ts'
import type {
  RuntimeManagedAgentExtension,
  RuntimeManagedAgentRawAdapter,
} from './types.ts'

const KNOWN_RUNTIME_PROVIDERS = new Set<BrowserShellRuntimeProvider>([
  'pi',
  'codex-bridge',
  'claude-code',
])
export const AGENT_HARNESS_DEV_MODE_ENV = 'SOL_AGENT_HARNESS_DEV_MODE'
export const AGENT_HARNESS_EXTENSION_DIRS_ENV = 'SOL_AGENT_HARNESS_EXTENSION_DIRS'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readNonEmptyString(
  object: Record<string, unknown>,
  key: string,
  sourceLabel: string,
): string {
  const value = object[key]
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Invalid agent harness manifest ${sourceLabel}: missing ${key}.`)
  }
  return value.trim()
}

function readOptionalString(
  object: Record<string, unknown>,
  key: string,
  sourceLabel: string,
): string | undefined {
  const value = object[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') {
    throw new Error(`Invalid agent harness manifest ${sourceLabel}: ${key} must be a string.`)
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function readOptionalStringArray(
  object: Record<string, unknown>,
  key: string,
  sourceLabel: string,
): readonly AgentHarnessCapability[] | undefined {
  const value = object[key]
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || entry.trim().length === 0)) {
    throw new Error(`Invalid agent harness manifest ${sourceLabel}: ${key} must be a string array.`)
  }
  return value.map((entry) => entry.trim() as AgentHarnessCapability)
}

function readOptionalBinaries(
  object: Record<string, unknown>,
  sourceLabel: string,
): readonly AgentHarnessBinaryReference[] | undefined {
  const value = object.binaries
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) {
    throw new Error(`Invalid agent harness manifest ${sourceLabel}: binaries must be an array.`)
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`Invalid agent harness manifest ${sourceLabel}: binaries[${index}] must be an object.`)
    }
    return {
      agent: readNonEmptyString(entry, 'agent', sourceLabel),
      versionSource: readOptionalString(entry, 'versionSource', sourceLabel),
    }
  })
}

function readRuntimeProvider(value: string, sourceLabel: string): BrowserShellRuntimeProvider {
  if (!KNOWN_RUNTIME_PROVIDERS.has(value as BrowserShellRuntimeProvider)) {
    throw new Error(`Invalid agent harness manifest ${sourceLabel}: unknown runtime provider ${value}.`)
  }
  return value as BrowserShellRuntimeProvider
}

export function parseAgentHarnessManifest(yamlText: string, sourceLabel = 'inline'): AgentHarnessManifest {
  const parsed = parseYaml(yamlText)
  if (!isRecord(parsed)) {
    throw new Error(`Invalid agent harness manifest ${sourceLabel}: root must be an object.`)
  }
  if (parsed.schemaVersion !== 1) {
    throw new Error(`Invalid agent harness manifest ${sourceLabel}: schemaVersion must be 1.`)
  }
  if (parsed.kind !== 'agent-harness') {
    throw new Error(`Invalid agent harness manifest ${sourceLabel}: kind must be agent-harness.`)
  }
  const runtime = parsed.runtime
  if (!isRecord(runtime)) {
    throw new Error(`Invalid agent harness manifest ${sourceLabel}: runtime must be an object.`)
  }
  const provider = readRuntimeProvider(readNonEmptyString(runtime, 'provider', sourceLabel), sourceLabel)
  return {
    schemaVersion: 1,
    id: readNonEmptyString(parsed, 'id', sourceLabel),
    kind: 'agent-harness',
    version: readNonEmptyString(parsed, 'version', sourceLabel),
    entry: readNonEmptyString(parsed, 'entry', sourceLabel),
    runtime: {
      provider,
      rawAdapter: readNonEmptyString(runtime, 'rawAdapter', sourceLabel) as RuntimeManagedAgentRawAdapter,
      label: readOptionalString(runtime, 'label', sourceLabel),
      harness: readOptionalString(runtime, 'harness', sourceLabel),
    },
    capabilities: readOptionalStringArray(parsed, 'capabilities', sourceLabel),
    binaries: readOptionalBinaries(parsed, sourceLabel),
  }
}

export function readAgentHarnessManifestFile(path: string): AgentHarnessManifest {
  return parseAgentHarnessManifest(readFileSync(path, 'utf8'), path)
}

export function createExternalAgentHarnessExtensionDescriptor(input: {
  manifestYaml: string
  manifestPath?: string
  sourceLabel: string
  trustLevel: 'dev' | 'signed'
}): AgentHarnessExtensionDescriptor {
  return {
    manifest: parseAgentHarnessManifest(input.manifestYaml, input.sourceLabel),
    manifestPath: input.manifestPath,
    sourceLabel: input.sourceLabel,
    trustLevel: input.trustLevel,
    activationMode: 'external-process-required',
  }
}

export interface DiscoverExternalAgentHarnessExtensionOptions {
  env?: NodeJS.ProcessEnv
  readFile?: (path: string) => string
  pathDelimiter?: string
}

function manifestPathFromExtensionPath(path: string): string {
  return path.endsWith('.yaml') || path.endsWith('.yml') ? path : join(path, 'manifest.yaml')
}

export function discoverExternalAgentHarnessExtensionDescriptors(
  options: DiscoverExternalAgentHarnessExtensionOptions = {},
): AgentHarnessExtensionDescriptor[] {
  const env = options.env ?? process.env
  const extensionDirs = env[AGENT_HARNESS_EXTENSION_DIRS_ENV]?.trim()
  if (!extensionDirs) return []
  if (env[AGENT_HARNESS_DEV_MODE_ENV] !== '1') {
    throw new Error(
      `${AGENT_HARNESS_EXTENSION_DIRS_ENV} is set, but external agent harness extensions ` +
        `require signed loading or ${AGENT_HARNESS_DEV_MODE_ENV}=1 for local development.`,
    )
  }
  const read = options.readFile ?? ((path: string) => readFileSync(path, 'utf8'))
  const separator = options.pathDelimiter ?? delimiter
  return extensionDirs
    .split(separator)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const manifestPath = manifestPathFromExtensionPath(entry)
      return createExternalAgentHarnessExtensionDescriptor({
        manifestYaml: read(manifestPath),
        manifestPath,
        sourceLabel: manifestPath,
        trustLevel: 'dev',
      })
    })
}

export interface AgentHarnessHostApiOptions {
  log?(level: 'debug' | 'info' | 'warn' | 'error', message: string, details?: Record<string, unknown>): void
}

export interface BundledAgentHarnessLoadOptions {
  createHost?(manifest: AgentHarnessManifest, sourceLabel: string): AgentHarnessHostApi
  hostOptions?: AgentHarnessHostApiOptions
}

export function createDefaultAgentHarnessHostApi(
  manifest: AgentHarnessManifest,
  options: AgentHarnessHostApiOptions = {},
): AgentHarnessHostApi {
  const capabilities = new Set(manifest.capabilities ?? [])
  return {
    apiVersion: 1,
    environment: 'main',
    extensionId: manifest.id,
    hasCapability(capability) {
      return capabilities.has(capability)
    },
    requireCapability(capability) {
      if (!capabilities.has(capability)) {
        throw new Error(`Agent harness extension ${manifest.id} requires undeclared capability ${capability}.`)
      }
    },
    log(level, message, details) {
      if (options.log) {
        options.log(level, message, details)
        return
      }
      if (level === 'debug') return
      const payload = details ? ` ${JSON.stringify(details)}` : ''
      const line = `[agent-harness-extension] ${message}${payload}`
      if (level === 'error') console.error(line)
      else if (level === 'warn') console.warn(line)
      else console.log(line)
    },
  }
}

function assertExtensionMatchesManifest(
  extension: RuntimeManagedAgentExtension,
  manifest: AgentHarnessManifest,
): void {
  if (extension.id !== manifest.id) {
    throw new Error(`Agent harness extension ${manifest.id} activated with mismatched id ${extension.id}.`)
  }
  if (extension.provider !== manifest.runtime.provider) {
    throw new Error(
      `Agent harness extension ${manifest.id} activated with mismatched provider ${extension.provider}.`,
    )
  }
  if (extension.rawAdapter !== manifest.runtime.rawAdapter) {
    throw new Error(
      `Agent harness extension ${manifest.id} activated with mismatched adapter ${extension.rawAdapter}.`,
    )
  }
}

export function loadBundledAgentHarnessExtensions(
  definitions: readonly BundledAgentHarnessExtensionDefinition[],
  options: BundledAgentHarnessLoadOptions = {},
): RuntimeManagedAgentExtension[] {
  return definitions.map((definition) => {
    const manifest = parseAgentHarnessManifest(definition.manifestYaml, definition.sourceLabel)
    const host = options.createHost?.(manifest, definition.sourceLabel)
      ?? createDefaultAgentHarnessHostApi(manifest, options.hostOptions)
    const extension = definition.module.activate(host, manifest)
    assertExtensionMatchesManifest(extension, manifest)
    return extension
  })
}
