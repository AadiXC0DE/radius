import type { ReplayNormalizerFactory } from './turn-recording.ts'

/**
 * The current normalizer of a provider, for a replay to feed recorded provider
 * messages to (turn-recording.ts). Loaded on demand: a process only needs the
 * normalizers of the harnesses it hosts.
 */
export async function replayNormalizerFactory(kind: string): Promise<ReplayNormalizerFactory | null> {
  if (kind === 'codex') {
    const { CodexCanonicalEventNormalizer } = await import('@main/lib/codex/codex-canonical-events.ts')
    return (args) => new CodexCanonicalEventNormalizer(...(args as ConstructorParameters<typeof CodexCanonicalEventNormalizer>))
  }
  if (kind === 'claude-code') {
    const { ClaudeCodeCanonicalEventNormalizer } = await import('@main/lib/claude-code/claude-code-canonical-events.ts')
    return (args) => new ClaudeCodeCanonicalEventNormalizer(...(args as ConstructorParameters<typeof ClaudeCodeCanonicalEventNormalizer>))
  }
  return null
}
