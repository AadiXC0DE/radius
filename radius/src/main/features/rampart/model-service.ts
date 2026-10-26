import { app, utilityProcess } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export type RampartResult = { spans: { start: number; end: number }[] }
export class RampartModelService {
  private child: ReturnType<typeof utilityProcess.fork> | null = null
  private warm = false
  private nextId = 0
  private pending = new Map<number, { resolve(value: RampartResult[]): void; reject(reason: Error): void; timer: ReturnType<typeof setTimeout> }>()

  constructor(private options?: { workerPath: string; modelDirectory: string }) {}

  classify(texts: string[]): Promise<RampartResult[]> {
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
        if (message.ok && Array.isArray(message.results)) {
          this.warm = true
          request.resolve(message.results)
        }
        else request.reject(Error('Model unavailable'))
      })
      child.once('exit', () => { if (this.child === child) this.stop() })
    }
    const child = this.child
    if (!child) return Promise.reject(Error('Model unavailable'))
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      // Cold ONNX/WASM initialization under x64 translation can exhaust the
      // normal inference deadline. Keep startup bounded and retain the shorter
      // deadline once this worker has completed a classification.
      const timer = setTimeout(() => this.stop(), this.warm ? 15000 : 60000)
      this.pending.set(id, { resolve, reject, timer })
      try {
        child.postMessage({ id, texts, directory: this.options?.modelDirectory ??
          join(app.isPackaged ? process.resourcesPath : app.getAppPath(), app.isPackaged ? 'rampart' : 'resources/rampart') })
      } catch { this.stop() }
    })
  }

  stop(): void {
    const child = this.child; this.child = null; this.warm = false
    for (const request of this.pending.values()) {
      clearTimeout(request.timer); request.reject(Error('Model unavailable'))
    }
    this.pending.clear(); child?.kill()
  }
}
