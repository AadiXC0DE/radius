import { codexAgentHarnessExtensionModule } from './codex/index.ts'
import {
  agentHarnessManifestSourceLabel as codexAgentHarnessManifestSourceLabel,
  agentHarnessManifestYaml as codexAgentHarnessManifestYaml,
} from './codex/manifest.generated.ts'

import type { BundledAgentHarnessExtensionDefinition } from '@main/lib/agent-runtime/extensions/plugin-types.ts'

export const BUNDLED_AGENT_HARNESS_EXTENSIONS: readonly BundledAgentHarnessExtensionDefinition[] = [
  {
    manifestYaml: codexAgentHarnessManifestYaml,
    module: codexAgentHarnessExtensionModule,
    sourceLabel: codexAgentHarnessManifestSourceLabel,
  },
]
