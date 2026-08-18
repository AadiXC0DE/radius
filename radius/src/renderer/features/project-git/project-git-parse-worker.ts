/**
 * Dedicated worker for parsing file diffs off the renderer UI thread.
 *
 * Pierre's bundled worker (`project-git-diffs-worker.ts`) only handles
 * highlight/render tasks. Two parse variants are supported:
 * - `patch`: a single-file unified git patch (the normal path — payload
 *   scales with change size, parsed via Pierre's `processFile`).
 * - `contents`: full old/new contents (fallback for untracked files that git
 *   cannot patch-diff), parsed via `parseDiffFromFile`.
 * The protocol is a flat request/response pair correlated by id —
 * `FileDiffMetadata` is plain data, so it crosses `postMessage` as-is.
 */
import { parseDiffFromFile, type FileContents, type FileDiffMetadata } from '@pierre/diffs'

import { parsePatchToMetadata } from './project-git-patch-parse'

export type ParseDiffWorkerRequest =
  | { id: number; kind: 'contents'; oldFile: FileContents; newFile: FileContents }
  | { id: number; kind: 'patch'; patch: string; name: string; cacheKey: string }

export type ParseDiffWorkerResponse =
  | { id: number; ok: true; metadata: FileDiffMetadata }
  | { id: number; ok: false; message: string }

self.onmessage = (event: MessageEvent<ParseDiffWorkerRequest>) => {
  const request = event.data
  let response: ParseDiffWorkerResponse
  try {
    const metadata = request.kind === 'patch'
      ? parsePatchToMetadata(request.patch, request.name, request.cacheKey)
      : parseDiffFromFile(request.oldFile, request.newFile)
    response = { id: request.id, ok: true, metadata }
  } catch (error) {
    response = {
      id: request.id,
      ok: false,
      message: error instanceof Error ? error.message : 'Failed to parse file diff.',
    }
  }
  self.postMessage(response)
}
