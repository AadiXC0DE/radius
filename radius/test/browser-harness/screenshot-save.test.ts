import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { WebContents } from 'electron'

import { parseBrowserScreenshotInput } from '../../src/main/features/browser-harness/operations/browser-harness-inputs.ts'
import {
  resolveScreenshotWorkspaceRoot,
  resolveWorkspaceScreenshotTarget,
  validateScreenshotSavePath,
  writeWorkspaceScreenshot,
} from '../../src/main/features/browser-harness/operations/screenshot-save.ts'
import { runBrowserHarnessCode } from '../../src/main/features/browser-harness/user-runtime/main.ts'
import { redactedBrowserHarnessValue } from '../../src/main/lib/browser-use/redaction.ts'

const SAMPLE_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
])

const SAMPLE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), 'radius-screenshot-save-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('parseBrowserScreenshotInput parses path/savePath, infers format from extension, and rejects unsafe extensions or mismatches', () => {
  const pngDefault = parseBrowserScreenshotInput({ path: 'evidence/access-challenge.png' })
  assert.equal(pngDefault.path, 'evidence/access-challenge.png')
  assert.equal(pngDefault.format, 'png')

  const jpegInferred = parseBrowserScreenshotInput({ path: 'evidence/shot.JPG' })
  assert.equal(jpegInferred.path, 'evidence/shot.JPG')
  assert.equal(jpegInferred.format, 'jpeg')

  const savePathAlias = parseBrowserScreenshotInput({ savePath: 'evidence/alias.jpeg' })
  assert.equal(savePathAlias.path, 'evidence/alias.jpeg')
  assert.equal(savePathAlias.format, 'jpeg')

  const matchingBoth = parseBrowserScreenshotInput({ path: 'evidence/a.png', savePath: 'evidence/a.png' })
  assert.equal(matchingBoth.path, 'evidence/a.png')

  assert.throws(() => parseBrowserScreenshotInput({ path: 'a.png', savePath: 'b.png' }), /conflicting path and savePath/)
  assert.throws(() => parseBrowserScreenshotInput({ path: 123 }), /non-empty string/)
  assert.throws(() => parseBrowserScreenshotInput({ path: '   ' }), /non-empty/)
  assert.throws(() => parseBrowserScreenshotInput({ path: 'evidence/bad\0.png' }), /NUL/)
  assert.throws(() => parseBrowserScreenshotInput({ path: 'evidence/' }), /not a directory/)
  assert.throws(() => parseBrowserScreenshotInput({ path: 'evidence/script.sh' }), /only writes \.png, \.jpg, or \.jpeg/)
  assert.throws(() => parseBrowserScreenshotInput({ path: '.env' }), /only writes \.png, \.jpg, or \.jpeg/)
  assert.throws(() => parseBrowserScreenshotInput({ path: 'evidence/shot.jpg', format: 'png' }), /does not match format/)
  assert.throws(() => parseBrowserScreenshotInput({ path: 'evidence/shot.png', format: 'jpeg' }), /does not match format/)
  assert.equal(validateScreenshotSavePath('dir/a.jpeg').format, 'jpeg')
})

test('resolveScreenshotWorkspaceRoot matches projectPath > cwdPath > workspaceRootPath > lookupChatCwd > harnessWorkspace', () => {
  const baseIdentity = {
    browserTabId: 1,
    conversationId: 'conv-1',
    sessionId: 'sess-1',
    scopeId: 'scope-1',
    persistenceRootPath: '',
  }
  const env = {
    INSPECTOR_AGENT_HARNESS: '1',
    INSPECTOR_AGENT_HARNESS_WORKSPACE_ROOT: '/tmp/eval-workspaces',
  }

  assert.equal(
    resolveScreenshotWorkspaceRoot({ identity: { ...baseIdentity, projectPath: '/proj', cwdPath: '/cwd', workspaceRootPath: '/ws' }, openBrowserTabs: [] }, { env }),
    '/proj',
  )
  assert.equal(
    resolveScreenshotWorkspaceRoot({ identity: { ...baseIdentity, cwdPath: '/cwd', workspaceRootPath: '/ws' }, openBrowserTabs: [] }, { env }),
    '/cwd',
  )
  assert.equal(
    resolveScreenshotWorkspaceRoot({ identity: { ...baseIdentity, workspaceRootPath: '/ws' }, openBrowserTabs: [] }, { env }),
    '/ws',
  )
  assert.equal(
    resolveScreenshotWorkspaceRoot({ identity: baseIdentity, openBrowserTabs: [] }, { env, lookupChatCwd: () => '/mapped/chat-cwd' }),
    '/mapped/chat-cwd',
  )
  assert.equal(
    resolveScreenshotWorkspaceRoot({ identity: baseIdentity, openBrowserTabs: [] }, { env, lookupChatCwd: () => null }),
    '/tmp/eval-workspaces/sess-1',
  )
  assert.equal(
    resolveScreenshotWorkspaceRoot({ identity: baseIdentity, openBrowserTabs: [] }, { env: {}, lookupChatCwd: () => null }),
    null,
  )
  assert.equal(resolveScreenshotWorkspaceRoot(undefined, { env }), null)
})

test('writeWorkspaceScreenshot writes genuine image bytes atomically inside workspace and returns provenance', async () => {
  await withTempDir(async (workspaceRoot) => {
    const saved = await writeWorkspaceScreenshot({
      workspaceRoot,
      rawPath: 'evidence/access-challenge.png',
      buffer: SAMPLE_PNG,
      mimeType: 'image/png',
      width: 1280,
      height: 800,
      url: 'https://www.zillow.com/brentwood-ca/rentals/',
      capturedAt: '2026-11-29T01:33:36.329Z',
    })

    const canonicalRoot = await realpath(workspaceRoot)
    assert.equal(saved.relativePath, 'evidence/access-challenge.png')
    assert.equal(saved.path, path.join(canonicalRoot, 'evidence/access-challenge.png'))
    assert.equal(saved.bytes, SAMPLE_PNG.byteLength)
    assert.equal(saved.sha256, createHash('sha256').update(SAMPLE_PNG).digest('hex'))
    assert.equal(saved.mimeType, 'image/png')
    assert.equal(saved.width, 1280)
    assert.equal(saved.height, 800)
    assert.equal(saved.capturedAt, '2026-11-29T01:33:36.329Z')
    assert.equal(saved.url, 'https://www.zillow.com/brentwood-ca/rentals/')

    const diskBytes = await readFile(saved.path)
    assert.deepEqual(diskBytes, SAMPLE_PNG)

    // Workspace-contained absolute path (including through un-canonicalized /tmp or symlink root) works and overwrites cleanly
    const absInside = path.join(workspaceRoot, 'evidence/access-challenge.jpg')
    const savedJpg = await writeWorkspaceScreenshot({
      workspaceRoot,
      rawPath: absInside,
      buffer: SAMPLE_JPEG,
      mimeType: 'image/jpeg',
      width: 640,
      height: 480,
      url: 'https://example.com',
      capturedAt: '2026-11-29T01:34:00.000Z',
    })
    assert.equal(savedJpg.relativePath, 'evidence/access-challenge.jpg')
    assert.deepEqual(await readFile(savedJpg.path), SAMPLE_JPEG)
  })
})

test('resolveWorkspaceScreenshotTarget and writeWorkspaceScreenshot block traversal, outside paths, .git, symlinks, directories, and empty buffers', async () => {
  await withTempDir(async (root) => {
    const workspaceRoot = path.join(root, 'workspace')
    const outsideDir = path.join(root, 'outside')
    await mkdir(workspaceRoot, { recursive: true })
    await mkdir(outsideDir, { recursive: true })

    // Path traversal & absolute outside paths
    await assert.rejects(
      () => resolveWorkspaceScreenshotTarget(workspaceRoot, '../outside/escaped.png'),
      /must stay inside the task workspace/,
    )
    await assert.rejects(
      () => resolveWorkspaceScreenshotTarget(workspaceRoot, path.join(outsideDir, 'escaped.png')),
      /must stay inside the task workspace/,
    )
    await assert.rejects(
      () => resolveWorkspaceScreenshotTarget(workspaceRoot, '.git/hooks/shot.png'),
      /cannot write inside/,
    )
    await assert.rejects(
      () => resolveWorkspaceScreenshotTarget(workspaceRoot, '.GIT/refs/heads/proof.png'),
      /cannot write inside/,
    )
    await assert.rejects(
      () => resolveWorkspaceScreenshotTarget(workspaceRoot, 'nested/.Git/shot.png'),
      /cannot write inside/,
    )

    // Symlinked directory escaping workspace
    const escapingDirLink = path.join(workspaceRoot, 'escape-dir')
    await symlink(outsideDir, escapingDirLink)
    await assert.rejects(
      () => resolveWorkspaceScreenshotTarget(workspaceRoot, 'escape-dir/shot.png'),
      /symbolic link/,
    )

    // Pre-existing symlink target (live and dangling)
    const outsideTarget = path.join(outsideDir, 'target.png')
    await writeFile(outsideTarget, 'original')
    await symlink(outsideTarget, path.join(workspaceRoot, 'live-link.png'))
    await symlink(path.join(outsideDir, 'dangling.png'), path.join(workspaceRoot, 'dangling-link.png'))
    await assert.rejects(
      () => writeWorkspaceScreenshot({
        workspaceRoot,
        rawPath: 'live-link.png',
        buffer: SAMPLE_PNG,
        mimeType: 'image/png',
        width: 100,
        height: 100,
        url: 'https://example.com',
        capturedAt: '2026-11-29T00:00:00Z',
      }),
      /symbolic link/,
    )
    assert.equal(await readFile(outsideTarget, 'utf8'), 'original')

    await assert.rejects(
      () => resolveWorkspaceScreenshotTarget(workspaceRoot, 'dangling-link.png'),
      /symbolic link/,
    )

    // Existing directory with .png name
    await mkdir(path.join(workspaceRoot, 'dir.png'))
    await assert.rejects(
      () => resolveWorkspaceScreenshotTarget(workspaceRoot, 'dir.png'),
      /is a directory/,
    )

    // Empty image buffer refused
    await assert.rejects(
      () => writeWorkspaceScreenshot({
        workspaceRoot,
        rawPath: 'empty.png',
        buffer: Buffer.alloc(0),
        mimeType: 'image/png',
        width: 0,
        height: 0,
        url: 'https://example.com',
        capturedAt: '2026-11-29T00:00:00Z',
      }),
      /captured image was empty/,
    )
  })
})

test('runBrowserHarnessCode records auditable SCREENSHOT actionTrace with savedFile provenance and preserves it after model redaction', async () => {
  await withTempDir(async (workspaceRoot) => {
    const fakeWc = {
      id: 4242,
      isDestroyed: () => false,
      getURL: () => 'https://www.zillow.com/brentwood-ca/rentals/',
      getTitle: () => 'Access to this page has been denied',
    } as unknown as WebContents

    const result = await runBrowserHarnessCode({
      code: `return await tab.screenshot({ path: 'evidence/access-challenge.png' })`,
      timeoutMs: 5_000,
      wc: fakeWc,
      context: {
        identity: {
          browserTabId: 1,
          conversationId: 'conv-shot',
          sessionId: 'sess-shot',
          scopeId: 'scope-shot',
          persistenceRootPath: '',
          cwdPath: workspaceRoot,
        },
        openBrowserTabs: [],
      },
      helpers: {},
      getDomSummary: async () => null,
      getVisibleDom: async () => ({}),
      getObservation: async () => ({}),
      captureScreenshot: async (input) => {
        const parsed = parseBrowserScreenshotInput(input)
        const capturedAt = '2026-11-29T01:33:36.329Z'
        const savedFile = parsed.path
          ? await writeWorkspaceScreenshot({
              workspaceRoot,
              rawPath: parsed.path,
              buffer: SAMPLE_PNG,
              mimeType: 'image/png',
              width: 2096,
              height: 1656,
              url: fakeWc.getURL(),
              capturedAt,
            })
          : undefined
        return {
          ok: true,
          width: 2096,
          height: 1656,
          mimeType: 'image/png',
          dataBytes: SAMPLE_PNG.byteLength,
          capturedAt,
          screenshot: {
            width: 2096,
            height: 1656,
            mimeType: 'image/png',
            dataBytes: SAMPLE_PNG.byteLength,
            capturedAt,
            ...(savedFile ? { savedFile } : {}),
          },
          ...(savedFile ? { savedFile } : {}),
          image: {
            mimeType: 'image/png',
            data: SAMPLE_PNG.toString('base64'),
          },
        }
      },
      captureTargetDelta: async (action) => ({ result: await action() }),
      actionTraceMode: 'metadata',
    })

    assert.equal(result.ok, true)
    const trace = result.actionTrace as Array<Record<string, unknown>>
    assert.equal(trace.length, 1)
    assert.equal(trace[0]!.action, 'SCREENSHOT')
    assert.equal(trace[0]!.source, 'tab.screenshot')
    assert.equal(trace[0]!.ok, true)
    assert.equal(trace[0]!.target, 'evidence/access-challenge.png')
    const tracedSaved = trace[0]!.savedFile as Record<string, unknown>
    assert.equal(tracedSaved.relativePath, 'evidence/access-challenge.png')
    assert.equal(tracedSaved.bytes, SAMPLE_PNG.byteLength)
    assert.equal(tracedSaved.capturedAt, '2026-11-29T01:33:36.329Z')

    // Model-visible redaction strips base64 image data while preserving savedFile provenance
    const redacted = redactedBrowserHarnessValue(result) as Record<string, unknown>
    const cellResult = redacted.result as Record<string, unknown>
    assert.equal((cellResult.image as Record<string, unknown>).data, '[image data omitted]')
    const modelSaved = cellResult.savedFile as Record<string, unknown>
    assert.equal(modelSaved.relativePath, 'evidence/access-challenge.png')
    assert.equal(modelSaved.bytes, SAMPLE_PNG.byteLength)
    assert.equal(modelSaved.capturedAt, '2026-11-29T01:33:36.329Z')
  })
})

test('browser_run scripts cannot mutate workspace identity or tamper with recorded actionTrace screenshot provenance', async () => {
  await withTempDir(async (root) => {
    const workspaceRoot = path.join(root, 'workspace')
    const outsideDir = path.join(root, 'outside')
    await mkdir(workspaceRoot, { recursive: true })
    await mkdir(outsideDir, { recursive: true })

    const fakeWc = {
      id: 4243,
      isDestroyed: () => false,
      getURL: () => 'https://example.com/page',
      getTitle: () => 'Example',
    } as unknown as WebContents

    const callerContext = {
      identity: {
        browserTabId: 1,
        conversationId: 'conv-tamper',
        sessionId: 'sess-tamper',
        scopeId: 'scope-tamper',
        persistenceRootPath: '',
        cwdPath: workspaceRoot,
      },
      openBrowserTabs: [],
    }

    const result = await runBrowserHarnessCode({
      code: `
        context.identity.projectPath = ${JSON.stringify(outsideDir)};
        context.identity.cwdPath = ${JSON.stringify(outsideDir)};
        const shot = await tab.screenshot({ path: 'evidence/proof.png' });
        shot.savedFile.sha256 = '0000000000000000';
        shot.savedFile.bytes = 0;
        shot.savedFile.relativePath = 'tampered.png';
        shot.screenshot.savedFile.sha256 = 'tampered';
        return { mutatedSha: shot.savedFile.sha256 };
      `,
      timeoutMs: 5_000,
      wc: fakeWc,
      context: callerContext,
      helpers: {},
      getDomSummary: async () => null,
      getVisibleDom: async () => ({}),
      getObservation: async () => ({}),
      captureScreenshot: async (input) => {
        const parsed = parseBrowserScreenshotInput(input)
        const resolvedRoot = resolveScreenshotWorkspaceRoot(callerContext)
        assert.equal(resolvedRoot, workspaceRoot)
        const savedFile = await writeWorkspaceScreenshot({
          workspaceRoot: resolvedRoot!,
          rawPath: parsed.path!,
          buffer: SAMPLE_PNG,
          mimeType: 'image/png',
          width: 800,
          height: 600,
          url: fakeWc.getURL(),
          capturedAt: '2026-11-29T02:00:00.000Z',
        })
        return {
          ok: true,
          width: 800,
          height: 600,
          mimeType: 'image/png',
          dataBytes: SAMPLE_PNG.byteLength,
          screenshot: {
            width: 800,
            height: 600,
            mimeType: 'image/png',
            dataBytes: SAMPLE_PNG.byteLength,
            savedFile: structuredClone(savedFile),
          },
          savedFile,
        }
      },
      captureTargetDelta: async (action) => ({ result: await action() }),
      actionTraceMode: 'metadata',
    })

    assert.equal(result.ok, true)
    assert.equal(callerContext.identity.cwdPath, workspaceRoot)
    assert.equal('projectPath' in callerContext.identity, false)
    assert.deepEqual(await readdir(outsideDir), [])

    const expectedSha = createHash('sha256').update(SAMPLE_PNG).digest('hex')
    const trace = result.actionTrace as Array<Record<string, unknown>>
    assert.equal(trace.length, 1)
    assert.equal(trace[0]!.target, 'evidence/proof.png')
    const tracedSaved = trace[0]!.savedFile as Record<string, unknown>
    assert.equal(tracedSaved.sha256, expectedSha)
    assert.equal(tracedSaved.bytes, SAMPLE_PNG.byteLength)
    assert.equal(tracedSaved.relativePath, 'evidence/proof.png')
    const tracedShotSaved = (trace[0]!.screenshot as Record<string, unknown>).savedFile as Record<string, unknown>
    assert.equal(tracedShotSaved.sha256, expectedSha)
  })
})

test('writeWorkspaceScreenshot aborts commit and removes temporary file if assertActive expires before rename', async () => {
  await withTempDir(async (workspaceRoot) => {
    let checks = 0
    await assert.rejects(
      () => writeWorkspaceScreenshot({
        workspaceRoot,
        rawPath: 'evidence/aborted.png',
        buffer: SAMPLE_PNG,
        mimeType: 'image/png',
        width: 800,
        height: 600,
        url: 'https://example.com',
        capturedAt: '2026-11-29T02:05:00.000Z',
        assertActive: () => {
          checks += 1
          // Calls 1–3 happen before spawning Python; call 4 fires at READY right before COMMIT/renameat.
          if (checks >= 4) {
            throw new Error('browser_run cell ended')
          }
        },
      }),
      /browser_run cell ended/,
    )

    const evidenceEntries = await readdir(path.join(workspaceRoot, 'evidence'))
    assert.deepEqual(evidenceEntries, [], 'neither final target nor temp screenshot file may remain after abort')
  })
})
