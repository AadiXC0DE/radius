import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

import { resolveBundledClaudeCodePath } from '../../../lib/claude-code/binary.ts'
import { getUserClaudeCodeHome } from '../../../lib/claude-code/user-config.ts'
import { writeUtf8File } from '../../../lib/encoding/safe-utf8.ts'
import { getSkill, stripSkillFrontmatter } from '../../../lib/skills/skills-service.ts'
import {
  BROWSER_HARNESS_SKILL_MAX_BYTES,
  validateBrowserHarnessHelperModule,
} from '../workspace/workspace.ts'

import { getBrowserTracesRoot, listBrowserTraceFiles, removeBrowserTraceFiles } from './trace-store.ts'

const CONSOLIDATION_SKILL_ID = 'radius-browser-consolidation'
const CONSOLIDATION_COOLDOWN_MS = 6 * 60 * 60 * 1000
const CONSOLIDATION_IDLE_DELAY_MS = 15 * 60 * 1000
const CONSOLIDATION_TIMEOUT_MS = 15 * 60 * 1000
const CONSOLIDATION_MAX_TURNS = 80

export type ConsolidationExecutor = (
  prompt: string,
  cwd: string,
) => Promise<{ exitCode: number | null; output: string }>

export type ConsolidationResult = {
  status: 'ran' | 'skipped' | 'error'
  reason?: string
  changedFiles?: string[]
  revertedFiles?: Array<{ path: string; reason: string }>
  consumedTraces?: number
  reportPath?: string
}

const execFileAsync = promisify(execFile)

async function defaultExecutor(prompt: string, cwd: string): Promise<{ exitCode: number | null; output: string }> {
  const claudePath = resolveBundledClaudeCodePath()
  if (!claudePath) throw new Error('Claude Code CLI is not available for consolidation.')
  try {
    const { stdout, stderr } = await execFileAsync(claudePath, [
      '-p', prompt,
      // Filesystem-only surface: the consolidator reads traces and edits
      // skills/helpers. No Bash, no network tools.
      '--allowedTools', 'Read,Write,Edit,Glob,Grep',
      '--max-turns', String(CONSOLIDATION_MAX_TURNS),
    ], {
      cwd,
      env: { ...process.env, CLAUDE_CONFIG_DIR: getUserClaudeCodeHome() },
      timeout: CONSOLIDATION_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
    })
    return { exitCode: 0, output: `${stdout}\n${stderr}`.trim() }
  } catch (error) {
    const failure = error as { code?: number | string; stdout?: string; stderr?: string; message?: string }
    return {
      exitCode: typeof failure.code === 'number' ? failure.code : 1,
      output: `${failure.stdout ?? ''}\n${failure.stderr ?? ''}\n${failure.message ?? ''}`.trim(),
    }
  }
}

async function readIfExists(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8')
  } catch {
    return null
  }
}

/**
 * Snapshot of every consolidator-governed file (helpers and domain SKILL.md),
 * keyed by absolute path. Files created by the run appear only in the
 * post-run scan and revert to deletion.
 */
async function scanGovernedFiles(profileRoot: string): Promise<Map<string, string>> {
  const governed = new Map<string, string>()
  const helpersDir = path.join(profileRoot, 'helpers')
  try {
    for (const entry of await readdir(helpersDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue
      const filePath = path.join(helpersDir, entry.name)
      const content = await readIfExists(filePath)
      if (content !== null) governed.set(filePath, content)
    }
  } catch {
    // No helpers yet.
  }
  const domainsDir = path.join(profileRoot, 'domain-skills')
  try {
    for (const entry of await readdir(domainsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const skillPath = path.join(domainsDir, entry.name, 'SKILL.md')
      const content = await readIfExists(skillPath)
      if (content !== null) governed.set(skillPath, content)
    }
  } catch {
    // No domain skills yet.
  }
  return governed
}

async function loadConsolidationPrompt(): Promise<string> {
  const skill = await getSkill(CONSOLIDATION_SKILL_ID)
  if (!skill.success || !skill.content?.trim()) {
    throw new Error(`Consolidation skill not found: ${CONSOLIDATION_SKILL_ID}`)
  }
  return stripSkillFrontmatter(skill.content).trim()
}

function buildRunPrompt(base: string, traceFiles: string[], profileRoot: string): string {
  return [
    base,
    '',
    '## This run',
    '',
    `Working directory (the profile skills root): ${profileRoot}`,
    '',
    'Unconsumed trace digests to read:',
    ...traceFiles.map((file) => `- ${path.relative(profileRoot, file)}`),
  ].join('\n')
}

/**
 * Post-run promotion gate. Helper modules that fail to import and SKILL.md
 * files over the size cap are reverted to their pre-run contents (or deleted
 * when the run created them). Deterministic — no model judgment involved.
 */
async function enforceConsolidationGate(
  profileRoot: string,
  before: Map<string, string>,
): Promise<{ changed: string[]; reverted: Array<{ path: string; reason: string }> }> {
  const after = await scanGovernedFiles(profileRoot)
  const changed: string[] = []
  const reverted: Array<{ path: string; reason: string }> = []

  const revert = async (filePath: string, reason: string): Promise<void> => {
    const previous = before.get(filePath)
    if (previous === undefined) await rm(filePath, { force: true })
    else await writeUtf8File(filePath, previous)
    reverted.push({ path: filePath, reason })
  }

  for (const [filePath, content] of after) {
    if (before.get(filePath) === content) continue
    if (filePath.endsWith('.mjs')) {
      try {
        await validateBrowserHarnessHelperModule(filePath, content)
      } catch (error) {
        await revert(filePath, error instanceof Error ? error.message : String(error))
        continue
      }
    } else if (Buffer.byteLength(content, 'utf8') > BROWSER_HARNESS_SKILL_MAX_BYTES) {
      await revert(filePath, `SKILL.md exceeds ${BROWSER_HARNESS_SKILL_MAX_BYTES} bytes`)
      continue
    }
    changed.push(filePath)
  }
  // Deleting a governed file is not a consolidation move; restore it.
  for (const [filePath, content] of before) {
    if (!after.has(filePath)) {
      await writeUtf8File(filePath, content)
      reverted.push({ path: filePath, reason: 'governed file was deleted by the run' })
    }
  }
  return { changed, reverted }
}

function lastRunStampPath(profileRoot: string): string {
  return path.join(getBrowserTracesRoot(profileRoot), '.last-run')
}

async function readLastRunAt(profileRoot: string): Promise<number> {
  const raw = await readIfExists(lastRunStampPath(profileRoot))
  const value = raw ? Number.parseInt(raw, 10) : NaN
  return Number.isFinite(value) ? value : 0
}

export async function runBrowserSkillConsolidation(
  profileRoot: string,
  options: { execute?: ConsolidationExecutor } = {},
): Promise<ConsolidationResult> {
  const traceFiles = await listBrowserTraceFiles(profileRoot)
  if (traceFiles.length === 0) return { status: 'skipped', reason: 'no traces' }

  // Stamp before running so a crashing or misconfigured consolidator cannot
  // hot-loop; a healthy run just refreshes the same stamp.
  await writeUtf8File(lastRunStampPath(profileRoot), String(Date.now()))

  let basePrompt: string
  try {
    basePrompt = await loadConsolidationPrompt()
  } catch (error) {
    return { status: 'error', reason: error instanceof Error ? error.message : String(error) }
  }

  const before = await scanGovernedFiles(profileRoot)
  const execute = options.execute ?? defaultExecutor
  let execution: { exitCode: number | null; output: string }
  try {
    execution = await execute(buildRunPrompt(basePrompt, traceFiles, profileRoot), profileRoot)
  } catch (error) {
    return { status: 'error', reason: error instanceof Error ? error.message : String(error) }
  }

  const gate = await enforceConsolidationGate(profileRoot, before)
  await removeBrowserTraceFiles(traceFiles)

  const reportPath = path.join(
    getBrowserTracesRoot(profileRoot),
    '.reports',
    `${new Date().toISOString().replace(/[:.]/g, '-')}.md`,
  )
  await mkdir(path.dirname(reportPath), { recursive: true })
  await writeUtf8File(reportPath, [
    '# Consolidation run report',
    '',
    `- finished: ${new Date().toISOString()}`,
    `- consolidator exit code: ${execution.exitCode ?? 'unknown'}`,
    `- traces consumed: ${traceFiles.length}`,
    `- files changed: ${gate.changed.length}`,
    ...gate.changed.map((file) => `  - ${path.relative(profileRoot, file)}`),
    `- files reverted by gate: ${gate.reverted.length}`,
    ...gate.reverted.map((entry) => `  - ${path.relative(profileRoot, entry.path)}: ${entry.reason}`),
    '',
    '## Consolidator output (tail)',
    '',
    '```',
    execution.output.slice(-4_000),
    '```',
    '',
  ].join('\n'))

  return {
    status: 'ran',
    changedFiles: gate.changed,
    revertedFiles: gate.reverted,
    consumedTraces: traceFiles.length,
    reportPath,
  }
}

const idleTimers = new Map<string, NodeJS.Timeout>()

/**
 * Idle-debounced trigger: every finished browser-tool turn pushes the timer
 * out, so consolidation runs once the browser has been quiet for a while,
 * at most once per cooldown window. `RADIUS_BROWSER_CONSOLIDATION=0` disables
 * the automatic pass entirely.
 */
export function scheduleBrowserSkillConsolidation(profileRoot: string): void {
  if (process.env.RADIUS_BROWSER_CONSOLIDATION === '0') return
  const existing = idleTimers.get(profileRoot)
  if (existing) clearTimeout(existing)
  const timer = setTimeout(() => {
    idleTimers.delete(profileRoot)
    void (async () => {
      try {
        if (Date.now() - (await readLastRunAt(profileRoot)) < CONSOLIDATION_COOLDOWN_MS) return
        if (!resolveBundledClaudeCodePath()) return
        const result = await runBrowserSkillConsolidation(profileRoot)
        if (result.status !== 'skipped') {
          console.info('[browser-harness:consolidation]', result.status, {
            changed: result.changedFiles?.length ?? 0,
            reverted: result.revertedFiles?.length ?? 0,
            consumedTraces: result.consumedTraces ?? 0,
            reason: result.reason,
          })
        }
      } catch (error) {
        console.warn('[browser-harness:consolidation] run failed', error)
      }
    })()
  }, CONSOLIDATION_IDLE_DELAY_MS)
  timer.unref?.()
  idleTimers.set(profileRoot, timer)
}
