import assert from 'node:assert/strict'
import test from 'node:test'

import * as channels from '../../src/shared/project-settings/contracts'
import { loadSourceDeclarations } from '../helpers/source-declarations'

// Runs the real project-settings IPC handlers with a fake ipcMain and a fake
// project-settings service, so the test sees exactly what a renderer would.

const variables = () => [
  { id: 'a', name: 'API_TOKEN', value: 'sk-live-secret', secret: true },
  { id: 'b', name: 'PORT', value: '3000', secret: false },
]
const settings = () => ({ environmentVariables: variables(), scripts: { runScripts: [] } })
const snapshot = () => ({
  projectPath: '/repo',
  effective: settings(),
  local: { path: '/repo/.radius/local.toml', settings: settings() },
  shared: { path: '/repo/radius.toml', settings: settings() },
})

function harness(overrides: Record<string, unknown> = {}) {
  const handlers = new Map<string, (event: unknown, request: unknown) => unknown>()
  const calls: unknown[][] = []
  const service = {
    getProjectSettingsSnapshot: (path: string) => { calls.push(['get', path]); return snapshot() },
    updateLocalProjectSettings: (request: unknown) => { calls.push(['update', request]); return { success: true, snapshot: snapshot() } },
    resetLocalProjectSettings: (path: string, revision: unknown) => { calls.push(['reset', path, revision]); return { success: true, snapshot: snapshot() } },
    openProjectSettingsFile: (request: { kind?: string }) => ({ success: true, path: `/repo/${request.kind}.toml` }),
    onProjectSettingsChanged: () => {},
    openProjectGitFile: async (project: string, path: string, app: unknown) => { calls.push(['open', project, path, app]); return { success: true } },
    listAvailableProjectGitOpenFileApps: () => ['system', 'cursor', 'vscode'],
    ...overrides,
  }
  const { registerProjectSettingsHandlers } = loadSourceDeclarations(
    'src/main/features/project-settings/project-settings-ipc.ts',
    ['sourceProjectPath', 'redactSnapshot', 'redactResponse', 'registerProjectSettingsHandlers'],
    {
      ...channels,
      ...service,
      ipcMain: { handle: (channel: string, handler: (event: unknown, request: unknown) => unknown) => handlers.set(channel, handler) },
      webContents: { getAllWebContents: () => [] },
      // A worktree's settings live with its source project.
      resolveSourceProjectPathForWorkspace: (path: string) => path.replace('/worktrees/feature', ''),
    },
  )
  registerProjectSettingsHandlers()
  const invoke = (channel: string, request: unknown) => handlers.get(channel)!({}, request)
  return { invoke, calls }
}

function assertRedacted(settingsSnapshot: { environmentVariables: Array<Record<string, unknown>> }) {
  assert.deepEqual(settingsSnapshot.environmentVariables, [
    { id: 'a', name: 'API_TOKEN', value: '', secret: true, redacted: true },
    { id: 'b', name: 'PORT', value: '3000', secret: false },
  ])
}

test('project settings sent to the renderer never contain secret values', async () => {
  const { invoke, calls } = harness()
  const responses = [
    await invoke(channels.PROJECT_SETTINGS_GET_CHANNEL, { projectPath: '/repo/worktrees/feature' }),
    await invoke(channels.PROJECT_SETTINGS_UPDATE_LOCAL_CHANNEL, { projectPath: '/repo', expectedRevision: 1, settings: {} }),
    await invoke(channels.PROJECT_SETTINGS_RESET_LOCAL_CHANNEL, { projectPath: '/repo', expectedRevision: 2 }),
  ] as Array<{ success: boolean; snapshot: ReturnType<typeof snapshot> & { availableOpenFileApps: string[] } }>
  for (const response of responses) {
    assert.equal(response.success, true)
    assertRedacted(response.snapshot.effective)
    assertRedacted(response.snapshot.local.settings)
    assertRedacted(response.snapshot.shared.settings)
    assert.deepEqual(response.snapshot.availableOpenFileApps, ['system', 'cursor', 'vscode'])
  }
  assert.deepEqual(calls[0], ['get', '/repo'], 'a worktree reads its source project settings')
  assert.deepEqual(calls[2], ['reset', '/repo', 2])
})

test('failed project settings responses pass through and read errors become failures', async () => {
  const failed = { success: false, error: 'revision conflict' }
  const { invoke } = harness({
    updateLocalProjectSettings: () => failed,
    getProjectSettingsSnapshot: () => { throw new Error('unreadable radius.toml') },
  })
  assert.deepEqual(await invoke(channels.PROJECT_SETTINGS_UPDATE_LOCAL_CHANNEL, { projectPath: '/repo' }), failed)
  assert.deepEqual(await invoke(channels.PROJECT_SETTINGS_GET_CHANNEL, { projectPath: '/repo' }),
    { success: false, error: 'unreadable radius.toml' })
})

test('shared settings open in the editor the user picked', async () => {
  const { invoke, calls } = harness()
  const response = await invoke(channels.PROJECT_SETTINGS_OPEN_FILE_CHANNEL, { projectPath: '/repo/worktrees/feature', kind: 'shared', app: 'cursor' })
  assert.deepEqual(response, { success: true, path: '/repo/shared.toml' })
  assert.deepEqual(calls.at(-1), ['open', '/repo', '/repo/shared.toml', 'cursor'])

  const failing = harness({ openProjectGitFile: async () => ({ success: false, error: 'Cursor is not installed' }) })
  assert.deepEqual(await failing.invoke(channels.PROJECT_SETTINGS_OPEN_FILE_CHANNEL, { projectPath: '/repo', kind: 'shared', app: 'cursor' }),
    { success: false, error: 'Cursor is not installed' })
})
