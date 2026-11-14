export type CliLoginPhase = 'process-start' | 'login-process' | 'browser-sign-in'
export type CliLoginFailureKind = 'launch' | 'timeout' | 'certificate' | 'connection' | 'rejected' | 'process-exit' | 'unknown'

export interface CliLoginFailureDetails {
  phase: CliLoginPhase
  failureKind: CliLoginFailureKind
  durationMs: number
  outputChars: number
  browserLinkSeen: boolean
  exitCode?: number
  signal?: number
}

export class CliLoginError extends Error {
  constructor(message: string, readonly details: CliLoginFailureDetails) {
    super(message)
    this.name = 'CliLoginError'
  }
}

/** Raw CLI output stays in this bounded scanner and never enters telemetry. */
export class CliLoginDiagnostics {
  private readonly startedAt = Date.now()
  private tail = ''
  private phase: CliLoginPhase = 'process-start'
  private outputChars = 0
  private failureKind: CliLoginFailureKind = 'unknown'
  private exitCode?: number
  private signal?: number

  started(): void {
    this.phase = 'login-process'
  }

  observe(chunk: string): void {
    this.outputChars = Math.min(Number.MAX_SAFE_INTEGER, this.outputChars + chunk.length)
    this.tail = (this.tail + chunk).slice(-4096)
    // Seeing the CLI's link establishes only that it reached the browser step,
    // not that the browser opened or the callback/token exchange succeeded.
    if (/https:\/\/(?:claude\.com|claude\.ai|platform\.claude\.com)\/[^\s]*oauth\/authorize\b/i.test(this.tail)) {
      this.phase = 'browser-sign-in'
    }
    if (/execvp\(3\) failed|posix_spawnp failed|Failed to execute process/i.test(this.tail)) this.failureKind = 'launch'
    else if (/certificate|CERT_|unknown.?issuer|TLS handshake/i.test(this.tail)) this.failureKind = 'certificate'
    else if (/ECONN(?:RESET|REFUSED)|ENOTFOUND|EAI_AGAIN|fetch failed|network error/i.test(this.tail)) this.failureKind = 'connection'
    else if (/authorization failed|access_denied|invalid_grant|invalid request format/i.test(this.tail)) this.failureKind = 'rejected'
  }

  exited(exitCode: number | undefined, signal: number | undefined): void {
    if (Number.isSafeInteger(exitCode)) this.exitCode = exitCode
    if (Number.isSafeInteger(signal) && signal) this.signal = signal
  }

  timedOut(): void {
    if (this.failureKind === 'unknown') this.failureKind = 'timeout'
  }

  failure(error: unknown): CliLoginError {
    const failureKind = this.phase === 'process-start' ? 'launch'
      : this.failureKind !== 'unknown' ? this.failureKind
        : this.exitCode !== undefined || this.signal !== undefined ? 'process-exit' : 'unknown'
    return new CliLoginError(error instanceof Error ? error.message : 'CLI login failed.', {
      phase: this.phase,
      failureKind,
      durationMs: Math.max(0, Date.now() - this.startedAt),
      outputChars: this.outputChars,
      browserLinkSeen: this.phase === 'browser-sign-in',
      ...(this.exitCode !== undefined ? { exitCode: this.exitCode } : {}),
      ...(this.signal !== undefined ? { signal: this.signal } : {}),
    })
  }
}
