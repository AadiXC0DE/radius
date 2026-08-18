import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '../..')

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(root, relativePath), 'utf8')
}

test('project environment reaches terminals and every agent runtime', async () => {
  const [terminal, chatTurns, externalHarness, piRunner, piHost] = await Promise.all([
    source('src/main/lib/terminal/terminal-session.ts'),
    source('src/main/lib/chat/chat-turn-service.ts'),
    source('src/main/lib/agent-runtime/extensions/external-process-adapter.ts'),
    source('src/main/lib/pi/pi-runner.ts'),
    source('src/main/lib/agent-runtime/host/agent-host-entry.ts'),
  ])

  assert.match(terminal, /\.\.\.getProjectSettingsEnvironment\(sourceProjectPath\)/)
  assert.match(terminal, /RADIUS_PROJECT_ROOT: sourceProjectPath/)
  assert.match(chatTurns, /environment: this\.projectExecutionEnvironment\(cwd\)/)
  assert.match(externalHarness, /secrets: input\.environment \? \{ env: input\.environment \}/)
  assert.match(piRunner, /environment: opts\.environment/)
  assert.match(piHost, /\.\.\.environment,[\s\S]*INSPECTOR_PI_RUNTIME_OPTIONS_FILE/)
  assert.match(piHost, /getEnvironmentKey\(environment\)/)
})

test('project scripts use the terminal runner and setup completion marker', async () => {
  const [service, session, header, newtab] = await Promise.all([
    source('src/main/lib/terminal/terminal-service.ts'),
    source('src/main/lib/terminal/terminal-session.ts'),
    source('src/renderer/features/terminal/terminal-tabs-header.tsx'),
    source('src/renderer/internal-pages/newtab/NewTab.tsx'),
  ])
  assert.match(service, /scripts\.runScripts\.find/)
  assert.match(session, /radius-project-script:/)
  assert.match(session, /updateRadiusWorktreeSetupStatus/)
  assert.match(header, /aria-label="Run project script"/)
  assert.match(newtab, /setupStatus === 'pending'/)
  assert.match(newtab, /runProjectScript\(\{ kind: 'setup' \}\)/)
})

test('renderer project settings snapshots redact secret values', async () => {
  const [ipc, page] = await Promise.all([
    source('src/main/features/project-settings/project-settings-ipc.ts'),
    source('src/renderer/internal-pages/project-settings/main.tsx'),
  ])
  assert.match(ipc, /redacted: true, value: ''/)
  assert.match(ipc, /redactResponse\(updateLocalProjectSettings/)
  assert.match(page, /variable\.redacted[\s\S]*Stored secret/)
})

test('shared settings open in the configured IDE', async () => {
  const [ipc, page, openButton] = await Promise.all([
    source('src/main/features/project-settings/project-settings-ipc.ts'),
    source('src/renderer/internal-pages/project-settings/main.tsx'),
    source('src/renderer/internal-pages/project-settings/open-shared-settings-button.tsx'),
  ])
  assert.match(ipc, /openProjectGitFile\([\s\S]*request\.app/)
  assert.match(ipc, /availableOpenFileApps: listAvailableProjectGitOpenFileApps\(\)/)
  assert.match(page, /useProjectGitPreferredEditor\(\)/)
  assert.match(page, /app,/)
  assert.match(openButton, /onOpen\(openApp\)/)
  assert.match(openButton, /Open \{filename\}/)
  assert.match(openButton, /PROJECT_GIT_OPEN_FILE_APP_OPTIONS\.filter/)
  assert.match(openButton, /availableOptions\.map/)
})
