import type { NativeSettingsAction } from '@shared/settings/types'
import { parseCreateSpaceInput } from '@shared/profiles/spaces'
import type { SpaceRegistry } from '@main/features/profiles/registry/space-registry'

type SpaceEdit = Extract<NativeSettingsAction, { type: 'create-space' | 'update-space' | 'preview-space-look' | 'reorder-spaces' }>

/** Shared by the settings action router and the native integration harness. */
export function applySpaceSettingsAction(action: SpaceEdit, registry: SpaceRegistry): 'preview' | 'saved' {
  switch (action.type) {
    case 'create-space': {
      const input = parseCreateSpaceInput(action)
      if (!input) throw new Error('Choose a Profile, Space name, and color.')
      registry.create(input)
      break
    }
    case 'update-space':
      registry.update(action.spaceId, { name: action.name, color: action.color, look: action.look, icon: action.icon })
      break
    case 'reorder-spaces': registry.reorder(action.spaceIds); break
    case 'preview-space-look': registry.previewLook(action.spaceId, action.look); return 'preview'
  }
  return 'saved'
}
