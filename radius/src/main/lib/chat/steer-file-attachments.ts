import { constants, promises as fs } from 'node:fs'
import path from 'node:path'
import type { ChatAttachment } from '@inspector/contracts'
import { chatSteerFileAttachments } from '@shared/chat/steer-attachments'
import { buildAttachedFilesPromptBlock, prepareFileAttachmentsForAgent } from './file-attachment-processing'

/** Prepare files just as on send. Tool reads still use the active harness's permissions. */
export async function prepareSteerFileAttachments(attachments: readonly ChatAttachment[] | undefined): Promise<string | undefined> {
  const files = chatSteerFileAttachments({ attachments })
  if (!files.length) return undefined
  const prepared = await prepareFileAttachmentsForAgent(files)
  // Normal sends may display extraction warnings. Steering must not acknowledge
  // a partial payload: a missing file leaves the whole message available to retry.
  for (const file of prepared.files) {
    if (!file.filePath || !path.isAbsolute(file.filePath)) {
      throw new Error(`Unable to prepare attachment: ${file.attachment.originalName}`)
    }
    try {
      const stat = await fs.stat(file.filePath)
      if (!stat.isFile()) throw new Error('Not a regular file')
      await fs.access(file.filePath, constants.R_OK)
    } catch {
      throw new Error(`Attachment is no longer readable: ${file.attachment.originalName}`)
    }
  }
  return buildAttachedFilesPromptBlock(prepared.files)
}
