// Cooperative parsing across all terminals in a renderer. Hidden views ingest
// every byte without painting or depending on throttled animation frames.
const jobs = new Set<OutputQueue>()
let timer: ReturnType<typeof setTimeout> | undefined
function schedule() {
  if (timer !== undefined || !jobs.size) return
  timer = setTimeout(() => {
    timer = undefined
    const deadline = performance.now() + 4
    do {
      const job = jobs.values().next().value as OutputQueue | undefined
      if (!job) break
      jobs.delete(job)
      if (job.step()) jobs.add(job)
    } while (performance.now() < deadline)
    schedule()
  }, 0)
}

export class OutputQueue {
  private chunks: Array<{data:string | Uint8Array;done?:()=>void}> = []
  private head = 0
  private offset = 0
  private size = 0
  private paused = false
  private error: unknown
  private waiters: Array<{resolve:()=>void;reject:(error:unknown)=>void}> = []
  constructor(private readonly consume:(data:string | Uint8Array)=>void, private readonly pressure:(paused:boolean)=>void, private readonly onError:(error:unknown)=>void = () => {}) {}
  get pendingCharacters() { return this.size }
  enqueue(data:string | Uint8Array, done?:()=>void) {
    if (this.error) throw this.error
    if (!data.length) {done?.();return}
    this.chunks.push({data,done}); this.size += data.length
    if (this.size >= 512*1024 && !this.paused) { this.paused = true; this.pressure(true) }
    jobs.add(this); schedule()
  }
  step():boolean {
    const entry = this.chunks[this.head]
    if (entry === undefined || this.error) return false
    const chunk = entry.data
    const end = Math.min(chunk.length, this.offset + 16*1024)
    const part = chunk.slice(this.offset,end)
    try { this.consume(part) } catch (error) {
      // Keep the failed payload for diagnosis, stop its producer, and let
      // sibling queues continue. Never silently discard parser failures.
      this.error = error
      if (!this.paused) {this.paused=true;this.pressure(true)}
      for (const waiter of this.waiters.splice(0)) waiter.reject(error)
      this.onError(error)
      return false
    }
    this.size -= end-this.offset; this.offset = end
    if (end === chunk.length) { this.head++; this.offset = 0; if(entry.done) queueMicrotask(entry.done) }
    if (this.paused && this.size < 128*1024) { this.paused = false; this.pressure(false) }
    if (this.head === this.chunks.length) {
      this.chunks = []; this.head = 0
      for (const waiter of this.waiters.splice(0)) waiter.resolve()
      return false
    }
    if (this.head >= 128) {this.chunks = this.chunks.slice(this.head);this.head = 0}
    return true
  }
  flush():Promise<void> {
    if (this.error) return Promise.reject(this.error)
    return this.size ? new Promise((resolve,reject)=>this.waiters.push({resolve,reject})) : Promise.resolve()
  }
  clear() {
    jobs.delete(this);this.chunks=[];this.head=0;this.offset=0;this.size=0;this.error=undefined
    if (this.paused) this.pressure(false)
    this.paused=false
    for (const waiter of this.waiters.splice(0)) waiter.resolve()
    if (!jobs.size && timer !== undefined) {clearTimeout(timer);timer=undefined}
  }
}
