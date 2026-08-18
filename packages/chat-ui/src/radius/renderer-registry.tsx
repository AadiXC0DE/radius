import * as React from 'react'
import {
  RADIUS_EXTENSION_PROTOCOL,
  defineRadiusExtensionManifest,
  type AgentEventItem,
  type RadiusExtensionManifest,
  type RadiusExtensionManifestInput,
  type RadiusExtensionPermission,
  type RadiusExtensionTrustLevel,
  type RadiusRendererSlot,
  type RadiusUiRendererContributionManifest,
  type ToolItem,
} from '@inspector/chat-core'

export type { RadiusRendererSlot } from '@inspector/chat-core'

export interface RadiusRendererContext {
  isStreaming: boolean
  isLastItem?: boolean
  renderDefault: () => React.ReactNode
}

export type RadiusRenderer = (props: {
  item: AgentEventItem
  context: RadiusRendererContext
}) => React.ReactNode | undefined

export interface RadiusRendererContribution extends RadiusUiRendererContributionManifest {
  render: RadiusRenderer
}

export interface RadiusRendererExtension {
  id: string
  name: string
  version?: string
  manifest: RadiusExtensionManifest
  renderers: RadiusRendererContribution[]
}

export interface RadiusRendererExtensionInput {
  id?: string
  name?: string
  version?: string
  description?: string
  publisher?: string
  trustLevel?: RadiusExtensionTrustLevel
  permissions?: RadiusExtensionPermission[]
  metadata?: Record<string, unknown>
  manifest?: RadiusExtensionManifestInput
  renderers?: RadiusRendererContribution[]
}

export function defineRadiusExtension<T extends RadiusRendererExtensionInput>(
  extension: T,
): RadiusRendererExtension & T {
  return createRendererExtension(extension) as RadiusRendererExtension & T
}

export class RadiusRendererRegistry {
  private readonly renderers = new Map<RadiusRendererSlot, RadiusRenderer[]>()

  register(extension: RadiusRendererExtension | RadiusRendererExtensionInput): () => void {
    const normalized = normalizeRendererExtension(extension)
    const registered: RadiusRendererContribution[] = []

    for (const contribution of normalized.renderers) {
      const existing = this.renderers.get(contribution.slot) ?? []
      existing.push(contribution.render)
      this.renderers.set(contribution.slot, existing)
      registered.push(contribution)
    }

    return () => {
      for (const contribution of registered) {
        const existing = this.renderers.get(contribution.slot)
        if (!existing) continue
        const next = existing.filter((renderer) => renderer !== contribution.render)
        if (next.length > 0) this.renderers.set(contribution.slot, next)
        else this.renderers.delete(contribution.slot)
      }
    }
  }

  render(item: AgentEventItem, context: RadiusRendererContext): React.ReactNode | undefined {
    for (const slot of getRadiusRendererSlots(item)) {
      const renderers = this.renderers.get(slot)
      if (!renderers) continue

      for (let index = renderers.length - 1; index >= 0; index -= 1) {
        const rendered = renderers[index]({ item, context })
        if (rendered !== undefined) return rendered
      }
    }

    return undefined
  }
}

export function createRadiusRendererRegistry(
  extensions: Array<RadiusRendererExtension | RadiusRendererExtensionInput> = [],
): RadiusRendererRegistry {
  const registry = new RadiusRendererRegistry()
  for (const extension of extensions) {
    registry.register(extension)
  }
  return registry
}

export function getRadiusRendererSlots(item: AgentEventItem): RadiusRendererSlot[] {
  if (item.kind === 'assistant') return ['assistant']
  if (item.kind === 'thinking') return ['reasoning']
  if (item.kind === 'interleaved-explore' || item.kind === 'explore') return ['interleaved']
  if (item.kind === 'system') return ['system']
  if (item.kind === 'error') return ['error']
  if (item.kind === 'log') return ['log']
  if (item.kind !== 'tool') return []

  return getToolRendererSlots(item)
}

function getToolRendererSlots(item: ToolItem): RadiusRendererSlot[] {
  const slots: RadiusRendererSlot[] = []
  if (item.toolName) slots.push(`tool.name.${item.toolName}`)
  if (item.tool?.kind) slots.push(`tool.kind.${item.tool.kind}`)
  if (item.tool?.protocol) slots.push(`tool.protocol.${item.tool.protocol}`)
  slots.push('tool')
  return slots
}

export const codexLikeRadiusRendererExtension = defineRadiusExtension({
  id: 'radius.renderer.codex-like',
  name: 'Codex-like Radius renderer',
  version: '0.1.0',
  renderers: [],
})

function normalizeRendererExtension(
  extension: RadiusRendererExtension | RadiusRendererExtensionInput,
): RadiusRendererExtension {
  if (isRendererExtension(extension)) return extension
  return createRendererExtension(extension)
}

function isRendererExtension(
  extension: RadiusRendererExtension | RadiusRendererExtensionInput,
): extension is RadiusRendererExtension {
  const candidate = extension as RadiusRendererExtension
  return candidate.manifest?.protocol === RADIUS_EXTENSION_PROTOCOL
    && typeof candidate.id === 'string'
    && typeof candidate.name === 'string'
    && Array.isArray(candidate.renderers)
}

function createRendererExtension(extension: RadiusRendererExtensionInput): RadiusRendererExtension {
  const renderers = extension.renderers ?? []
  const rendererManifests = renderers.map(({ render: _render, ...contribution }) => contribution)
  const manifestUi = extension.manifest?.ui
  const hasUi = Boolean(manifestUi) || rendererManifests.length > 0
  const manifest = defineRadiusExtensionManifest({
    ...(extension.manifest ?? {}),
    id: extension.manifest?.id ?? extension.id ?? '',
    name: extension.manifest?.name ?? extension.name ?? '',
    version: extension.manifest?.version ?? extension.version,
    description: extension.manifest?.description ?? extension.description,
    publisher: extension.manifest?.publisher ?? extension.publisher,
    trustLevel: extension.manifest?.trustLevel ?? extension.trustLevel,
    permissions: extension.manifest?.permissions
      ?? extension.permissions
      ?? (rendererManifests.length > 0 ? ['ui.renderers'] : []),
    metadata: extension.manifest?.metadata ?? extension.metadata,
    ui: hasUi
      ? {
        ...manifestUi,
        renderers: manifestUi?.renderers ?? rendererManifests,
      }
      : undefined,
  })

  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    manifest,
    renderers,
  }
}
