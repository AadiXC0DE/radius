import type { ChildProcess } from 'node:child_process'

import { FOLDERS_IN_EXAMINED_LIMIT, FOLDERS_IN_LIMIT, scriptFailure, startScript, type Place } from './host.ts'

/**
 * Reads the folders of one place, one folder after another, over a connection
 * that is kept open: for a person walking another Mac's folders, where a new
 * ssh connection for every step is a wait at every step.
 *
 * A small loop runs there. Each line it is sent is a folder (its bytes in hex,
 * so a path may hold anything; an empty line is the home folder); each answer
 * is NUL-separated fields that begin with a marker and end with a field no
 * folder can be called.
 */

const MARKER = 'radius-folders'
/** Ends an answer. No folder is called this: a name has no `/` in it, and a path does not end in one. */
const END = '/end/'

/** `$1` the most folders to print, `$2` the most entries to look at, for each folder asked for. */
const BROWSE_SCRIPT = [
  'while IFS= read -r asked; do',
  '  dir=$(printf "%s" "$asked" | /usr/bin/xxd -r -p);',
  '  [ -n "$dir" ] || dir=$HOME;',
  '  case "$dir" in "~") dir=$HOME ;; "~/"*) dir=$HOME/${dir#"~/"} ;; esac;',
  '  if cd -P -- "$dir" 2>/dev/null; then',
  `    printf "\\0%s\\0ok\\0%s\\0" ${MARKER} "$PWD";`,
  '    listed=0; examined=0;',
  '    for entry in *; do',
  '      examined=$((examined + 1)); [ "$examined" -gt "$2" ] && break;',
  '      [ -d "$entry" ] || continue;',
  '      printf "%s\\0" "$entry";',
  '      listed=$((listed + 1)); [ "$listed" -ge "$1" ] && break;',
  '    done;',
  `  else printf "\\0%s\\0gone\\0" ${MARKER}; fi;`,
  `  printf "%s\\0" "${END}";`,
  'done',
].join(' ')

type Listed = { folder: string; names: string[] } | null

interface Waiting {
  resolve: (listed: Listed) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export class FolderBrowser {
  private child: ChildProcess | null = null
  private ready: Promise<boolean> = Promise.resolve(false)
  private stdout = ''
  private stderr = ''
  private status: number | null = null
  private readonly waiting: Waiting[] = []
  private closed = false

  constructor(
    private readonly place: Place,
    private readonly options: { timeoutMs?: number } = {},
  ) {}

  private what(): string {
    return `Could not read the folders${this.place ? ` on ${this.place.name}` : ''}`
  }

  /** The loop at the place, started when there is none running. */
  private running(): ChildProcess {
    if (this.child) return this.child
    const { child, ready } = startScript(this.place, BROWSE_SCRIPT, 'radius-folders', [String(FOLDERS_IN_LIMIT), String(FOLDERS_IN_EXAMINED_LIMIT)])
    this.child = child
    this.ready = ready
    this.stdout = ''
    this.stderr = ''
    this.status = null
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      if (this.child !== child) return
      this.stdout += chunk
      this.answer()
    })
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      if (this.child === child) this.stderr = (this.stderr + chunk).slice(-4_000)
    })
    const ended = (status: number | null): void => {
      if (this.child !== child) return
      this.status = status
      this.child = null
      // Whoever was waiting is told why; the next question starts a new loop.
      this.failAll(scriptFailure(this.place, this.what(), { status, stdout: '', stderr: this.stderr }))
    }
    child.once('close', ended)
    child.once('error', () => ended(null))
    return child
  }

  /** Hands every whole answer in what has been read to whoever asked, in the order they asked. */
  private answer(): void {
    const end = `\0${END}\0`
    for (let at = this.stdout.indexOf(end); at >= 0; at = this.stdout.indexOf(end)) {
      const fields = this.stdout.slice(0, at).split('\0')
      this.stdout = this.stdout.slice(at + end.length)
      const waiting = this.waiting.shift()
      if (!waiting) continue
      clearTimeout(waiting.timer)
      // What a login prints comes before the first NUL: the first field that is the marker is ours.
      const marker = fields.indexOf(MARKER)
      const folder = fields[marker + 2] ?? ''
      if (marker < 0) waiting.reject(new Error(`${this.what()}: it answered with something else`))
      else if (fields[marker + 1] !== 'ok' || !folder.startsWith('/')) waiting.resolve(null)
      else {
        waiting.resolve({
          folder,
          names: fields.slice(marker + 3)
            .filter((name) => name !== '')
            .slice(0, FOLDERS_IN_LIMIT)
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
        })
      }
    }
  }

  private failAll(error: Error): void {
    for (const waiting of this.waiting.splice(0)) {
      clearTimeout(waiting.timer)
      waiting.reject(error)
    }
  }

  /**
   * The folders in a folder there, with the folder as it is really named. Null
   * when it is not a folder that can be opened. `~` and `~/…` are in the home
   * folder, and nothing is the home folder itself.
   */
  async list(folder: string): Promise<Listed> {
    if (this.closed) throw new Error(`${this.what()}: the card is closed`)
    const child = this.running()
    const limit = this.options.timeoutMs ?? 20_000
    // The wait for the loop to be there counts too: a Mac that connects and then says nothing
    // (a login that hangs, a check of which Mac it is that never ends) is given up on like any other.
    let late: NodeJS.Timeout | undefined
    const ready = await Promise.race([
      this.ready,
      new Promise<'late'>((resolve) => { late = setTimeout(() => resolve('late'), limit) }),
    ])
    clearTimeout(late)
    if (ready === 'late') throw this.giveUp(child)
    if (!ready) {
      throw scriptFailure(this.place, this.what(), { status: this.status, stdout: '', stderr: this.stderr })
    }
    if (this.child !== child || this.closed) throw new Error(`${this.what()}: the connection closed`)
    return new Promise<Listed>((resolve, reject) => {
      const timer = setTimeout(() => { this.giveUp(child) }, limit)
      this.waiting.push({ resolve, reject, timer })
      child.stdin?.write(`${Buffer.from(folder, 'utf8').toString('hex')}\n`)
    })
  }

  /**
   * Ends a loop that has stopped answering, and tells whoever was waiting on
   * it. One answer that never comes leaves the rest unanswerable, so the next
   * question starts a new loop.
   */
  private giveUp(child: ChildProcess): Error {
    const error = new Error(`${this.what()}: it did not answer in time`)
    if (this.child === child) this.child = null
    child.kill('SIGKILL')
    this.failAll(error)
    return error
  }

  /** Ends the loop. Whoever is still waiting is told the connection closed. */
  close(): void {
    if (this.closed) return
    this.closed = true
    const child = this.child
    this.child = null
    this.failAll(new Error(`${this.what()}: the connection closed`))
    if (!child) return
    child.stdin?.end()
    // It ends by itself when its input does; a connection that hangs is not left behind.
    const timer = setTimeout(() => child.kill('SIGKILL'), 2_000)
    timer.unref()
    child.once('close', () => clearTimeout(timer))
  }
}
