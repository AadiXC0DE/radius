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
  assert.match(chatTurns, /environment: this\.projectExecutionEnvironment\(cwd, request, active\)/)
  assert.match(externalHarness, /secrets: input\.environment \? \{ env: input\.environment \}/)
  assert.match(piRunner, /environment: opts\.environment/)
  assert.match(piHost, /\.\.\.environment,[\s\S]*INSPECTOR_PI_RUNTIME_OPTIONS_FILE/)
  assert.match(piHost, /getEnvironmentKey\(environment\)/)
})

test('run scripts use terminals while worktree setup runs in the background', async () => {
  const [
    service,
    session,
    header,
    setupService,
    setupProcessTree,
    worktreeIpc,
    worktreeService,
    recentWorkspaces,
    main,
    worktreeDialogs,
    projectWorkspaceService,
    newtab,
    setupStatus,
  ] = await Promise.all([
    source('src/main/lib/terminal/terminal-service.ts'),
    source('src/main/lib/terminal/terminal-session.ts'),
    source('src/renderer/features/terminal/terminal-tabs-header.tsx'),
    source('src/main/features/worktrees/worktree-setup-service.ts'),
    source('src/main/features/worktrees/worktree-setup-process-tree.ts'),
    source('src/main/features/worktrees/worktree-ipc.ts'),
    source('src/main/features/worktrees/worktree-service.ts'),
    source('src/main/features/workspaces/recent-workspaces-service.ts'),
    source('src/main/index.ts'),
    source('src/renderer/features/tabs/hooks/use-worktree-dialogs.tsx'),
    source('src/renderer/features/tabs/runtime/project-workspace-service.ts'),
    source('src/renderer/internal-pages/newtab/NewTab.tsx'),
    source('src/renderer/internal-pages/newtab/components/worktree-setup-status.tsx'),
  ])
  assert.match(service, /scripts\.runScripts\.find/)
  assert.match(session, /radius-project-script:/)
  assert.match(header, /aria-label="Run project script"/)
  assert.doesNotMatch(header, /<option value="setup">Setup<\/option>/)
  assert.match(setupService, /spawnWorktreeProcess\(shell\.command, shell\.args/)
  assert.match(setupProcessTree, /stdio: \['ignore', 'pipe', 'pipe'\]/)
  assert.match(setupProcessTree, /process\.platform === 'win32'[\s\S]*spawnWindowsWorktreeProcess\(command, args, options\)/)
  assert.match(setupProcessTree, /spawn\(command, args, \{ \.\.\.options, detached: true/)
  assert.match(setupService, /const terminated = await terminateSetupProcessTree\(run\.child\)/)
  assert.match(setupService, /child\.once\('close',[\s\S]*stopProcessTreeAndFinish\(run\)/)
  assert.match(setupService, /updateRadiusWorktreeSetupStatus/)
  assert.match(setupService, /radiusAutomationEnvironment\(request\.automationContext\)/)
  assert.match(setupProcessTree, /signalPosixProcessGroup\(child, 'SIGTERM'\)/)
  assert.match(setupProcessTree, /signalPosixProcessGroup\(child, 'SIGKILL'\)/)
  assert.match(worktreeIpc, /WORKTREE_DELETE_CHANNEL,[\s\S]*?deleteRadiusWorktree\(request\)/)
  assert.match(worktreeService, /await quiesceWorktreeActivity\(record, options\.activityPolicy \?\? 'cancel'\)[\s\S]*?const archiveCommand/)
  assert.match(worktreeService, /owners\.setup\.stop\(setupRequest,[\s\S]*?const results = await withTimeout\(/)
  assert.match(recentWorkspaces, /await browserShellWorktreeSetupService\.stop/)
  assert.match(main, /browserShellWorktreeSetupService\.stopAll\(\)/)
  assert.match(
    worktreeDialogs,
    /rendererProjectCommandService\.createWorktreeFromProjectGroup/,
  )
  assert.match(
    projectWorkspaceService,
    /openWorkspaceTab\(response\.workspace[\s\S]*this\.host\.runSetup/,
  )
  assert.match(projectWorkspaceService, /groupId: encodeGroupId\(result\.groupId\)/)
  assert.match(projectWorkspaceService, /tabId: encodeTabId\(result\.tabId\)/)
  assert.match(newtab, /attachedRecentProject\?\.setupStatus !== 'pending'/)
  assert.match(newtab, /window\.browserShell\.worktrees\.runSetup/)
  assert.doesNotMatch(newtab, /attempt < 40|setTimeout\(resolve, 100\)/)
  assert.doesNotMatch(newtab, /setIsTerminalOpen\(true\)[\s\S]{0,200}kind: 'setup'/)
  assert.match(setupStatus, /window\.browserShell\.worktrees\.getSetup/)
  assert.match(setupStatus, /status === 'pending'[\s\S]*Start setup/)
  assert.match(setupStatus, /Retry setup/)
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
