/**
 * The semantic tool vocabulary agent-harness extensions declare into — the
 * tool half of the harness ABI, re-exported here so extension-facing code has
 * an import point next to the manifest and model-catalog contracts.
 *
 * The definitions live in `@inspector/chat-core` (`agent/types.ts`), the
 * lowest common dependency of the chat pipeline. See the `ToolKind` doc block
 * there for the vocabulary semantics (append-only union; row-semantics kinds
 * select dedicated transcript behavior).
 *
 * A harness normalizer's contract: classify every harness-native tool into a
 * `ToolKind` once, stamp it (plus `protocol`, `isExploreLike`, and where
 * relevant `command`/`background`/`provider`) on `ToolMetadata`, and the host
 * transcript renders it with zero host edits.
 */
export type { ToolKind, ToolMetadata, ToolProtocol, McpToolInfo } from '@inspector/chat-core'
