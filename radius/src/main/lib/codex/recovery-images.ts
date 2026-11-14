import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { radiusBrowserStatePath } from '../persistence/radius-browser-state.ts'

/** Keep old pixels available on disk without putting their base64 in the seed. */
export class CodexRecoveryImageStore {
  constructor(private readonly root = radiusBrowserStatePath('codex-recovery-images')) {}

  deleteConversation(conversationId: string): void {
    const digest = createHash('sha256').update(conversationId).digest('hex')
    rmSync(path.join(this.root, digest), { recursive: true, force: true })
  }

  preserve<T>(value: T, conversationId: string): T {
    const save = (data: string, mime: string): string => {
      const ext = mime.slice('image/'.length).replace('jpeg', 'jpg').replace('svg+xml', 'svg')
      if (!/^[a-z0-9.+-]+$/iu.test(ext) || !/^[A-Za-z0-9+/=\r\n]+$/.test(data)) {
        throw new Error('Codex image recovery could not preserve an image. The original conversation is unchanged.')
      }
      const digest = (text: string) => createHash('sha256').update(text).digest('hex')
      const dir = path.join(this.root, digest(conversationId))
      const file = path.join(dir, `${digest(mime + data)}.${ext}`)
      const temporary = `${file}.${randomUUID()}.tmp`
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        writeFileSync(temporary, Buffer.from(data, 'base64'), { mode: 0o600, flag: 'wx' })
        renameSync(temporary, file)
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : String(cause)
        throw new Error(`Codex image recovery could not save an earlier image: ${detail}. The original conversation is unchanged.`, { cause })
      } finally {
        try { rmSync(temporary, { force: true }) } catch { /* Keep the original save error. */ }
      }
      return file
    }
    const visit = (input: unknown, inheritedMime?: string): unknown => {
      if (typeof input === 'string') {
        const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(input)
        return match ? save(match[2], match[1]) : input
      }
      if (Array.isArray(input)) return input.map((item) => visit(item, inheritedMime))
      if (!input || typeof input !== 'object') return input
      const record = input as Record<string, unknown>
      const candidate = record.mimeType ?? record.media_type ?? record.mediaType
      const mime = typeof candidate === 'string' && candidate.startsWith('image/') ? candidate : inheritedMime
      return Object.fromEntries(Object.entries(record).map(([key, child]) => [key,
        key === 'data' && mime && typeof child === 'string' && !child.startsWith('data:')
          ? save(child, mime) : visit(child, mime),
      ]))
    }
    return visit(value) as T
  }
}
