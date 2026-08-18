import { codexAgentHarnessExtensionModule } from './codex/index.ts'
import { cursorAgentHarnessExtensionModule } from './cursor/index.ts'
import {
  agentHarnessManifestSourceLabel as codexAgentHarnessManifestSourceLabel,
  agentHarnessManifestYaml as codexAgentHarnessManifestYaml,
} from './codex/manifest.generated.ts'
import {
  agentHarnessManifestSourceLabel as cursorAgentHarnessManifestSourceLabel,
  agentHarnessManifestYaml as cursorAgentHarnessManifestYaml,
} from './cursor/manifest.generated.ts'
import {
  agentHarnessSettingsConfigSourceLabel as codexAgentHarnessSettingsConfigSourceLabel,
  agentHarnessSettingsConfigToml as codexAgentHarnessSettingsConfigToml,
} from './codex/config.generated.ts'
import { claudeCodeAgentHarnessExtensionModule } from './claude-code/index.ts'
import {
  agentHarnessManifestSourceLabel as claudeCodeAgentHarnessManifestSourceLabel,
  agentHarnessManifestYaml as claudeCodeAgentHarnessManifestYaml,
} from './claude-code/manifest.generated.ts'
import {
  agentHarnessSettingsConfigSourceLabel as claudeCodeAgentHarnessSettingsConfigSourceLabel,
  agentHarnessSettingsConfigToml as claudeCodeAgentHarnessSettingsConfigToml,
} from './claude-code/config.generated.ts'
import {
  agentHarnessSettingsConfigSourceLabel as cursorAgentHarnessSettingsConfigSourceLabel,
  agentHarnessSettingsConfigToml as cursorAgentHarnessSettingsConfigToml,
} from './cursor/config.generated.ts'

import { createCodexBridgeModelCatalog } from '@shared/codex/codex-bridge-model-catalog'
import { createCursorAgentModelCatalog } from '@shared/cursor/cursor-agent-model-catalog'
import type { BundledAgentHarnessExtensionDefinition } from '@main/lib/agent-runtime/extensions/plugin-types.ts'
import type { AgentHarnessSettingsConfigSource } from '@shared/agent-runtime/harness-settings-catalog.ts'

export const BUNDLED_AGENT_HARNESS_EXTENSIONS: readonly BundledAgentHarnessExtensionDefinition[] = [
  {
    manifestYaml: codexAgentHarnessManifestYaml,
    module: codexAgentHarnessExtensionModule,
    sourceLabel: codexAgentHarnessManifestSourceLabel,
    modelCatalog: (input = {}) => createCodexBridgeModelCatalog(input.preferences),
  },
  {
    manifestYaml: claudeCodeAgentHarnessManifestYaml,
    module: claudeCodeAgentHarnessExtensionModule,
    sourceLabel: claudeCodeAgentHarnessManifestSourceLabel,
  },
  {
    manifestYaml: cursorAgentHarnessManifestYaml,
    module: cursorAgentHarnessExtensionModule,
    sourceLabel: cursorAgentHarnessManifestSourceLabel,
    modelCatalog: (input = {}) => createCursorAgentModelCatalog(input.preferences),
  },
]

export const BUNDLED_AGENT_HARNESS_SETTINGS_CONFIGS: readonly AgentHarnessSettingsConfigSource[] = [
  {
    toml: codexAgentHarnessSettingsConfigToml,
    sourceLabel: codexAgentHarnessSettingsConfigSourceLabel,
  },
  {
    toml: claudeCodeAgentHarnessSettingsConfigToml,
    sourceLabel: claudeCodeAgentHarnessSettingsConfigSourceLabel,
  },
  {
    toml: cursorAgentHarnessSettingsConfigToml,
    sourceLabel: cursorAgentHarnessSettingsConfigSourceLabel,
  },
]
