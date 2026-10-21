import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import ts from 'typescript'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const output = process.env.AGENT_CONTROL_PREVIEW_OUTPUT
  ? resolve(process.env.AGENT_CONTROL_PREVIEW_OUTPUT)
  : mkdtempSync(join(tmpdir(), 'radius-agent-control-preview-'))
mkdirSync(output, { recursive: true })
const ax = join(output, 'agent-control-ax')
const compiled = spawnSync('swiftc', [join(here, 'agent-control-ax.swift'), '-o', ax], { stdio: 'inherit' })
assert.equal(compiled.status, 0, 'Native accessibility probe must compile')
const require = createRequire(resolve(root, 'radius/package.json'))
const focusPath = join(output, 'agent-control-focus.cjs')
writeFileSync(focusPath, ts.transpileModule(
  readFileSync(join(root, 'radius/src/main/features/native-shell/agent-control-focus.ts'), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText)
const env = { ...process.env, AGENT_CONTROL_PREVIEW_OUTPUT: output, AGENT_CONTROL_AX_PATH: ax,
  AGENT_CONTROL_FOCUS_PATH: focusPath }
delete env.ELECTRON_RUN_AS_NODE
const execution = spawnSync(resolve(root, '.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run'), [
  '--name', 'Radius Agent Controls', '--refresh', '100', '--min-refresh', '100',
  '--metadata', join(output, 'display.json'), '--', require('electron'), join(here, 'agent-control-preview.cjs'),
], { cwd: root, env, stdio: 'inherit', timeout: 60_000 })
const result = JSON.parse(readFileSync(join(output, 'result.json'), 'utf8'))
assert.equal(execution.status, 0, result.failure)
assert.equal(result.passed, true, result.failure)
console.log(`Native agent controls: ${result.checks.length} live checks passed. Evidence: ${output}`)
