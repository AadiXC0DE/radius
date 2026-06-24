import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path, { join } from 'node:path'

import {
  _migrateDefaultSolHomeForTests,
} from '../../src/main/lib/persistence/sol-home-migration.ts'
import {
  ensureAgentChatSchema,
  openAgentChatDatabase,
} from '../../src/main/lib/chat/chat-sqlite.ts'
import {
  expandSolBrowserHomePath,
  solBrowserHome,
  solBrowserStatePath,
  solPiSessionsRoot,
} from '../../src/main/lib/persistence/sol-browser-state.ts'
import {
  solBrowserConfigRoot,
  solMemoryRoot,
  solMemoryRolloutsRoot,
} from '../../src/main/lib/memory/memory-config.ts'

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Sol Test',
  GIT_AUTHOR_EMAIL: 'sol-test@example.com',
  GIT_COMMITTER_NAME: 'Sol Test',
  GIT_COMMITTER_EMAIL: 'sol-test@example.com',
}

function restoreEnv(name: string, previous: string | undefined): void {
  if (previous === undefined) delete process.env[name]
  else process.env[name] = previous
}

function withSolHomeEnv<T>(action: () => T): T {
  const previousSolHome = process.env.SOL_HOME
  const previousLegacyHome = process.env.SOL_BROWSER_HOME
  try {
    return action()
  } finally {
    restoreEnv('SOL_HOME', previousSolHome)
    restoreEnv('SOL_BROWSER_HOME', previousLegacyHome)
  }
}

function withMutedConsoleWarn<T>(action: () => T): T {
  const previousWarn = console.warn
  console.warn = () => {}
  try {
    return action()
  } finally {
    console.warn = previousWarn
  }
}

function writeJson(filePath: string, value: unknown): void {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, 'utf8')) as T
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: GIT_ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function createGitRepo(repoPath: string): void {
  mkdirSync(repoPath, { recursive: true })
  git(repoPath, ['init'])
  git(repoPath, ['config', 'user.name', 'Sol Test'])
  git(repoPath, ['config', 'user.email', 'sol-test@example.com'])
  git(repoPath, ['config', 'commit.gpgsign', 'false'])
  writeFileSync(path.join(repoPath, 'tracked.txt'), 'base\n', 'utf8')
  git(repoPath, ['add', '.'])
  git(repoPath, ['commit', '-m', 'initial commit', '--no-gpg-sign'])
}

function readLinkedGitDir(worktreePath: string): string {
  const gitFile = readFileSync(path.join(worktreePath, '.git'), 'utf8').trim()
  const match = /^gitdir:\s*(.+)$/i.exec(gitFile)
  assert.ok(match)
  return path.resolve(worktreePath, match[1].trim())
}

function chatHistoryHashPart(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24)
}

test('memory filesystem artifacts live under the Sol user-root config folder', () => {
  withSolHomeEnv(() => {
    const dir = mkdtempSync(join(tmpdir(), 'sol-browser-home-'))
    try {
      delete process.env.SOL_HOME
      process.env.SOL_BROWSER_HOME = dir
      assert.equal(solBrowserConfigRoot(), dir)
      assert.equal(solMemoryRoot(), join(dir, 'memories'))
      assert.equal(solMemoryRolloutsRoot(), join(dir, 'memory-rollouts'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

test('Sol durable state uses the shared user-root layout', () => {
  withSolHomeEnv(() => {
    const dir = mkdtempSync(join(tmpdir(), 'sol-browser-home-'))
    try {
      delete process.env.SOL_HOME
      process.env.SOL_BROWSER_HOME = dir
      assert.equal(solBrowserStatePath('agent-chat.sqlite'), join(dir, 'state', 'agent-chat.sqlite'))
      assert.equal(solPiSessionsRoot(), join(dir, 'pi-sessions'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

test('Sol browser home supports tilde expansion', () => {
  assert.equal(expandSolBrowserHomePath('~/example-sol-home'), join(homedir(), 'example-sol-home'))
  assert.equal(expandSolBrowserHomePath('~'), homedir())
})

test('Sol home prefers SOL_HOME while preserving SOL_BROWSER_HOME as a fallback', () => {
  withSolHomeEnv(() => {
    const root = mkdtempSync(join(tmpdir(), 'sol-home-env-'))
    const solHome = join(root, 'new-sol-home')
    const legacyHome = join(root, 'legacy-sol-home')
    try {
      process.env.SOL_HOME = solHome
      process.env.SOL_BROWSER_HOME = legacyHome
      assert.equal(solBrowserHome(), solHome)
      assert.equal(solBrowserStatePath('agent-chat.sqlite'), join(solHome, 'state', 'agent-chat.sqlite'))

      delete process.env.SOL_HOME
      assert.equal(solBrowserHome(), legacyHome)
      assert.equal(solBrowserStatePath('agent-chat.sqlite'), join(legacyHome, 'state', 'agent-chat.sqlite'))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

test('default Sol home migrates legacy .sol-browser metadata to .sol', () => {
  const root = mkdtempSync(join(tmpdir(), 'sol-home-metadata-'))
  const legacyHome = join(root, '.sol-browser')
  const solHome = join(root, '.sol')
  const legacyWorktreePath = join(legacyHome, 'worktrees', 'abc123', 'inspector')
  const solWorktreePath = join(solHome, 'worktrees', 'abc123', 'inspector')

  try {
    mkdirSync(legacyWorktreePath, { recursive: true })
    writeJson(join(legacyHome, 'worktrees', 'worktrees.json'), [
      {
        id: `worktree:${encodeURIComponent(legacyWorktreePath)}`,
        kind: 'worktree',
        rootPath: legacyWorktreePath,
        label: 'Legacy Worktree',
        createdAt: 1,
        lastUsedAt: 1,
        sourceProjectId: `project:${encodeURIComponent(legacyWorktreePath)}`,
        sourceProjectPath: legacyWorktreePath,
        worktree: {
          path: legacyWorktreePath,
          gitRoot: legacyWorktreePath,
          managedBy: 'sol',
        },
      },
    ])
    writeJson(join(legacyHome, 'state', 'recent-workspaces.json'), {
      version: 1,
      recentWorkspaces: [
        {
          path: legacyWorktreePath,
          name: 'Legacy Worktree',
          lastOpened: 1,
          kind: 'worktree',
          workspaceId: `worktree:${encodeURIComponent(legacyWorktreePath)}`,
          sourceProjectPath: legacyWorktreePath,
        },
      ],
    })

    assert.equal(_migrateDefaultSolHomeForTests(root), solHome)
    assert.equal(existsSync(legacyHome), false)
    assert.equal(existsSync(solHome), true)

    const worktrees = readJson<Array<{
      id: string
      rootPath: string
      sourceProjectId: string
      sourceProjectPath: string
      worktree: { path: string; gitRoot: string }
    }>>(join(solHome, 'worktrees', 'worktrees.json'))
    assert.equal(worktrees[0].id, `worktree:${encodeURIComponent(solWorktreePath)}`)
    assert.equal(worktrees[0].rootPath, solWorktreePath)
    assert.equal(worktrees[0].sourceProjectId, `project:${encodeURIComponent(solWorktreePath)}`)
    assert.equal(worktrees[0].sourceProjectPath, solWorktreePath)
    assert.equal(worktrees[0].worktree.path, solWorktreePath)
    assert.equal(worktrees[0].worktree.gitRoot, solWorktreePath)

    const recent = readJson<{
      recentWorkspaces: Array<{
        path: string
        workspaceId: string
        sourceProjectPath: string
      }>
    }>(join(solHome, 'state', 'recent-workspaces.json'))
    assert.equal(recent.recentWorkspaces[0].path, solWorktreePath)
    assert.equal(recent.recentWorkspaces[0].workspaceId, `worktree:${encodeURIComponent(solWorktreePath)}`)
    assert.equal(recent.recentWorkspaces[0].sourceProjectPath, solWorktreePath)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('default Sol home migrates when an empty .sol directory already exists', () => {
  const root = mkdtempSync(join(tmpdir(), 'sol-home-empty-target-'))
  const legacyHome = join(root, '.sol-browser')
  const solHome = join(root, '.sol')
  const legacyWorktreePath = join(legacyHome, 'worktrees', 'abc123', 'inspector')
  const solWorktreePath = join(solHome, 'worktrees', 'abc123', 'inspector')

  try {
    mkdirSync(solHome, { recursive: true })
    mkdirSync(join(solHome, 'state'), { recursive: true })
    writeFileSync(join(solHome, 'state', '.DS_Store'), '', 'utf8')
    mkdirSync(legacyWorktreePath, { recursive: true })
    writeJson(join(legacyHome, 'worktrees', 'worktrees.json'), [
      {
        id: `worktree:${encodeURIComponent(legacyWorktreePath)}`,
        kind: 'worktree',
        rootPath: legacyWorktreePath,
        label: 'Legacy Worktree',
        createdAt: 1,
        lastUsedAt: 1,
        worktree: {
          path: legacyWorktreePath,
          managedBy: 'sol',
        },
      },
    ])

    assert.equal(_migrateDefaultSolHomeForTests(root), solHome)
    assert.equal(existsSync(legacyHome), false)

    const worktrees = readJson<Array<{
      id: string
      rootPath: string
      worktree: { path: string }
    }>>(join(solHome, 'worktrees', 'worktrees.json'))
    assert.equal(worktrees[0].id, `worktree:${encodeURIComponent(solWorktreePath)}`)
    assert.equal(worktrees[0].rootPath, solWorktreePath)
    assert.equal(worktrees[0].worktree.path, solWorktreePath)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('default Sol home preserves empty unknown directories in existing .sol', () => {
  const root = mkdtempSync(join(tmpdir(), 'sol-home-unknown-empty-target-'))
  const legacyHome = join(root, '.sol-browser')
  const solHome = join(root, '.sol')

  try {
    mkdirSync(legacyHome, { recursive: true })
    mkdirSync(join(solHome, 'plugins'), { recursive: true })

    assert.equal(withMutedConsoleWarn(() => _migrateDefaultSolHomeForTests(root)), legacyHome)
    assert.equal(existsSync(legacyHome), true)
    assert.equal(existsSync(join(solHome, 'plugins')), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('default Sol home keeps legacy state when .sol has non-Sol contents', () => {
  const root = mkdtempSync(join(tmpdir(), 'sol-home-non-sol-target-'))
  const legacyHome = join(root, '.sol-browser')
  const solHome = join(root, '.sol')

  try {
    mkdirSync(legacyHome, { recursive: true })
    mkdirSync(solHome, { recursive: true })
    writeFileSync(join(solHome, 'README.txt'), 'not owned by Sol\n', 'utf8')

    assert.equal(withMutedConsoleWarn(() => _migrateDefaultSolHomeForTests(root)), legacyHome)
    assert.equal(existsSync(legacyHome), true)
    assert.equal(readFileSync(join(solHome, 'README.txt'), 'utf8'), 'not owned by Sol\n')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('default Sol home only rewrites paths inside the legacy home', () => {
  const root = mkdtempSync(join(tmpdir(), 'sol-home-path-boundary-'))
  const legacyHome = join(root, '.sol-browser')
  const solHome = join(root, '.sol')
  const legacyWorktreePath = join(legacyHome, 'worktrees', 'abc123', 'inspector')
  const solWorktreePath = join(solHome, 'worktrees', 'abc123', 'inspector')
  const externalSiblingPath = join(root, '.sol-browser-backup', 'repo')
  const fakeBin = join(root, 'bin')
  const fakeGitLog = join(root, 'git-repair.log')
  const previousPath = process.env.PATH

  try {
    mkdirSync(legacyWorktreePath, { recursive: true })
    mkdirSync(fakeBin, { recursive: true })
    const fakeGitPath = join(fakeBin, 'git')
    writeFileSync(fakeGitPath, `#!/bin/sh\nprintf '%s\\n' "$@" >> ${JSON.stringify(fakeGitLog)}\nexit 0\n`, 'utf8')
    chmodSync(fakeGitPath, 0o755)
    process.env.PATH = `${fakeBin}${path.delimiter}${previousPath ?? ''}`

    const externalGitDir = join(root, 'external-gitdir')
    mkdirSync(externalSiblingPath, { recursive: true })
    mkdirSync(externalGitDir, { recursive: true })
    writeFileSync(join(externalSiblingPath, '.git'), `gitdir: ${externalGitDir}\n`, 'utf8')
    writeFileSync(join(externalGitDir, 'commondir'), '.\n', 'utf8')

    writeJson(join(legacyHome, 'worktrees', 'worktrees.json'), [
      {
        id: `project:${encodeURIComponent(externalSiblingPath)}`,
        kind: 'project',
        rootPath: externalSiblingPath,
        worktree: {
          path: externalSiblingPath,
          managedBy: 'external',
        },
      },
    ])
    writeJson(join(legacyHome, 'state', 'recent-workspaces.json'), {
      version: 1,
      recentWorkspaces: [
        {
          path: legacyWorktreePath,
          workspaceId: `worktree:${encodeURIComponent(legacyWorktreePath)}`,
        },
        {
          path: externalSiblingPath,
          workspaceId: `project:${encodeURIComponent(externalSiblingPath)}`,
        },
      ],
    })

    assert.equal(_migrateDefaultSolHomeForTests(root), solHome)

    const recent = readJson<{
      recentWorkspaces: Array<{
        path: string
        workspaceId: string
      }>
    }>(join(solHome, 'state', 'recent-workspaces.json'))
    assert.equal(recent.recentWorkspaces[0].path, solWorktreePath)
    assert.equal(recent.recentWorkspaces[0].workspaceId, `worktree:${encodeURIComponent(solWorktreePath)}`)
    assert.equal(recent.recentWorkspaces[1].path, externalSiblingPath)
    assert.equal(recent.recentWorkspaces[1].workspaceId, `project:${encodeURIComponent(externalSiblingPath)}`)
    assert.equal(existsSync(fakeGitLog), false)
  } finally {
    restoreEnv('PATH', previousPath)
    rmSync(root, { recursive: true, force: true })
  }
})

test('default Sol home rewrites moved chat SQLite path references', () => {
  const root = mkdtempSync(join(tmpdir(), 'sol-home-sqlite-paths-'))
  const legacyHome = join(root, '.sol-browser')
  const solHome = join(root, '.sol')
  const legacyWorktreePath = join(legacyHome, 'worktrees', 'abc123', 'inspector')
  const solWorktreePath = join(solHome, 'worktrees', 'abc123', 'inspector')
  const externalSiblingPath = join(root, '.sol-browser-backup', 'repo')
  const sessionId = 'session-1'
  const legacyScopeHash = chatHistoryHashPart(legacyWorktreePath)
  const solScopeHash = chatHistoryHashPart(solWorktreePath)
  const sessionHash = chatHistoryHashPart(sessionId)
  const legacyThreadId = `${legacyScopeHash}:${sessionHash}`
  const solThreadId = `${solScopeHash}:${sessionHash}`

  try {
    mkdirSync(join(legacyHome, 'state'), { recursive: true })
    const db = openAgentChatDatabase({ dbPath: join(legacyHome, 'state', 'agent-chat.sqlite') })
    ensureAgentChatSchema(db)
    db.prepare(`
      INSERT INTO chat_sessions (
        scope_hash, session_hash, scope_id, session_id, persistence_root_path,
        updated_at, created_at, memory_mode
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      legacyScopeHash,
      sessionHash,
      `scope:project:${legacyWorktreePath}`,
      sessionId,
      legacyWorktreePath,
      2,
      1,
      'enabled',
    )
    db.prepare(`
      INSERT INTO chat_messages (
        scope_hash, session_hash, ordinal, message_id, role, message_json
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(legacyScopeHash, sessionHash, 0, 'message-1', 'user', '{"role":"user"}')
    db.prepare(`
      INSERT INTO chat_conversations (
        conversation_id, session_id, scope_id, persistence_root_path, label,
        preview, created_at, updated_at, last_used_at, workspace_kind, project_path
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'conversation-1',
      sessionId,
      `scope:project:${legacyWorktreePath}`,
      legacyWorktreePath,
      'Moved Chat',
      '',
      1,
      2,
      2,
      'project',
      legacyWorktreePath,
    )
    db.prepare(`
      INSERT INTO turn_file_changes (
        turn_id, seq, event_id, run_id, project_path, path, status, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run('turn-1', 0, 'event-1', 'run-1', legacyWorktreePath, 'file.ts', 'modified', 1)
    db.prepare(`
      INSERT INTO turn_file_changes (
        turn_id, seq, event_id, run_id, project_path, path, status, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run('turn-1', 1, 'event-2', 'run-1', externalSiblingPath, 'external.ts', 'modified', 1)
    db.prepare(`
      INSERT INTO memory_stage1_outputs (
        thread_id, scope_hash, session_hash, scope_id, session_id,
        persistence_root_path, rollout_path, source_updated_at, raw_memory,
        rollout_summary, cwd, generated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      legacyThreadId,
      legacyScopeHash,
      sessionHash,
      `scope:project:${legacyWorktreePath}`,
      sessionId,
      legacyWorktreePath,
      join(legacyHome, 'memory-rollouts', 'rollout.jsonl'),
      2,
      'memory',
      'summary',
      legacyWorktreePath,
      3,
    )
    db.prepare(`
      INSERT INTO memory_jobs (kind, job_key, status, retry_remaining)
      VALUES (?, ?, ?, ?)
    `).run('memory_stage1', legacyThreadId, 'done', 3)

    assert.equal(_migrateDefaultSolHomeForTests(root), solHome)

    const migratedDb = openAgentChatDatabase({ dbPath: join(solHome, 'state', 'agent-chat.sqlite') })
    const session = migratedDb.prepare(`
      SELECT scope_id, persistence_root_path
      FROM chat_sessions
      WHERE scope_hash = ? AND session_hash = ?
    `).get(solScopeHash, sessionHash) as { scope_id: string; persistence_root_path: string } | undefined
    assert.equal(session?.scope_id, `scope:project:${solWorktreePath}`)
    assert.equal(session?.persistence_root_path, solWorktreePath)
    assert.equal(
      (migratedDb.prepare(`
        SELECT count(*) AS count
        FROM chat_messages
        WHERE scope_hash = ? AND session_hash = ?
      `).get(solScopeHash, sessionHash) as { count: number }).count,
      1,
    )

    const conversation = migratedDb.prepare(`
      SELECT scope_id, persistence_root_path, project_path
      FROM chat_conversations
      WHERE conversation_id = ?
    `).get('conversation-1') as {
      scope_id: string
      persistence_root_path: string
      project_path: string
    } | undefined
    assert.equal(conversation?.scope_id, `scope:project:${solWorktreePath}`)
    assert.equal(conversation?.persistence_root_path, solWorktreePath)
    assert.equal(conversation?.project_path, solWorktreePath)
    assert.equal(
      (migratedDb.prepare('SELECT project_path FROM turn_file_changes WHERE event_id = ?')
        .get('event-1') as { project_path: string }).project_path,
      solWorktreePath,
    )
    assert.equal(
      (migratedDb.prepare('SELECT project_path FROM turn_file_changes WHERE event_id = ?')
        .get('event-2') as { project_path: string }).project_path,
      externalSiblingPath,
    )

    const memoryOutput = migratedDb.prepare(`
      SELECT scope_hash, scope_id, persistence_root_path, rollout_path, cwd
      FROM memory_stage1_outputs
      WHERE thread_id = ?
    `).get(solThreadId) as {
      scope_hash: string
      scope_id: string
      persistence_root_path: string
      rollout_path: string
      cwd: string
    } | undefined
    assert.equal(memoryOutput?.scope_hash, solScopeHash)
    assert.equal(memoryOutput?.scope_id, `scope:project:${solWorktreePath}`)
    assert.equal(memoryOutput?.persistence_root_path, solWorktreePath)
    assert.equal(memoryOutput?.rollout_path, join(solHome, 'memory-rollouts', 'rollout.jsonl'))
    assert.equal(memoryOutput?.cwd, solWorktreePath)
    assert.equal(
      (migratedDb.prepare('SELECT count(*) AS count FROM memory_jobs WHERE job_key = ?')
        .get(solThreadId) as { count: number }).count,
      1,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('default Sol home handles duplicate SQLite destination sessions', () => {
  const root = mkdtempSync(join(tmpdir(), 'sol-home-sqlite-duplicate-'))
  const legacyHome = join(root, '.sol-browser')
  const solHome = join(root, '.sol')
  const legacyWorktreePath = join(legacyHome, 'worktrees', 'abc123', 'inspector')
  const solWorktreePath = join(solHome, 'worktrees', 'abc123', 'inspector')
  const sessionId = 'session-1'
  const legacyScopeHash = chatHistoryHashPart(legacyWorktreePath)
  const solScopeHash = chatHistoryHashPart(solWorktreePath)
  const sessionHash = chatHistoryHashPart(sessionId)
  const legacyThreadId = `${legacyScopeHash}:${sessionHash}`
  const solThreadId = `${solScopeHash}:${sessionHash}`

  try {
    mkdirSync(join(legacyHome, 'state'), { recursive: true })
    const db = openAgentChatDatabase({ dbPath: join(legacyHome, 'state', 'agent-chat.sqlite') })
    ensureAgentChatSchema(db)
    for (const [scopeHash, scopeId, persistenceRootPath, createdAt] of [
      [legacyScopeHash, `scope:project:${legacyWorktreePath}`, legacyWorktreePath, 1],
      [solScopeHash, `scope:project:${solWorktreePath}`, solWorktreePath, 2],
    ] as const) {
      db.prepare(`
        INSERT INTO chat_sessions (
          scope_hash, session_hash, scope_id, session_id, persistence_root_path,
          updated_at, created_at, memory_mode
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(scopeHash, sessionHash, scopeId, sessionId, persistenceRootPath, createdAt, createdAt, 'enabled')
    }
    db.prepare(`
      INSERT INTO chat_messages (
        scope_hash, session_hash, ordinal, message_id, role, message_json
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(solScopeHash, sessionHash, 0, 'destination-message', 'user', '{"id":"destination-message"}')
    db.prepare(`
      INSERT INTO chat_messages (
        scope_hash, session_hash, ordinal, message_id, role, message_json
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(legacyScopeHash, sessionHash, 1, 'legacy-message', 'assistant', '{"id":"legacy-message"}')
    for (const [threadId, scopeHash, persistenceRootPath] of [
      [legacyThreadId, legacyScopeHash, legacyWorktreePath],
      [solThreadId, solScopeHash, solWorktreePath],
    ] as const) {
      db.prepare(`
        INSERT INTO memory_stage1_outputs (
          thread_id, scope_hash, session_hash, scope_id, session_id,
          persistence_root_path, rollout_path, source_updated_at, raw_memory,
          rollout_summary, cwd, generated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        threadId,
        scopeHash,
        sessionHash,
        `scope:project:${persistenceRootPath}`,
        sessionId,
        persistenceRootPath,
        join(path.dirname(path.dirname(persistenceRootPath)), 'memory-rollouts', `${threadId}.jsonl`),
        2,
        'memory',
        'summary',
        persistenceRootPath,
        3,
      )
    }
    db.prepare(`
      INSERT INTO memory_jobs (kind, job_key, status, retry_remaining)
      VALUES (?, ?, ?, ?)
    `).run('memory_stage1', legacyThreadId, 'done', 3)

    assert.equal(withMutedConsoleWarn(() => _migrateDefaultSolHomeForTests(root)), solHome)

    const migratedDb = openAgentChatDatabase({ dbPath: join(solHome, 'state', 'agent-chat.sqlite') })
    assert.equal(
      (migratedDb.prepare('SELECT count(*) AS count FROM chat_sessions WHERE scope_hash = ?')
        .get(legacyScopeHash) as { count: number }).count,
      0,
    )
    assert.equal(
      (migratedDb.prepare('SELECT persistence_root_path FROM chat_sessions WHERE scope_hash = ? AND session_hash = ?')
        .get(solScopeHash, sessionHash) as { persistence_root_path: string }).persistence_root_path,
      solWorktreePath,
    )
    assert.equal(
      (migratedDb.prepare('SELECT count(*) AS count FROM chat_messages WHERE scope_hash = ? AND session_hash = ?')
        .get(solScopeHash, sessionHash) as { count: number }).count,
      2,
    )
    assert.equal(
      (migratedDb.prepare('SELECT count(*) AS count FROM memory_stage1_outputs WHERE thread_id = ?')
        .get(legacyThreadId) as { count: number }).count,
      0,
    )
    assert.equal(
      (migratedDb.prepare('SELECT count(*) AS count FROM memory_stage1_outputs WHERE thread_id = ?')
        .get(solThreadId) as { count: number }).count,
      1,
    )
    assert.equal(
      (migratedDb.prepare('SELECT count(*) AS count FROM memory_jobs WHERE job_key = ?')
        .get(legacyThreadId) as { count: number }).count,
      0,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('default Sol home retries post-rename SQLite cleanup when legacy home is gone', () => {
  const root = mkdtempSync(join(tmpdir(), 'sol-home-sqlite-retry-'))
  const legacyHome = join(root, '.sol-browser')
  const solHome = join(root, '.sol')
  const legacyWorktreePath = join(legacyHome, 'worktrees', 'abc123', 'inspector')
  const solWorktreePath = join(solHome, 'worktrees', 'abc123', 'inspector')
  const sessionId = 'session-1'
  const legacyScopeHash = chatHistoryHashPart(legacyWorktreePath)
  const solScopeHash = chatHistoryHashPart(solWorktreePath)
  const sessionHash = chatHistoryHashPart(sessionId)

  try {
    mkdirSync(join(solHome, 'state'), { recursive: true })
    const db = openAgentChatDatabase({ dbPath: join(solHome, 'state', 'agent-chat.sqlite') })
    ensureAgentChatSchema(db)
    db.prepare(`
      INSERT INTO chat_sessions (
        scope_hash, session_hash, scope_id, session_id, persistence_root_path,
        updated_at, created_at, memory_mode
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      legacyScopeHash,
      sessionHash,
      `scope:project:${legacyWorktreePath}`,
      sessionId,
      legacyWorktreePath,
      2,
      1,
      'enabled',
    )

    assert.equal(_migrateDefaultSolHomeForTests(root), solHome)
    const migratedDb = openAgentChatDatabase({ dbPath: join(solHome, 'state', 'agent-chat.sqlite') })
    assert.equal(
      (migratedDb.prepare('SELECT persistence_root_path FROM chat_sessions WHERE scope_hash = ? AND session_hash = ?')
        .get(solScopeHash, sessionHash) as { persistence_root_path: string }).persistence_root_path,
      solWorktreePath,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('default Sol home returns migrated .sol after post-rename cleanup failures', () => {
  const root = mkdtempSync(join(tmpdir(), 'sol-home-post-rename-failure-'))
  const legacyHome = join(root, '.sol-browser')
  const solHome = join(root, '.sol')
  const unreadableStateDir = join(legacyHome, 'state')

  try {
    mkdirSync(unreadableStateDir, { recursive: true })
    chmodSync(unreadableStateDir, 0o000)

    assert.equal(withMutedConsoleWarn(() => _migrateDefaultSolHomeForTests(root)), solHome)
    assert.equal(existsSync(legacyHome), false)
    assert.equal(existsSync(solHome), true)
  } finally {
    if (existsSync(join(solHome, 'state'))) chmodSync(join(solHome, 'state'), 0o700)
    if (existsSync(join(legacyHome, 'state'))) chmodSync(join(legacyHome, 'state'), 0o700)
    rmSync(root, { recursive: true, force: true })
  }
})

test('default Sol home repair updates moved Git worktree admin paths', () => {
  const root = mkdtempSync(join(tmpdir(), 'sol-home-git-repair-'))
  const repoPath = join(root, 'repo')
  const legacyHome = join(root, '.sol-browser')
  const solHome = join(root, '.sol')
  const legacyWorktreePath = join(legacyHome, 'worktrees', 'abc123', 'repo')
  const solWorktreePath = join(solHome, 'worktrees', 'abc123', 'repo')

  try {
    createGitRepo(repoPath)
    mkdirSync(path.dirname(legacyWorktreePath), { recursive: true })
    git(repoPath, ['worktree', 'add', '--detach', legacyWorktreePath])
    writeJson(join(legacyHome, 'worktrees', 'worktrees.json'), [
      {
        id: `worktree:${encodeURIComponent(legacyWorktreePath)}`,
        kind: 'worktree',
        rootPath: legacyWorktreePath,
        label: 'Git Worktree',
        createdAt: 1,
        lastUsedAt: 1,
        sourceProjectId: `project:${encodeURIComponent(repoPath)}`,
        sourceProjectPath: repoPath,
        worktree: {
          path: legacyWorktreePath,
          gitRoot: repoPath,
          managedBy: 'sol',
        },
      },
    ])

    assert.equal(_migrateDefaultSolHomeForTests(root), solHome)

    const linkedGitDir = readLinkedGitDir(solWorktreePath)
    const adminGitdir = readFileSync(path.join(linkedGitDir, 'gitdir'), 'utf8').trim()
    assert.equal(realpathSync(adminGitdir), realpathSync(path.join(solWorktreePath, '.git')))
    assert.doesNotMatch(adminGitdir, /\.sol-browser/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
