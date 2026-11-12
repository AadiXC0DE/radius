import * as agentErrorModule from '@inspector/chat-core/agent-error'

const { isImageCountLimitError } = (Reflect.get(agentErrorModule, 'default') ?? agentErrorModule) as typeof agentErrorModule

/** Both chat surfaces append the same continuation without pruning completed work. */
export function getCodexImageLimitRecoveryInput(provider: string, error: unknown) {
  if (provider !== 'codex-bridge' || !isImageCountLimitError(error)) return null
  return {
    text: 'Continue the interrupted task from the last completed step. Use the recovered conversation and tool results; do not repeat actions that already succeeded. Reopen earlier images only if needed.',
    metadata: { codexContextRecovery: 'image-limit' as const },
  }
}
