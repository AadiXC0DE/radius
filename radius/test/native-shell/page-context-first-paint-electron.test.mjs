import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import { log } from 'node:console'
import { createRequire } from 'node:module'

// The production chat page built by `pnpm build` (build:internal-pages);
// RADIUS_CHAT_BUILD points elsewhere.
const chatBuild = process.env.RADIUS_CHAT_BUILD
  || resolve(import.meta.dirname, '../../out/internal-pages/chat')

test('production chat preserves seeded controls through hydration and reordered host snapshots', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH ? 'Set RADIUS_ELECTRON_EXEC_PATH to the Electron fork binary'
    : !existsSync(join(chatBuild, 'index.html')) ? `Build the chat internal page first (${chatBuild})` : false,
  timeout: 60_000,
}, async () => {
  const runDir = await mkdtemp(join(tmpdir(), 'radius-page-context-paint-'))
  const require = createRequire(import.meta.url)
  const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
  const radius = resolve(import.meta.dirname, '../..')
  await build({ absWorkingDir: radius, bundle: true, platform: 'browser', format: 'cjs',
    tsconfig: 'tsconfig.web.json', outfile: join(runDir, 'workspace-presentation.cjs'),
    stdin: { resolveDir: radius, contents: `export { applyRuntimeProviderModelsFromSettingsPreferences } from './src/renderer/features/chat/runtime/browser-shell-runtime-provider-data'; export { createClaudeCodeModelCatalog } from './src/shared/claude-code/claude-code-model-catalog'; export { buildNewtabPresentationSeed, newtabPresentationSeedWithRuntimePatch } from './src/renderer/features/tabs/runtime/newtab-presentation-seed'; export { withNewtabPresentationSeed } from './src/shared/internal-pages/newtab-presentation-seed'; export { withWorkspaceTabPresentation } from './src/renderer/features/tabs/lib/workspace-tab-descriptor'; export { withChatCreationSeed, chatCreationScopeKey } from './src/shared/chat/chat-creation-seed';` } })
  const env = { ...process.env, RADIUS_PAGE_CONTEXT_PAINT_RUN: runDir,
    RADIUS_CHAT_BUILD: chatBuild,
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: {
      standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
    } }]),
  }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
    join(import.meta.dirname, 'fixtures/page-context-first-paint-electron.cjs'), '--use-mock-keychain',
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGKILL'), 50_000)
  let code
  try {
    code = await new Promise((resolveExit, reject) => {
      child.once('error', reject)
      child.once('exit', resolveExit)
    })
  } finally { clearTimeout(timer) }
  const reportText = await readFile(join(runDir, 'result.json'), 'utf8').catch(error => {
    throw new Error(`First-paint fixture exited with code ${code} before writing its report: ${runDir}\n${output.slice(-6000)}`, { cause: error })
  })
  const report = JSON.parse(reportText)
  assert.equal(code, 0, `${runDir}\n${JSON.stringify(report)}\n${output.slice(-3000)}`)
  assert.equal(report.passed, true)
  assert.equal(report.cases.length, 9)
  log(`Production page-context first-paint evidence: ${runDir}`)
})
