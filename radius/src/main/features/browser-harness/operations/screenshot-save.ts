import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { lstat, realpath, stat } from 'node:fs/promises'
import path from 'node:path'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { harnessWorkspaceForChat } from '../../../lib/chat/harness-workspace.ts'

export type SavedWorkspaceScreenshot = {
  path: string
  relativePath: string
  bytes: number
  sha256: string
  mimeType: 'image/png' | 'image/jpeg'
  width: number
  height: number
  capturedAt: string
  url: string
}

export type ResolvedWorkspaceScreenshotTarget = {
  canonicalRoot: string
  absolutePath: string
  relativePath: string
}

const ALLOWED_EXTENSIONS = new Map<string, 'png' | 'jpeg'>([
  ['.png', 'png'],
  ['.jpg', 'jpeg'],
  ['.jpeg', 'jpeg'],
])

const BLOCKED_PATH_SEGMENTS = new Set(['.git'])
const DIR_BOUND_WRITE_TIMEOUT_MS = 10_000

// Directory-vnode-pinned atomic writer run via the bundled Node/Electron binary
// (process.execPath with ELECTRON_RUN_AS_NODE=1 — no Xcode CLT or Python needed).
// Each path component is verified with O_RDONLY | O_DIRECTORY | O_NOFOLLOW while
// holding the directory fd open across chdir() and matching 64-bit (dev, ino),
// pinning the child process's kernel cwd (AT_FDCWD) to the verified parent
// directory so ancestor symlink swaps cannot redirect the write or rename.
// A READY -> COMMIT/ABORT handshake lets the caller re-check cell/capture
// liveness right before renameSync and unlinks the temp file in cwd on abort.
const DIR_BOUND_NODE_WRITER = `
const fs = require('node:fs');
const C = fs.constants;
const [canonicalRoot, tempName, ...segments] = process.argv.slice(1);
if (!canonicalRoot || !tempName || segments.length === 0) {
  process.stderr.write('missing target path segments\\n');
  process.exit(2);
}
for (const seg of segments) {
  if (!seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\\\') || seg.toLowerCase() === '.git') {
    process.stderr.write('unsafe path segment: ' + seg + '\\n');
    process.exit(2);
  }
}
const dirFlags = C.O_RDONLY | (C.O_DIRECTORY || 0) | (C.O_NOFOLLOW || 0);
const tmpFlags = C.O_WRONLY | C.O_CREAT | C.O_EXCL | (C.O_NOFOLLOW || 0);
const finalName = segments[segments.length - 1];

let tmpCreated = false;
let committed = false;

function cleanupTemp() {
  if (tmpCreated && !committed) {
    try { fs.unlinkSync(tempName); } catch {}
  }
}

function stepIntoVerifiedDir(dirPath, label) {
  let fd;
  try {
    fd = fs.openSync(dirPath, dirFlags);
  } catch (err) {
    if (err && (err.code === 'ELOOP' || err.code === 'EMLINK')) {
      throw new Error('refused to follow symbolic link at ' + label);
    }
    if (err && err.code === 'ENOTDIR') {
      throw new Error('parent ' + label + ' is not a directory');
    }
    throw err;
  }
  try {
    const expected = fs.fstatSync(fd, { bigint: true });
    if (!expected.isDirectory()) {
      throw new Error('parent ' + label + ' is not a directory');
    }
    process.chdir(dirPath);
    const actual = fs.statSync('.', { bigint: true });
    if (actual.dev !== expected.dev || actual.ino !== expected.ino) {
      throw new Error('directory swapped during traversal at ' + label);
    }
  } finally {
    fs.closeSync(fd);
  }
}

function checkExistingTarget(name) {
  let st;
  try {
    st = fs.lstatSync(name);
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
  if (st.isSymbolicLink()) throw new Error('refused to follow symbolic link at ' + name);
  if (st.isDirectory()) throw new Error('target ' + name + ' is a directory');
  if (!st.isFile()) throw new Error('target ' + name + ' is not a regular file');
}

function stagePayload(payload) {
  stepIntoVerifiedDir(canonicalRoot, canonicalRoot);
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    try {
      fs.mkdirSync(seg, 0o755);
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err;
    }
    stepIntoVerifiedDir(seg, seg);
  }
  checkExistingTarget(finalName);
  const tmpFd = fs.openSync(tempName, tmpFlags, 0o644);
  tmpCreated = true;
  try {
    let offset = 0;
    while (offset < payload.length) {
      const written = fs.writeSync(tmpFd, payload, offset, payload.length - offset);
      if (written <= 0) throw new Error('short write to temporary screenshot file');
      offset += written;
    }
    fs.fsyncSync(tmpFd);
  } finally {
    fs.closeSync(tmpFd);
  }
}

let phase = 'header';
let payloadLen = 0;
let buffered = Buffer.alloc(0);
let finished = false;

function fail(err, code = 1) {
  if (finished) return;
  finished = true;
  cleanupTemp();
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(msg + '\\n');
  process.exit(code);
}

function handleDecision(line) {
  if (finished) return;
  if (line !== 'COMMIT') {
    finished = true;
    cleanupTemp();
    process.exit(3);
  }
  try {
    checkExistingTarget(finalName);
    fs.renameSync(tempName, finalName);
    committed = true;
    finished = true;
    process.stdout.write('OK\\n', () => process.exit(0));
  } catch (err) {
    fail(err);
  }
}

function processBuffer() {
  try {
    if (phase === 'header') {
      const nl = buffered.indexOf(0x0a);
      if (nl === -1) return;
      const rawLen = buffered.subarray(0, nl).toString('ascii').trim();
      payloadLen = Number(rawLen);
      if (!Number.isSafeInteger(payloadLen) || payloadLen <= 0) {
        fail(new Error('invalid payload length header'), 2);
        return;
      }
      buffered = buffered.subarray(nl + 1);
      phase = 'payload';
    }
    if (phase === 'payload') {
      if (buffered.length < payloadLen) return;
      const payload = buffered.subarray(0, payloadLen);
      buffered = buffered.subarray(payloadLen);
      stagePayload(payload);
      phase = 'decision';
      process.stdout.write('READY\\n');
    }
    if (phase === 'decision') {
      const nl = buffered.indexOf(0x0a);
      if (nl === -1) return;
      const line = buffered.subarray(0, nl).toString('ascii').trim();
      buffered = buffered.subarray(nl + 1);
      handleDecision(line);
    }
  } catch (err) {
    fail(err);
  }
}

process.stdin.on('data', (chunk) => {
  if (finished) return;
  buffered = buffered.length === 0 ? chunk : Buffer.concat([buffered, chunk]);
  processBuffer();
});

process.stdin.on('end', () => {
  if (finished) return;
  if (phase === 'decision') {
    const line = buffered.toString('ascii').trim();
    handleDecision(line);
    return;
  }
  fail(new Error('unexpected EOF before screenshot commit'), 3);
});

process.on('SIGTERM', () => {
  cleanupTemp();
  process.exit(143);
});
`

function isStrictlyInside(parent: string, candidate: string): boolean {
  const rel = path.relative(parent, candidate)
  return rel.length > 0 && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function toPosixRelative(relativePath: string): string {
  return relativePath.split(path.sep).join('/')
}

/**
 * Validate a requested screenshot save path and return its normalized string
 * and implied image format. Rejects non-image extensions so browser_run cannot
 * overwrite code, configs, or arbitrary workspace files.
 */
export function validateScreenshotSavePath(
  rawPath: string,
  explicitFormat?: 'png' | 'jpeg',
): { path: string; format: 'png' | 'jpeg' } {
  const trimmed = rawPath.trim()
  if (!trimmed) {
    throw new Error('tab.screenshot({ path }) requires a non-empty file path.')
  }
  if (trimmed.includes('\0')) {
    throw new Error('tab.screenshot({ path }) must not contain NUL bytes.')
  }
  if (trimmed.endsWith('/') || trimmed.endsWith('\\')) {
    throw new Error('tab.screenshot({ path }) must name a file, not a directory.')
  }
  const ext = path.extname(trimmed).toLowerCase()
  const impliedFormat = ALLOWED_EXTENSIONS.get(ext)
  if (!impliedFormat) {
    throw new Error('tab.screenshot({ path }) only writes .png, .jpg, or .jpeg files.')
  }
  if (explicitFormat && explicitFormat !== impliedFormat) {
    throw new Error(
      `tab.screenshot({ path }) extension "${ext}" does not match format "${explicitFormat}".`,
    )
  }
  return { path: trimmed, format: explicitFormat ?? impliedFormat }
}

/**
 * Resolve the task's workspace directory from a trusted snapshot of the
 * browser harness context, matching ChatTurnService.resolveRuntimeCwd
 * precedence without creating unrelated directories.
 */
export function resolveScreenshotWorkspaceRoot(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  options: {
    env?: NodeJS.ProcessEnv
    lookupChatCwd?: (chatId: string) => string | null
  } = {},
): string | null {
  const identity = context?.identity
  if (!identity) return null
  const direct = [
    identity.projectPath,
    identity.cwdPath,
    identity.workspaceRootPath,
  ].find((value): value is string => typeof value === 'string' && value.trim().length > 0)
  if (direct) return direct.trim()

  const sessionId = typeof identity.sessionId === 'string' ? identity.sessionId.trim() : ''
  if (!sessionId) return null
  const lookedUp = options.lookupChatCwd?.(sessionId)?.trim()
  if (lookedUp) return lookedUp
  return harnessWorkspaceForChat(sessionId, options.env)
}

async function assertExistingPathSegmentsSafe(canonicalRoot: string, relativePath: string): Promise<void> {
  const segments = relativePath.split(path.sep).filter(Boolean)
  if (segments.some((segment) => BLOCKED_PATH_SEGMENTS.has(segment.toLowerCase()))) {
    throw new Error(`tab.screenshot({ path }) cannot write inside "${toPosixRelative(relativePath)}".`)
  }
  let current = canonicalRoot
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i]
    if (!segment) continue
    current = path.join(current, segment)
    const isFinal = i === segments.length - 1
    let info
    try {
      info = await lstat(current)
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        break
      }
      throw error
    }
    if (info.isSymbolicLink()) {
      throw new Error(
        `tab.screenshot({ path }) refused to follow symbolic link at "${toPosixRelative(path.relative(canonicalRoot, current))}".`,
      )
    }
    if (isFinal) {
      if (info.isDirectory()) {
        throw new Error(`tab.screenshot({ path }) target "${toPosixRelative(relativePath)}" is a directory.`)
      }
      if (!info.isFile()) {
        throw new Error(`tab.screenshot({ path }) target "${toPosixRelative(relativePath)}" is not a regular file.`)
      }
    } else if (!info.isDirectory()) {
      throw new Error(
        `tab.screenshot({ path }) parent "${toPosixRelative(path.relative(canonicalRoot, current))}" is not a directory.`,
      )
    }
  }
}

/**
 * Resolve and validate a target screenshot path strictly inside `workspaceRoot`.
 * Accepts relative paths (resolved against workspaceRoot) or absolute paths
 * already inside workspaceRoot (handling symlinked roots such as macOS /tmp).
 * Rejects traversal, symlink escapes, pre-existing symlinks, and .git paths
 * (case-insensitively for macOS case-insensitive volumes).
 */
export async function resolveWorkspaceScreenshotTarget(
  workspaceRoot: string,
  rawPath: string,
): Promise<ResolvedWorkspaceScreenshotTarget> {
  const { path: trimmed } = validateScreenshotSavePath(rawPath)
  const resolvedRootInput = path.resolve(workspaceRoot)
  let canonicalRoot: string
  try {
    canonicalRoot = await realpath(resolvedRootInput)
  } catch {
    throw new Error('Cannot save screenshot: task workspace directory does not exist.')
  }
  const rootStat = await stat(canonicalRoot)
  if (!rootStat.isDirectory()) {
    throw new Error('Cannot save screenshot: task workspace root is not a directory.')
  }

  let candidate: string
  if (path.isAbsolute(trimmed)) {
    const normalizedAbs = path.resolve(trimmed)
    if (isStrictlyInside(canonicalRoot, normalizedAbs)) {
      candidate = normalizedAbs
    } else if (isStrictlyInside(resolvedRootInput, normalizedAbs)) {
      const relFromInputRoot = path.relative(resolvedRootInput, normalizedAbs)
      candidate = path.resolve(canonicalRoot, relFromInputRoot)
    } else {
      throw new Error(
        `tab.screenshot({ path }) must stay inside the task workspace directory (rejected "${trimmed}").`,
      )
    }
  } else {
    candidate = path.resolve(canonicalRoot, trimmed)
  }

  if (!isStrictlyInside(canonicalRoot, candidate)) {
    throw new Error(
      `tab.screenshot({ path }) must stay inside the task workspace directory (rejected "${trimmed}").`,
    )
  }

  const relativePath = path.relative(canonicalRoot, candidate)
  await assertExistingPathSegmentsSafe(canonicalRoot, relativePath)

  return {
    canonicalRoot,
    absolutePath: candidate,
    relativePath: toPosixRelative(relativePath),
  }
}

async function writeAtomicDirBound(options: {
  canonicalRoot: string
  segments: string[]
  buffer: Buffer
  assertActive?: () => void
  timeoutMs?: number
}): Promise<void> {
  options.assertActive?.()
  const tempName = `.screenshot-${process.pid}-${randomBytes(6).toString('hex')}.tmp`
  const timeoutMs = Math.max(1, options.timeoutMs ?? DIR_BOUND_WRITE_TIMEOUT_MS)

  await new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn(
      process.execPath,
      ['-e', DIR_BOUND_NODE_WRITER, '--', options.canonicalRoot, tempName, ...options.segments],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    )

    let settled = false
    let stdoutBuf = ''
    let stderrBuf = ''
    let decisionSent = false
    let abortError: Error | null = null

    const finish = (err?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) rejectPromise(err)
      else resolvePromise()
    }

    const sendAbort = (err: Error) => {
      abortError ??= err
      if (!decisionSent) {
        decisionSent = true
        try {
          child.stdin.end('ABORT\n')
        } catch {
          child.kill('SIGTERM')
        }
      }
    }

    const timer = setTimeout(() => {
      sendAbort(new Error(`tab.screenshot({ path }) timed out after ${timeoutMs}ms while writing file.`))
      setTimeout(() => {
        if (!settled) child.kill('SIGKILL')
      }, 500).unref()
    }, timeoutMs)

    child.on('error', (err) => {
      finish(err)
    })

    child.stdin.on('error', () => {
      // Child may exit early on validation/symlink error; close handler reports stderr.
    })

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8')
    })

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8')
      let newlineIdx = stdoutBuf.indexOf('\n')
      while (newlineIdx !== -1) {
        const line = stdoutBuf.slice(0, newlineIdx).trim()
        stdoutBuf = stdoutBuf.slice(newlineIdx + 1)
        if (line === 'READY' && !decisionSent) {
          try {
            options.assertActive?.()
          } catch (error) {
            sendAbort(error instanceof Error ? error : new Error(String(error)))
            return
          }
          decisionSent = true
          child.stdin.end('COMMIT\n')
        }
        newlineIdx = stdoutBuf.indexOf('\n')
      }
    })

    child.on('close', (code) => {
      if (abortError) {
        finish(abortError)
        return
      }
      if (code === 0) {
        finish()
        return
      }
      const detail = stderrBuf.trim() || `dir-bound screenshot writer exited with code ${String(code)}`
      finish(new Error(`tab.screenshot({ path }) failed: ${detail}`))
    })

    child.stdin.write(`${options.buffer.byteLength}\n`)
    child.stdin.write(options.buffer)
  })
}

export async function writeWorkspaceScreenshot(input: {
  workspaceRoot: string
  rawPath: string
  buffer: Buffer
  mimeType: 'image/png' | 'image/jpeg'
  width: number
  height: number
  url: string
  capturedAt: string
  assertActive?: () => void
  timeoutMs?: number
}): Promise<SavedWorkspaceScreenshot> {
  input.assertActive?.()
  const target = await resolveWorkspaceScreenshotTarget(input.workspaceRoot, input.rawPath)
  if (!Buffer.isBuffer(input.buffer) || input.buffer.byteLength === 0 || input.width <= 0 || input.height <= 0) {
    throw new Error(`Cannot save screenshot to "${target.relativePath}": captured image was empty.`)
  }
  input.assertActive?.()

  const segments = target.relativePath.split('/').filter(Boolean)
  await writeAtomicDirBound({
    canonicalRoot: target.canonicalRoot,
    segments,
    buffer: input.buffer,
    assertActive: input.assertActive,
    timeoutMs: input.timeoutMs,
  })

  const sha256 = createHash('sha256').update(input.buffer).digest('hex')
  return {
    path: target.absolutePath,
    relativePath: target.relativePath,
    bytes: input.buffer.byteLength,
    sha256,
    mimeType: input.mimeType,
    width: input.width,
    height: input.height,
    capturedAt: input.capturedAt,
    url: input.url,
  }
}
