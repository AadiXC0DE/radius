import { readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { runCodexAppServerAccountLogin } from './account-login.ts'
import { CodexAppServerClient } from './app-server-client.ts'
import { CODEX_OTHER_MACS_HOME_MODE } from './remote-auth.ts'
import { getUserCodexHome, resolveCodexAppServerEnv } from './user-config.ts'

/**
 * The ChatGPT sign-in Radius keeps for Codex on the person's other Macs
 * (Settings, AI, Other Macs). It lives in a Codex home of its own on this
 * Mac, where Codex signs in and renews it; see remote-auth for how it is lent.
 */
export type CodexOtherMacsSignInStatus =
  | { state: 'signed-out' }
  | { state: 'signing-in' }
  | { state: 'signed-in' }

export type CodexOtherMacsSignInResult =
  | { ok: true }
  | { ok: false; canceled?: boolean; message?: string }

export interface CodexOtherMacsSignInDependencies {
  env?: NodeJS.ProcessEnv
  /** Runs Codex's own browser sign-in for the home kept for other Macs. */
  login?: (signal: AbortSignal) => Promise<void>
  /** Signs that home out the way Codex does. */
  logout?: () => Promise<void>
  openExternal?: (url: string) => Promise<void> | void
  /** Optional hook called after a successful sign-in to sync the OAuth grant to the GCP Control Plane. */
  onSignedIn?: (signal: AbortSignal) => Promise<void> | void
  /** Optional hook called after signing out to delete the Codex credential from the GCP Control Plane. */
  onSignedOut?: () => Promise<void> | void
}

export class CodexOtherMacsSignIn {
  private inFlight: AbortController | null = null
  private syncQueue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: CodexOtherMacsSignInDependencies = {}) {}

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = this.syncQueue.then(work, work)
    this.syncQueue = run.catch(() => {})
    return run
  }

  private environment: Promise<NodeJS.ProcessEnv> | null = null

  /**
   * The environment Codex is started with for this home. The folder is read
   * from it, not from this process's own: a login shell can set `RADIUS_HOME`
   * where the app's launch environment does not, and the sign-in must be
   * looked for where Codex put it.
   */
  private codexEnvironment(): Promise<NodeJS.ProcessEnv> {
    this.environment ??= resolveCodexAppServerEnv({ cwd: homedir(), env: this.deps.env, homeMode: CODEX_OTHER_MACS_HOME_MODE })
    return this.environment
  }

  private async authPath(): Promise<string> {
    return join(getUserCodexHome(await this.codexEnvironment()), 'auth.json')
  }

  /** Whether Codex holds a ChatGPT sign-in in that home: it keeps one as a refresh token in `auth.json`. */
  private async signedIn(): Promise<boolean> {
    try {
      const auth: unknown = JSON.parse(await readFile(await this.authPath(), 'utf8'))
      const tokens = auth && typeof auth === 'object' ? (auth as { tokens?: unknown }).tokens : null
      const refresh = tokens && typeof tokens === 'object' ? (tokens as { refresh_token?: unknown }).refresh_token : null
      return typeof refresh === 'string' && refresh.length > 0
    } catch {
      return false
    }
  }

  async status(): Promise<CodexOtherMacsSignInStatus> {
    if (this.inFlight) return { state: 'signing-in' }
    return { state: await this.signedIn() ? 'signed-in' : 'signed-out' }
  }

  async signIn(): Promise<CodexOtherMacsSignInResult> {
    if (this.inFlight) return { ok: false, message: 'A sign-in is already under way.' }
    const controller = new AbortController()
    this.inFlight = controller
    try {
      await (this.deps.login ?? ((signal) => runCodexAppServerAccountLogin({
        env: this.deps.env,
        homeMode: CODEX_OTHER_MACS_HOME_MODE,
        signal,
        ...(this.deps.openExternal ? { openExternal: this.deps.openExternal } : {}),
      })))(controller.signal)
      if (controller.signal.aborted) return { ok: false, canceled: true }
      let cloudError: Error | null = null
      let syncedCloud = false
      await this.serialize(async () => {
        if (controller.signal.aborted) return
        try {
          await this.deps.onSignedIn?.(controller.signal)
          syncedCloud = Boolean(this.deps.onSignedIn)
        } catch (error) {
          if (!controller.signal.aborted) {
            cloudError = error instanceof Error ? error : new Error(String(error))
          }
        }
        if (controller.signal.aborted && syncedCloud) {
          try {
            await this.deps.onSignedOut?.()
          } catch {
            // Best-effort cloud cleanup on cancel.
          }
        }
      })
      if (controller.signal.aborted) return { ok: false, canceled: true }
      if (cloudError) return { ok: false, message: (cloudError as Error).message }
      return { ok: true }
    } catch (error) {
      if (controller.signal.aborted) return { ok: false, canceled: true }
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    } finally {
      if (this.inFlight === controller) this.inFlight = null
    }
  }

  cancel(): void {
    this.inFlight?.abort()
  }

  async signOut(): Promise<void> {
    this.cancel()
    try {
      await (this.deps.logout ?? (() => this.logoutWithCodex()))()
    } finally {
      // Whatever Codex made of it, the sign-in is not left on disk after the person chose Sign Out.
      await rm(await this.authPath(), { force: true })
      // Wait for any canceled in-flight cloud upload to finish BEFORE deleting the cloud grant (#35).
      await this.serialize(async () => {
        try {
          await this.deps.onSignedOut?.()
        } catch {
          // Local sign-out always succeeds even if cloud control plane is unreachable.
        }
      })
    }
  }

  private async logoutWithCodex(): Promise<void> {
    const client = new CodexAppServerClient({ cwd: homedir(), env: await this.codexEnvironment() })
    try {
      await client.initialize()
      await client.request('account/logout', undefined, { timeoutMs: 15_000 })
    } finally {
      client.close()
    }
  }
}
