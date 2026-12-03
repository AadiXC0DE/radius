import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { GOOGLE_ACP_AUTH_METHOD } from '@main/lib/agent-runtime/acp-login.ts'

export const ANTIGRAVITY_ACP_APP_DATA_DIRECTORY = 'antigravity-acp'

export async function launchAntigravityAcp(
  executable: string,
  cwd: string,
  profile: string,
  environment: NodeJS.ProcessEnv,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const configDirectory = join(profile, ANTIGRAVITY_ACP_APP_DATA_DIRECTORY)
  await mkdir(configDirectory, { recursive: true, mode: 0o700 })
  try {
    await writeFile(join(configDirectory, 'settings.json'), JSON.stringify({
      auth: { type: GOOGLE_ACP_AUTH_METHOD },
    }) + '\n', { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  signal?.throwIfAborted()
  return spawn(executable, [
    'acp', '--gemini-dir', profile, '--app-data-dir', ANTIGRAVITY_ACP_APP_DATA_DIRECTORY, '--disable-telemetry',
  ], {
    cwd,
    env: {
      ...environment,
      GEMINI_HOME: profile,
      AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
      AGY_ACP_FORCE_FILE_STORAGE: '1',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    signal,
  })
}
