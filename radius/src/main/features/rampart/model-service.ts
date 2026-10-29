import { app, utilityProcess } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ModelResultCache } from './model-result-cache'

export type RampartResult = { spans: { start: number; end: number }[] }
export class RampartModelService {
  private child: ReturnType<typeof utilityProcess.fork> | null = null
  private warm = false
  private nextId = 0
  // Owned by this fixed model/policy worker, cleared on every worker stop.
  private cache = new ModelResultCache()
  private pending = new Map<number, { resolve(value: RampartResult[]): void; reject(reason: Error): void; timer: ReturnType<typeof setTimeout>; texts: string[] }>()

  constructor(private options?: { workerPath: string; modelDirectory: string }) {}

  classify(texts: string[]): Promise<RampartResult[]> {
    if (!Array.isArray(texts) || texts.length > 150 ||
        texts.some(text => typeof text !== 'string' || text.length > 8000) ||
        texts.reduce((sum, text) => sum + text.length, 0) > 32000) return Promise.reject(Error('Input exceeds preview limits'))
    const results: RampartResult[] = new Array(texts.length)
    const missing = new Map<string, number[]>()
    for (const [index, text] of texts.entries()) {
      const cached = this.cache.get(text)
      if (cached) results[index] = cached
      else { const indices = missing.get(text) ?? []; indices.push(index); missing.set(text, indices) }
    }
    if (!missing.size && (texts.length || this.warm)) return Promise.resolve(results)
    if (this.pending.size >= 4) return Promise.reject(Error('Model busy'))
    if (!this.child) {
      const candidates = [join(__dirname, 'rampart-model-worker.js'), join(__dirname, '..', 'rampart-model-worker.js')]
      const workerPath = this.options?.workerPath ?? candidates.find(existsSync)
      if (!workerPath) return Promise.reject(Error('Model worker missing'))
      const child = this.child = utilityProcess.fork(workerPath, [], { serviceName: 'Rampart local preview', stdio: 'ignore' })
      child.on('message', message => {
        if (this.child !== child) return
        const request = this.pending.get(message?.id)
        if (!request) return
        this.pending.delete(message.id); clearTimeout(request.timer)
        // Validate the entire reply before retaining any approval. Malformed or
        // partial replies cannot populate the cross-document result cache.
        if (message.ok && Array.isArray(message.results) && message.results.length === request.texts.length &&
            message.results.every((result: RampartResult, index: number) => Array.isArray(result?.spans) && result.spans.length <= 4096 &&
              result.spans.every(span => span && Number.isInteger(span.start) && Number.isInteger(span.end) &&
                span.start >= 0 && span.end > span.start && span.end <= request.texts[index].length))) {
          for (const [index, text] of request.texts.entries()) this.cache.put(text, message.results[index])
          this.warm = true
          request.resolve(message.results)
        } else request.reject(Error('Model unavailable'))
      })
      child.once('exit', () => { if (this.child === child) this.stop() })
    }
    const child = this.child
    if (!child) return Promise.reject(Error('Model unavailable'))
    const id = ++this.nextId
    const unique = [...missing]
    const uniqueTexts = unique.map(([text]) => text)
    return new Promise((resolve, reject) => {
      // Cold ONNX/WASM initialization under x64 translation can exhaust the
      // normal inference deadline. Keep startup bounded and retain the shorter
      // deadline once this worker has completed a classification.
      const timer = setTimeout(() => this.stop(), this.warm ? 15000 : 60000)
      this.pending.set(id, { resolve: classified => {
        unique.forEach(([, positions], index) => {
          for (const position of positions) results[position] = { spans: classified[index].spans.map(span => ({ ...span })) }
        })
        resolve(results)
      }, reject, timer, texts: uniqueTexts })
      try {
        child.postMessage({ id, texts: uniqueTexts, directory: this.options?.modelDirectory ??
          join(app.isPackaged ? process.resourcesPath : app.getAppPath(), app.isPackaged ? 'rampart' : 'resources/rampart') })
      } catch { this.stop() }
    })
  }

  stop(): void {
    const child = this.child; this.child = null; this.warm = false
    this.cache.clear()
    for (const request of this.pending.values()) {
      clearTimeout(request.timer); request.reject(Error('Model unavailable'))
    }
    this.pending.clear(); child?.kill()
  }
}
