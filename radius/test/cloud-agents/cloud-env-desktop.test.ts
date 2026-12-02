import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

import type {
  CloudEnvironmentManifest,
  CloudEnvironmentMaterializedBundle,
  CloudEnvironmentUpsertRequest,
} from '@inspector/contracts/cloud-agents'
import { createCloudAgentsClient } from '@main/lib/cloud-agents/client.ts'
import {
  bindAndSyncCloudEnvToVm,
  getCloudEnvStatus,
  prepareCloudEnvReview,
  REMOTE_WRITE_ENV_BUNDLE_SCRIPT,
  saveCloudEnvReview,
} from '@main/lib/cloud-agents/cloud-env-service.ts'
import type { PopKeyStorage } from '@main/lib/cloud-agents/device-pop.ts'
import { classifyEnvDescriptors } from '@main/lib/cloud-agents/env-classifier-client.ts'
import {
  computeLocalEnvValueDigest,
  detectEnvVarShape,
  parseDotEnvText,
  scanProjectEnvFiles,
  scanProjectEnvFilesWithMeta,
} from '@main/lib/cloud-agents/local-env-scanner.ts'

function fakeJwtWithSub(sub: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ sub })).toString('base64url')
  return `${header}.${payload}.sig`
}

describe('Cloud Environments desktop scanner, classifier client, and service', () => {
  it('parses .env files accurately (including literal backslashes in double quotes) and detects shapes/prefixHints', () => {
    const parsed = parseDotEnvText([
      '# comment',
      'export POSTHOG_HOST=https://us.i.posthog.com # trailing comment',
      'POSTHOG_API_KEY=phc_1234567890abcdef1234567890',
      'VERCEL_AI_GATEWAY="vck_9a8b7c6d5e4f3a2b1c0d9e8f7a6b"',
      'DISCORD_WEBHOOK=https://discord.com/api/webhooks/123456789/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
      'DATABASE_URL=postgresql://user:pass@db.example.com:5432/app',
      'APPLE_CERTIFICATE="-----BEGIN CERTIFICATE-----\\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A\\n-----END CERTIFICATE-----"',
      'REGEX_PATTERN="\\d+\\s+\\\\foo\\"bar"',
      'PORT=3000',
      'EMPTY_VAR=',
    ].join('\n'))

    const byName = new Map(parsed.map((p) => [p.varName, p.value]))
    assert.equal(byName.get('POSTHOG_HOST'), 'https://us.i.posthog.com')
    assert.equal(byName.get('VERCEL_AI_GATEWAY'), 'vck_9a8b7c6d5e4f3a2b1c0d9e8f7a6b')
    assert.ok(byName.get('APPLE_CERTIFICATE')!.includes('\n'))
    // Preserves unrecognized escapes (\d, \s) while unescaping \\ and \"
    assert.equal(byName.get('REGEX_PATTERN'), '\\d+\\s+\\foo"bar')

    assert.deepEqual(detectEnvVarShape(byName.get('POSTHOG_HOST')!), { shape: 'public_url' })
    assert.deepEqual(detectEnvVarShape(byName.get('POSTHOG_API_KEY')!), { shape: 'high_entropy_token', prefixHint: 'phc_' })
    assert.deepEqual(detectEnvVarShape(byName.get('VERCEL_AI_GATEWAY')!), { shape: 'high_entropy_token' })
    assert.deepEqual(detectEnvVarShape(byName.get('DISCORD_WEBHOOK')!), { shape: 'webhook_url' })
    assert.deepEqual(detectEnvVarShape(byName.get('DATABASE_URL')!), { shape: 'db_uri' })
    assert.deepEqual(detectEnvVarShape(byName.get('APPLE_CERTIFICATE')!), { shape: 'pem_or_cert' })
    assert.deepEqual(detectEnvVarShape(byName.get('PORT')!), { shape: 'boolean_or_number' })
    assert.deepEqual(detectEnvVarShape(byName.get('EMPTY_VAR')!), { shape: 'empty' })
  })

  it('scans project .env* files while skipping examples/symlinks and reporting partial-scan warnings', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'radius-env-scan-'))
    const outsideDir = mkdtempSync(path.join(tmpdir(), 'radius-env-outside-'))
    try {
      writeFileSync(path.join(dir, '.env.local'), 'TOP_KEY=sk_test_1234567890abcdef123456\n')
      writeFileSync(path.join(dir, '.env.example'), 'SHOULD_SKIP=placeholder\n')
      mkdirSync(path.join(dir, 'website'), { recursive: true })
      writeFileSync(path.join(dir, 'website', '.env.local'), 'POSTHOG_HOST=https://us.i.posthog.com\n')
      mkdirSync(path.join(dir, 'a', 'b', 'c'), { recursive: true })
      writeFileSync(path.join(dir, 'a', 'b', 'c', '.env.local'), 'TOO_DEEP=1\n')
      mkdirSync(path.join(dir, 'node_modules', 'pkg'), { recursive: true })
      writeFileSync(path.join(dir, 'node_modules', 'pkg', '.env'), 'NODE_MOD_VAR=bad\n')
      writeFileSync(path.join(outsideDir, 'secret.env'), 'ESCAPED_SECRET=bad\n')
      symlinkSync(path.join(outsideDir, 'secret.env'), path.join(dir, '.env.production'))

      const scanMeta = scanProjectEnvFilesWithMeta(dir)
      const keys = scanMeta.vars.map((s) => `${s.targetFile}:${s.varName}`)
      assert.deepEqual(keys, [
        '.env.local:TOP_KEY',
        'website/.env.local:POSTHOG_HOST',
      ])
      assert.equal(scanMeta.skippedDeepDirs, true)
      assert.ok(scanMeta.warnings.some((w) => w.includes('deeper than')))
      assert.equal(scanProjectEnvFiles(dir).length, 2)

      // Also verify 200-variable truncation warning
      const manyDir = mkdtempSync(path.join(tmpdir(), 'radius-env-many-'))
      try {
        const lines = Array.from({ length: 205 }, (_, i) => `VAR_${i}=val_${i}`).join('\n')
        writeFileSync(path.join(manyDir, '.env.local'), lines)
        const manyMeta = scanProjectEnvFilesWithMeta(manyDir)
        assert.equal(manyMeta.vars.length, 200)
        assert.equal(manyMeta.truncated, true)
        assert.ok(manyMeta.warnings.some((w) => w.includes('200')))
      } finally {
        rmSync(manyDir, { recursive: true, force: true })
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
      rmSync(outsideDir, { recursive: true, force: true })
    }
  })

  it('batches >150 unique descriptors across multiple classifier requests without falling back', async () => {
    const batchSizes: number[] = []
    const fetchMock: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { vars: Array<{ name: string }> }
      batchSizes.push(body.vars.length)
      return Response.json({
        model: 'jev-1.14.0',
        degraded: false,
        usage: { inputTokens: 1000, outputTokens: 50, jevCalls: 1 },
        items: body.vars.map((v) => ({
          name: v.name,
          defaultPlacement: 'on_proxy',
          category: 'http_api_key',
          risk: 'low',
          recommendOmit: false,
          needsReview: false,
          suggestedHosts: ['api.example.com'],
          reason: 'HTTP API key',
          source: 'jev',
          confidence: 0.95,
        })),
      })
    }

    const descriptors = Array.from({ length: 165 }, (_, i) => ({
      name: `SVC_KEY_${i}`,
      shape: 'high_entropy_token' as const,
    }))
    const res = await classifyEnvDescriptors({
      backendBaseUrl: 'https://tryinspector.com',
      accessToken: 'workos_token',
      descriptors,
      fetchImpl: fetchMock,
    })

    assert.deepEqual(batchSizes, [150, 15])
    assert.equal(res.degraded, false)
    assert.equal(res.jevCalls, 2)
    assert.equal(res.byName.size, 165)
    assert.equal(res.byName.get('SVC_KEY_164')?.source, 'jev')
  })

  it('fails closed on manifest read errors so saved exclusions are never reset, and materializes + pushes bundles onto bound VMs', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'radius-env-service-'))
    try {
      writeFileSync(
        path.join(dir, '.env.local'),
        [
          'BRAINTRUST_API_KEY=bt_secret_value_abc1234567890',
          'DEV_TCC_API_KEY=tcc_dev_secret_value_xyz987654321',
          'APPLE_CERTIFICATE="-----BEGIN CERTIFICATE-----\\nABC\\n-----END CERTIFICATE-----"',
        ].join('\n'),
      )

      const projectKey = 'github.com/sandbox-technologies/inspector'
      const workosUserId = 'user_42'

      // 1. Manifest read error throws in prepareCloudEnvReview and saveCloudEnvReview (never resets omit choices)
      const failingClient = {
        getEnvironmentManifest: async () => { throw new Error('network timeout') },
        upsertEnvironment: async () => { throw new Error('should not be called') },
        bindVmEnvironment: async () => { throw new Error('should not be called') },
        materializeVmEnvironment: async () => null,
      }
      const failingDeps = {
        client: failingClient,
        getAccessToken: async () => fakeJwtWithSub(workosUserId),
        backendBaseUrl: 'https://tryinspector.com',
        resolveProjectKeyImpl: async () => projectKey,
      }
      const errStatus = await getCloudEnvStatus(dir, failingDeps)
      assert.equal(errStatus.manifestError, true)
      assert.equal(errStatus.unreviewedCount, 0)
      await assert.rejects(() => prepareCloudEnvReview(dir, failingDeps), /network timeout/)
      await assert.rejects(
        () => saveCloudEnvReview({ projectPath: dir, items: [] }, failingDeps),
        /network timeout/,
      )

      // 2. Normal flow: delta classify, save, bind, materialize, and write onto VM
      const existingManifest: CloudEnvironmentManifest = {
        version: 1,
        environment: {
          id: '11111111-1111-4111-8111-111111111111',
          projectKey,
          name: 'default',
          version: 3,
          counts: { total: 2, onMachine: 0, onProxy: 1, omit: 1 },
          createdAt: 1000,
          updatedAt: 2000,
        },
        vars: [
          {
            targetFile: '.env.local',
            varName: 'BRAINTRUST_API_KEY',
            placement: 'on_proxy',
            decisionSource: 'user',
            allowedHosts: ['api.braintrust.dev'],
            shape: 'high_entropy_token',
            risk: 'low',
            recommendOmit: false,
            proxyPlaceholder: 'rad_ph_0123456789abcdef0123456789abcdef',
            hasValue: true,
            valueDigest: computeLocalEnvValueDigest({
              workosUserId,
              projectKey,
              targetFile: '.env.local',
              varName: 'BRAINTRUST_API_KEY',
              value: 'bt_secret_value_abc1234567890',
            }),
            updatedAt: 2000,
          },
          {
            targetFile: '.env.local',
            varName: 'APPLE_CERTIFICATE',
            placement: 'omit',
            decisionSource: 'user',
            allowedHosts: [],
            shape: 'pem_or_cert',
            risk: 'high',
            recommendOmit: true,
            proxyPlaceholder: null,
            hasValue: false,
            valueDigest: null,
            updatedAt: 2000,
          },
        ],
      }

      const materializedBundle: CloudEnvironmentMaterializedBundle = {
        version: 1,
        environmentId: '11111111-1111-4111-8111-111111111111',
        projectKey,
        name: 'default',
        environmentVersion: 4,
        files: [
          {
            targetFile: '.env.local',
            vars: {
              BRAINTRUST_API_KEY: 'rad_ph_0123456789abcdef0123456789abcdef',
              DEV_TCC_API_KEY: 'rad_ph_fedcba9876543210fedcba9876543210',
            },
          },
        ],
      }

      let fetchCalls = 0
      const fetchMock: typeof fetch = async (_url, init) => {
        fetchCalls += 1
        const bodyStr = String(init?.body ?? '')
        assert.ok(!bodyStr.includes('tcc_dev_secret_value_xyz987654321'))
        assert.ok(!bodyStr.includes('bt_secret_value_abc1234567890'))
        const parsed = JSON.parse(bodyStr) as { vars: Array<{ name: string }> }
        assert.deepEqual(parsed.vars.map((v) => v.name), ['DEV_TCC_API_KEY'])
        return Response.json({
          model: 'jev-1.14.0',
          degraded: false,
          usage: { inputTokens: 400, outputTokens: 20, jevCalls: 1 },
          items: [
            {
              name: 'DEV_TCC_API_KEY',
              defaultPlacement: 'on_proxy',
              category: 'http_api_key',
              risk: 'low',
              recommendOmit: false,
              needsReview: true,
              suggestedHosts: [],
              reason: 'HTTP API credential routed via egress proxy',
              source: 'jev',
              confidence: 0.98,
            },
          ],
        })
      }

      const upsertedRequests: CloudEnvironmentUpsertRequest[] = []
      const boundCalls: Array<{ vmId: string; environmentId: string | null }> = []
      const pushedToVm: Array<{ vmId: string; bundle: CloudEnvironmentMaterializedBundle }> = []

      const fakeClient = {
        getEnvironmentManifest: async () => existingManifest,
        upsertEnvironment: async (req: CloudEnvironmentUpsertRequest) => {
          upsertedRequests.push(req)
          return {
            ...existingManifest,
            environment: {
              ...existingManifest.environment,
              version: 4,
              counts: { total: 3, onMachine: 0, onProxy: 2, omit: 1 },
            },
          }
        },
        bindVmEnvironment: async (req: { version: 1; vmId: string; environmentId: string | null }) => {
          boundCalls.push({ vmId: req.vmId, environmentId: req.environmentId })
          return { vmId: req.vmId, environmentId: req.environmentId }
        },
        materializeVmEnvironment: async () => materializedBundle,
      }

      const deps = {
        client: fakeClient,
        getAccessToken: async () => fakeJwtWithSub(workosUserId),
        backendBaseUrl: 'https://tryinspector.com',
        fetchImpl: fetchMock,
        resolveProjectKeyImpl: async () => projectKey,
        writeEnvBundleToVm: async (vmId: string, _projectPath: string, bundle: CloudEnvironmentMaterializedBundle) => {
          pushedToVm.push({ vmId, bundle })
          return true
        },
      }

      const draft = await prepareCloudEnvReview(dir, deps)
      assert.equal(fetchCalls, 1)
      assert.equal(draft.classifiedCount, 1)
      assert.equal(draft.reusedCount, 2)
      assert.ok(!JSON.stringify(draft).includes('tcc_dev_secret_value_xyz987654321'))

      const saveResult = await saveCloudEnvReview(
        {
          projectPath: dir,
          vmId: 'vm_aaaaaaaaaaaaaaaaaaaaaaaa',
          items: [
            {
              targetFile: '.env.local',
              varName: 'BRAINTRUST_API_KEY',
              placement: 'on_proxy',
              decisionSource: 'user',
              allowedHosts: ['api.braintrust.dev'],
              shape: 'high_entropy_token',
              risk: 'low',
              recommendOmit: false,
            },
            {
              targetFile: '.env.local',
              varName: 'DEV_TCC_API_KEY',
              placement: 'on_proxy',
              decisionSource: 'user',
              allowedHosts: ['api.thecontextcompany.com'],
              shape: 'high_entropy_token',
              risk: 'low',
              recommendOmit: false,
            },
            {
              targetFile: '.env.local',
              varName: 'APPLE_CERTIFICATE',
              placement: 'omit',
              decisionSource: 'user',
              allowedHosts: [],
              shape: 'pem_or_cert',
              risk: 'high',
              recommendOmit: true,
            },
          ],
        },
        deps,
      )

      assert.equal(saveResult.version, 4)
      assert.equal(saveResult.boundVmId, 'vm_aaaaaaaaaaaaaaaaaaaaaaaa')
      assert.equal(saveResult.syncedToVm, true)
      assert.equal(pushedToVm.length, 1)
      assert.equal(pushedToVm[0]?.vmId, 'vm_aaaaaaaaaaaaaaaaaaaaaaaa')

      const sentByName = new Map(upsertedRequests[0]!.vars.map((v) => [v.varName, v]))
      assert.equal(sentByName.get('BRAINTRUST_API_KEY')?.value, undefined)
      assert.equal(sentByName.get('DEV_TCC_API_KEY')?.value, 'tcc_dev_secret_value_xyz987654321')
      assert.equal(sentByName.get('APPLE_CERTIFICATE')?.value, undefined)

      // 3. Binding saved environment to a second Cloud Mac works even without another review
      const secondBind = await bindAndSyncCloudEnvToVm(
        { projectPath: dir, vmId: 'vm_bbbbbbbbbbbbbbbbbbbbbbbb' },
        deps,
      )
      assert.deepEqual(secondBind, {
        bound: true,
        environmentId: '11111111-1111-4111-8111-111111111111',
        syncedToVm: true,
      })
      assert.equal(pushedToVm.length, 2)
      assert.equal(pushedToVm[1]?.vmId, 'vm_bbbbbbbbbbbbbbbbbbbbbbbb')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('REMOTE_WRITE_ENV_BUNDLE_SCRIPT targets real checkouts, removes stale files on omit/empty bundles, and refuses to invent phantom folders', () => {
    const fakeHome = mkdtempSync(path.join(tmpdir(), 'radius-remote-home-'))
    try {
      const envId = '11111111-1111-4111-8111-111111111111'
      const bundleV1: CloudEnvironmentMaterializedBundle = {
        version: 1,
        environmentId: envId,
        projectKey: 'github.com/org/demo',
        name: 'default',
        environmentVersion: 2,
        files: [
          {
            targetFile: 'website/.env.local',
            vars: {
              POSTHOG_HOST: 'https://us.i.posthog.com',
              BRAINTRUST_API_KEY: 'rad_ph_0123456789abcdef0123456789abcdef',
              REGEX_VAR: '\\d+\\s+"quoted"',
            },
          },
          {
            targetFile: '.env.local',
            vars: {
              TEMP_SECRET: 'will_be_omitted',
            },
          },
        ],
      }

      // 1. When no matching checkout exists and no explicit existing folder is given, exit 2 and create NO phantom dir
      const missingRun = spawnSync('/bin/sh', ['-c', REMOTE_WRITE_ENV_BUNDLE_SCRIPT, 'cloud-env-write', ''], {
        env: { ...process.env, HOME: fakeHome },
        input: JSON.stringify(bundleV1),
        encoding: 'utf8',
      })
      assert.equal(missingRun.status, 2)
      assert.equal(existsSync(path.join(fakeHome, 'work', 'demo')), false)

      // 2. Create a real git checkout at ~/src/demo matching github.com/org/demo; script discovers it via git origin
      const remoteRepo = path.join(fakeHome, 'src', 'demo')
      mkdirSync(remoteRepo, { recursive: true })
      assert.equal(spawnSync('git', ['init', '-q'], { cwd: remoteRepo }).status, 0)
      assert.equal(spawnSync('git', ['remote', 'add', 'origin', 'git@github.com:org/demo.git'], { cwd: remoteRepo }).status, 0)

      const runV1 = spawnSync('/bin/sh', ['-c', REMOTE_WRITE_ENV_BUNDLE_SCRIPT, 'cloud-env-write', ''], {
        env: { ...process.env, HOME: fakeHome },
        input: JSON.stringify(bundleV1),
        encoding: 'utf8',
      })
      assert.equal(runV1.status, 0, runV1.stderr)

      const websiteEnvPath = path.join(remoteRepo, 'website', '.env.local')
      const rootEnvPath = path.join(remoteRepo, '.env.local')
      const content = readFileSync(websiteEnvPath, 'utf8')
      assert.equal(statSync(websiteEnvPath).mode & 0o777, 0o600)
      assert.equal(existsSync(rootEnvPath), true)

      const reparsed = new Map(parseDotEnvText(content).map((e) => [e.varName, e.value]))
      assert.equal(reparsed.get('POSTHOG_HOST'), 'https://us.i.posthog.com')
      assert.equal(reparsed.get('BRAINTRUST_API_KEY'), 'rad_ph_0123456789abcdef0123456789abcdef')
      assert.equal(reparsed.get('REGEX_VAR'), '\\d+\\s+"quoted"')

      const receiptPath = path.join(fakeHome, '.radius', 'environments', `${envId}.json`)
      const receiptV1 = JSON.parse(readFileSync(receiptPath, 'utf8')) as {
        checkouts: Record<string, string[]>
        environmentVersion: number
      }
      const remoteRepoReal = path.resolve(remoteRepo)
      assert.ok(Object.values(receiptV1.checkouts).some((files) => files.includes('website/.env.local') && files.includes('.env.local')))
      assert.equal(receiptV1.environmentVersion, 2)

      // 3. Second checkout of the same repo: ambiguous auto-discovery refuses to guess (exit 2),
      // while explicit remoteProjectPath writes to checkout 2 WITHOUT deleting checkout 1's files!
      const secondRepo = path.join(fakeHome, 'work', 'demo-2')
      mkdirSync(secondRepo, { recursive: true })
      assert.equal(spawnSync('git', ['init', '-q'], { cwd: secondRepo }).status, 0)
      assert.equal(spawnSync('git', ['remote', 'add', 'origin', 'git@github.com:org/demo.git'], { cwd: secondRepo }).status, 0)

      const ambiguousRun = spawnSync('/bin/sh', ['-c', REMOTE_WRITE_ENV_BUNDLE_SCRIPT, 'cloud-env-write', ''], {
        env: { ...process.env, HOME: fakeHome },
        input: JSON.stringify(bundleV1),
        encoding: 'utf8',
      })
      assert.equal(ambiguousRun.status, 2)

      const runSecondRepo = spawnSync('/bin/sh', ['-c', REMOTE_WRITE_ENV_BUNDLE_SCRIPT, 'cloud-env-write', secondRepo], {
        env: { ...process.env, HOME: fakeHome },
        input: JSON.stringify(bundleV1),
        encoding: 'utf8',
      })
      assert.equal(runSecondRepo.status, 0, runSecondRepo.stderr)
      assert.equal(existsSync(path.join(secondRepo, 'website', '.env.local')), true)
      // Checkout 1 kept its files intact!
      assert.equal(existsSync(websiteEnvPath), true)
      assert.equal(existsSync(rootEnvPath), true)

      // 4. Symlinked parent directory cannot trick cleanup into deleting files outside the project
      const outsideTargetDir = mkdtempSync(path.join(tmpdir(), 'radius-outside-target-'))
      try {
        const outsideProtectedFile = path.join(outsideTargetDir, '.env.local')
        writeFileSync(outsideProtectedFile, 'DO_NOT_DELETE=1\n')
        rmSync(path.join(remoteRepoReal, 'website'), { recursive: true, force: true })
        symlinkSync(outsideTargetDir, path.join(remoteRepoReal, 'website'))

        const bundleEmptyForRepo1: CloudEnvironmentMaterializedBundle = {
          ...bundleV1,
          environmentVersion: 3,
          files: [],
        }
        const runCleanupRepo1 = spawnSync(
          '/bin/sh',
          ['-c', REMOTE_WRITE_ENV_BUNDLE_SCRIPT, 'cloud-env-write', remoteRepo],
          {
            env: { ...process.env, HOME: fakeHome },
            input: JSON.stringify(bundleEmptyForRepo1),
            encoding: 'utf8',
          },
        )
        assert.equal(runCleanupRepo1.status, 0, runCleanupRepo1.stderr)
        // Root .env.local inside repo 1 was deleted, outside symlinked target was NOT deleted,
        // and checkout 2 still has its files intact!
        assert.equal(existsSync(rootEnvPath), false)
        assert.equal(existsSync(outsideProtectedFile), true)
        assert.equal(existsSync(path.join(secondRepo, 'website', '.env.local')), true)
      } finally {
        rmSync(outsideTargetDir, { recursive: true, force: true })
      }

      // 5. Ambiguous empty bundle (no explicit root with 2 checkouts) refuses to wipe checkout 2
      const bundleEmptyRepo2: CloudEnvironmentMaterializedBundle = {
        ...bundleV1,
        environmentVersion: 4,
        files: [],
      }
      const ambiguousEmpty = spawnSync(
        '/bin/sh',
        ['-c', REMOTE_WRITE_ENV_BUNDLE_SCRIPT, 'cloud-env-write', ''],
        {
          env: { ...process.env, HOME: fakeHome },
          input: JSON.stringify(bundleEmptyRepo2),
          encoding: 'utf8',
        },
      )
      assert.equal(ambiguousEmpty.status, 2)
      assert.equal(existsSync(path.join(secondRepo, 'website', '.env.local')), true)

      // 6. Explicit checkout 2 empty bundle deletes ONLY checkout 2's files
      const runEmptyRepo2 = spawnSync(
        '/bin/sh',
        ['-c', REMOTE_WRITE_ENV_BUNDLE_SCRIPT, 'cloud-env-write', secondRepo],
        {
          env: { ...process.env, HOME: fakeHome },
          input: JSON.stringify(bundleEmptyRepo2),
          encoding: 'utf8',
        },
      )
      assert.equal(runEmptyRepo2.status, 0, runEmptyRepo2.stderr)
      assert.equal(existsSync(path.join(secondRepo, 'website', '.env.local')), false)
      assert.equal(existsSync(path.join(secondRepo, '.env.local')), false)
    } finally {
      rmSync(fakeHome, { recursive: true, force: true })
    }
  })

  it('sends Device PoP headers on CloudAgentsClient environment mutations and query-bound materialize', async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = []
    const store = new Map<string, string>()
    const deviceKeyStorage: PopKeyStorage = {
      read: async (service) => store.get(service) ?? null,
      write: async (service, value) => { store.set(service, value) },
      delete: async (service) => { store.delete(service) },
    }
    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input)
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({ url, method: init?.method ?? 'GET', headers })
      if (url.endsWith('/v1/control')) {
        return Response.json({ version: 1, egressBaseUrl: '', relayWsUrl: '', devices: [], machines: [], credentials: [], vms: [], audit: [] })
      }
      if (url.includes('/v1/environments/materialize')) {
        return Response.json({
          version: 1,
          environmentId: '11111111-1111-4111-8111-111111111111',
          projectKey: 'github.com/org/repo',
          name: 'default',
          environmentVersion: 1,
          files: [],
        })
      }
      return Response.json({
        version: 1,
        environment: {
          id: '11111111-1111-4111-8111-111111111111',
          projectKey: 'github.com/org/repo',
          name: 'default',
          version: 1,
          counts: { total: 0, onMachine: 0, onProxy: 0, omit: 0 },
          createdAt: 1,
          updatedAt: 1,
        },
        vars: [],
      })
    }

    const client = createCloudAgentsClient({
      baseUrl: 'https://cloud-agents.test',
      getWorkOSAccessToken: async () => 'workos_token',
      deviceKeyStorage,
      fetchImpl: fetchMock,
    })

    await client.upsertEnvironment({
      version: 1,
      projectKey: 'github.com/org/repo',
      name: 'default',
      vars: [],
    })
    await client.materializeVmEnvironment('vm_aaaaaaaaaaaaaaaaaaaaaaaa')

    const upsertCall = calls.find((c) => c.url.endsWith('/v1/environments/upsert'))
    const matCall = calls.find((c) => c.url.includes('/v1/environments/materialize?vmId=vm_aaaaaaaaaaaaaaaaaaaaaaaa'))
    assert.ok(upsertCall?.headers['x-radius-pop'])
    assert.match(upsertCall?.headers['x-radius-device-id'] ?? '', /^d_[0-9a-f]{32}$/)
    assert.ok(matCall?.headers['x-radius-pop'])

    const matPopPayload = JSON.parse(
      Buffer.from(matCall!.headers['x-radius-pop']!.split('.')[1]!, 'base64url').toString('utf8'),
    ) as { htm: string; htu: string }
    assert.equal(matPopPayload.htm, 'GET')
    assert.equal(matPopPayload.htu, '/v1/environments/materialize?vmId=vm_aaaaaaaaaaaaaaaaaaaaaaaa')
  })
})
