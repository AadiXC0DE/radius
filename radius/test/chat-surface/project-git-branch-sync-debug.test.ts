// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'

const shell = Object.getOwnPropertyDescriptor(window, 'browserShell')
afterEach(() => {
  if (shell) Object.defineProperty(window, 'browserShell', shell)
  else Reflect.deleteProperty(window, 'browserShell')
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

async function loadDebug(enabled: boolean, debugLog?: (payload: unknown) => Promise<boolean>) {
  vi.resetModules()
  vi.stubEnv('VITE_INSPECTOR_PROJECT_GIT_TRACE', enabled ? '1' : '0')
  Object.defineProperty(window, 'browserShell', {
    configurable: true,
    value: debugLog ? { debugLog } : undefined,
  })
  vi.spyOn(console, 'info').mockImplementation(() => {})
  return (await import('../../src/renderer/features/project-git/debug/project-git-branch-sync-debug')).debugProjectGitBranchSync
}

it('keeps branch logging disabled unless the trace flag is enabled', async () => {
  const sink = vi.fn().mockResolvedValue(true)
  const debug = await loadDebug(false, sink)
  debug('workflow:status-received', { branch: 'example' })
  expect(sink).not.toHaveBeenCalled()
  expect(console.info).not.toHaveBeenCalled()
})

it('records enabled branch traces through the shared API without depending on the page protocol', async () => {
  const sink = vi.fn().mockResolvedValue(true)
  const debug = await loadDebug(true, sink)
  debug('workflow:status-received', { branch: 'example' })
  expect(sink).toHaveBeenCalledExactlyOnceWith({
    runId: 'project-git-branch-sync',
    hypothesisId: 'branch-sync',
    location: 'project-git-branch-sync-debug',
    message: 'workflow:status-received',
    data: { branch: 'example', timestamp: expect.any(String), performanceNowMs: expect.any(Number) },
  })
})

it('keeps branch operations working when the log bridge rejects, throws, or is absent', async () => {
  for (const sink of [
    vi.fn().mockRejectedValue(new Error('Host unavailable')),
    vi.fn(() => { throw new Error('Bridge detached') }),
    undefined,
  ]) {
    const debug = await loadDebug(true, sink)
    expect(() => debug('workflow:status-received')).not.toThrow()
    await Promise.resolve()
  }
})
