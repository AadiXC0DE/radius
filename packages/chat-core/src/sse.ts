import type { ChatMessage, ChatMessageMetadata, UIMessageChunk } from '@inspector/contracts'

/** SSE chunk parser for Vercel AI SDK-formatted streams. */
export async function* parseSSEStream<TMessage = ChatMessage, TMetadata = ChatMessageMetadata>(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): AsyncGenerator<UIMessageChunk<TMessage, TMetadata>, void, unknown> {
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const events = buffer.split('\n\n')
      buffer = events.pop() || ''

      for (const event of events) {
        if (!event.trim()) continue
        for (const line of event.split('\n')) {
          if (!line.startsWith('data: ')) continue
          const data = line.slice(6).trim()
          if (!data || data === '[DONE]') continue
          try {
            yield JSON.parse(data) as UIMessageChunk<TMessage, TMetadata>
          } catch {
            // Ignore invalid chunks.
          }
        }
      }
    }

    if (!buffer.trim()) return

    for (const line of buffer.split('\n')) {
      if (!line.startsWith('data: ')) continue
      const data = line.slice(6).trim()
      if (!data || data === '[DONE]') continue
      try {
        yield JSON.parse(data) as UIMessageChunk<TMessage, TMetadata>
      } catch {
        // Ignore invalid trailing chunks.
      }
    }
  } finally {
    reader.releaseLock()
  }
}
