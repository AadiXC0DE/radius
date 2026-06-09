/**
 * Dedicated worker for parsing file diffs off the renderer UI thread.
 *
 * Pierre's bundled worker (`project-git-diffs-worker.ts`) only handles
 * highlight/render tasks; `parseDiffFromFile` is CPU-bound on content size,
 * so large manual loads would otherwise block the UI thread for the whole
 * parse. The protocol is a flat request/response pair correlated by id —
 * `FileDiffMetadata` is plain data, so it crosses `postMessage` as-is.
 */
import { parseDiffFromFile, type FileContents, type FileDiffMetadata } from '@pierre/diffs'

export type ParseDiffWorkerRequest = {
  id: number
  oldFile: FileContents
  newFile: FileContents
}

export type ParseDiffWorkerResponse =
  | { id: number; ok: true; metadata: FileDiffMetadata }
  | { id: number; ok: false; message: string }

self.onmessage = (event: MessageEvent<ParseDiffWorkerRequest>) => {
  const { id, oldFile, newFile } = event.data
  let response: ParseDiffWorkerResponse
  try {
    response = { id, ok: true, metadata: parseDiffFromFile(oldFile, newFile) }
  } catch (error) {
    response = {
      id,
      ok: false,
      message: error instanceof Error ? error.message : 'Failed to parse file diff.',
    }
  }
  self.postMessage(response)
}
