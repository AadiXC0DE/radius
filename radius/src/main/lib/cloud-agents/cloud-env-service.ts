import {
  normalizeAllowedHost,
  type CloudEnvironmentManifest,
  type CloudEnvironmentMaterializedBundle,
  type CloudEnvironmentUpsertRequest,
  type CloudEnvironmentVarUpsertInput,
} from '@inspector/contracts/cloud-agents'
import type {
  CloudEnvBindVmRequest,
  CloudEnvBindVmResult,
  CloudEnvReviewDraft,
  CloudEnvReviewItem,
  CloudEnvSaveRequest,
  CloudEnvSaveResult,
  CloudEnvStatusSummary,
} from '@shared/cloud-agents/viewer-contracts'
import type { CloudAgentsClient } from './client.ts'
import { classifyEnvDescriptors } from './env-classifier-client.ts'
import {
  computeLocalEnvValueDigest,
  diffLocalEnvWithManifest,
  extractJwtSub,
  scanProjectEnvFilesWithMeta,
  type ScanProjectEnvResult,
} from './local-env-scanner.ts'
import { resolveProjectKey } from './project-key.ts'

export interface CloudEnvServiceDeps {
  client: Pick<
    CloudAgentsClient,
    'getEnvironmentManifest' | 'upsertEnvironment' | 'bindVmEnvironment' | 'materializeVmEnvironment'
  > | null
  getAccessToken: () => Promise<string | null>
  backendBaseUrl: string | null
  fetchImpl?: typeof fetch
  scanEnvFilesWithMeta?: (projectPath: string) => ScanProjectEnvResult
  resolveProjectKeyImpl?: (projectPath: string) => Promise<string>
  /** Writes a materialized `.env*` bundle onto the target Cloud Mac VM over `/dev/xnuchan1`. */
  writeEnvBundleToVm?: (
    vmId: string,
    projectPath: string,
    bundle: CloudEnvironmentMaterializedBundle,
    remoteProjectPath?: string,
  ) => Promise<boolean>
}

const RISK_ORDER: Record<'high' | 'medium' | 'low', number> = {
  high: 0,
  medium: 1,
  low: 2,
}

function sortReviewItems(items: CloudEnvReviewItem[]): CloudEnvReviewItem[] {
  return [...items].sort((a, b) => {
    const aPriority = (a.isNew || a.shapeChanged ? 0 : 1)
    const bPriority = (b.isNew || b.shapeChanged ? 0 : 1)
    if (aPriority !== bPriority) return aPriority - bPriority

    const aAttention = (a.recommendOmit || a.needsReview ? 0 : 1)
    const bAttention = (b.recommendOmit || b.needsReview ? 0 : 1)
    if (aAttention !== bAttention) return aAttention - bAttention

    if (RISK_ORDER[a.risk] !== RISK_ORDER[b.risk]) return RISK_ORDER[a.risk] - RISK_ORDER[b.risk]
    if (a.targetFile !== b.targetFile) return a.targetFile.localeCompare(b.targetFile)
    return a.varName.localeCompare(b.varName)
  })
}

export function formatDotEnvValue(value: string): string {
  if (value === '') return ''
  if (/^[A-Za-z0-9_./:@+-]+$/.test(value)) return value
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
  return `"${escaped}"`
}

export function formatDotEnvFile(vars: Record<string, string>): string {
  const keys = Object.keys(vars).sort((a, b) => a.localeCompare(b))
  const lines = keys.map((key) => `${key}=${formatDotEnvValue(vars[key] ?? '')}`)
  return lines.length > 0 ? `${lines.join('\n')}\n` : ''
}

/**
 * POSIX/Python helper run on the Cloud Mac VM over `/dev/xnuchan1` to atomically
 * materialize `.env*` files from a JSON bundle piped on stdin (never CLI argv).
 *
 * Behavior:
 * - Tracks written files per checkout inside `~/.radius/environments/<environmentId>.json`
 *   so writing to one checkout never deletes another checkout's `.env*` files.
 * - Cleans up stale `.env*` files removed by omit rules (including empty bundles)
 *   while verifying `realpath(parent)` and `realpath(dest)` stay strictly inside the
 *   checkout root so symlinked parent directories can never delete outside the project.
 * - Writes ONLY into an explicit existing remote project directory (`$1`) or a single
 *   unambiguous git checkout whose `origin` remote matches `projectKey`; exits with
 *   status 2 (`syncedToVm: false`) if 0 or >1 ambiguous checkouts exist.
 */
export const REMOTE_WRITE_ENV_BUNDLE_SCRIPT = `
python3 -c '
import json, os, re, subprocess, sys, tempfile
from urllib.parse import urlparse

explicit_root = (sys.argv[1] or "").strip()
bundle = json.load(sys.stdin)
home = os.path.realpath(os.path.expanduser("~"))
project_key = str(bundle.get("projectKey") or "").strip().lower()
env_id = str(bundle.get("environmentId") or "unknown")
files = bundle.get("files") or []

receipt_dir = os.path.join(home, ".radius", "environments")
receipt_path = os.path.join(receipt_dir, f"{env_id}.json")
checkouts = {}
try:
    with open(receipt_path, "r", encoding="utf-8") as fh:
        prev = json.load(fh)
        if isinstance(prev.get("checkouts"), dict):
            for k, v in prev["checkouts"].items():
                if isinstance(k, str) and isinstance(v, list):
                    checkouts[os.path.realpath(k)] = [f for f in v if isinstance(f, str)]
        elif isinstance(prev.get("targetRoot"), str) and isinstance(prev.get("files"), list):
            checkouts[os.path.realpath(prev["targetRoot"])] = [
                f for f in prev["files"] if isinstance(f, str)
            ]
except (OSError, ValueError):
    pass

def safe_within(root_real, rel_file):
    if not rel_file or rel_file.startswith("/") or ".." in rel_file.split("/"):
        return None
    dest = os.path.normpath(os.path.join(root_real, rel_file))
    if not (dest == root_real or dest.startswith(root_real + os.sep)):
        return None
    return dest

def remove_files(root_real, rel_list):
    if not root_real or not os.path.isdir(root_real):
        return
    for rel_file in rel_list:
        dest = safe_within(root_real, rel_file)
        if not dest:
            continue
        parent_real = os.path.realpath(os.path.dirname(dest))
        if not (parent_real == root_real or parent_real.startswith(root_real + os.sep)):
            continue
        if os.path.islink(dest):
            continue
        dest_real = os.path.realpath(dest)
        if not dest_real.startswith(root_real + os.sep):
            continue
        try:
            if os.path.isfile(dest):
                os.unlink(dest)
        except OSError:
            pass

def normalize_remote(raw):
    raw = (raw or "").strip()
    if not raw:
        return None
    m = re.match(r"^(?:[^@\\s]+@)?([A-Za-z0-9.-]+):([^/\\s].*)$", raw)
    if m and "://" not in raw:
        host, repo = m.group(1), m.group(2)
    else:
        parsed = urlparse(raw)
        host, repo = parsed.hostname or "", (parsed.path or "").lstrip("/")
    clean_host = re.sub(r"[^a-z0-9.-]", "", host.lower())
    clean_repo = re.sub(r"\\.git$", "", repo, flags=re.I).strip("/").lower()
    clean_repo = re.sub(r"[^a-z0-9._/-]", "-", clean_repo)
    clean_repo = re.sub(r"/{2,}", "/", clean_repo)
    if not clean_host or not clean_repo or ".." in clean_repo:
        return None
    return f"{clean_host}/{clean_repo}"[:200]

def git_origin_matches(dir_path):
    if not project_key or not os.path.isdir(dir_path):
        return False
    if not os.path.exists(os.path.join(dir_path, ".git")):
        return False
    try:
        out = subprocess.check_output(
            ["git", "-C", dir_path, "remote", "get-url", "origin"],
            stderr=subprocess.DEVNULL,
            timeout=2,
            text=True,
        ).strip()
        return normalize_remote(out) == project_key
    except Exception:
        return False

def resolve_target_root():
    if explicit_root:
        expanded = os.path.realpath(os.path.expanduser(explicit_root))
        if os.path.isdir(expanded) and expanded != home:
            return expanded
        return None
    if not project_key or project_key.startswith("local/") or project_key == "global":
        return None
    search_roots = [
        home,
        os.path.join(home, "work"),
        os.path.join(home, "src"),
        os.path.join(home, "code"),
        os.path.join(home, "projects"),
        os.path.join(home, "Desktop"),
    ]
    matches = []
    seen = set()
    for base in search_roots:
        if not os.path.isdir(base):
            continue
        try:
            entries = sorted(os.listdir(base))
        except OSError:
            continue
        for name in entries:
            if name.startswith("."):
                continue
            cand = os.path.join(base, name)
            if not os.path.isdir(cand) or os.path.islink(cand):
                continue
            real = os.path.realpath(cand)
            if real in seen:
                continue
            seen.add(real)
            if git_origin_matches(real):
                matches.append(real)
    # Only auto-select when there is one unambiguous checkout; refuse to guess across multiple checkouts.
    return matches[0] if len(matches) == 1 else None

def write_receipt(updated_checkouts):
    os.makedirs(receipt_dir, exist_ok=True)
    fd, tmp_receipt = tempfile.mkstemp(prefix=".receipt-", dir=receipt_dir)
    try:
        os.chmod(tmp_receipt, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump({
                "environmentId": env_id,
                "projectKey": bundle.get("projectKey"),
                "environmentVersion": bundle.get("environmentVersion"),
                "checkouts": updated_checkouts,
            }, fh)
        os.replace(tmp_receipt, receipt_path)
    except Exception:
        try:
            os.unlink(tmp_receipt)
        except OSError:
            pass
        raise

target_root = resolve_target_root()

# If all variables were omitted (empty bundle), remove previously written files ONLY
# within the unambiguous target checkout (never wipe other checkouts when ambiguous).
if len(files) == 0:
    if not target_root:
        has_tracked = any(len(v) > 0 for v in checkouts.values())
        sys.exit(2 if has_tracked else 0)
    if target_root in checkouts:
        remove_files(target_root, checkouts[target_root])
        checkouts[target_root] = []
        write_receipt(checkouts)
    sys.exit(0)

# Never invent or guess a folder when no unambiguous remote checkout exists.
if not target_root:
    sys.exit(2)

root_real = os.path.realpath(target_root)

def fmt_val(v):
    if v == "":
        return ""
    safe = all(c.isalnum() or c in "_./:@+-" for c in v)
    if safe:
        return v
    esc = (
        v.replace("\\\\", "\\\\\\\\")
         .replace(chr(34), "\\\\" + chr(34))
         .replace("\\r", "\\\\r")
         .replace("\\n", "\\\\n")
         .replace("\\t", "\\\\t")
    )
    return chr(34) + esc + chr(34)

written = []
for entry in files:
    rel_file = entry.get("targetFile", "")
    dest = safe_within(root_real, rel_file)
    if not dest:
        continue
    parent = os.path.dirname(dest)
    os.makedirs(parent, exist_ok=True)
    parent_real = os.path.realpath(parent)
    if not (parent_real == root_real or parent_real.startswith(root_real + os.sep)):
        continue
    vars_map = entry.get("vars", {})
    lines = [f"{k}={fmt_val(str(vars_map[k]))}" for k in sorted(vars_map.keys())]
    content = ("\\n".join(lines) + "\\n") if lines else ""
    fd, tmp_path = tempfile.mkstemp(prefix=".radius-env-", dir=parent_real)
    try:
        os.chmod(tmp_path, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
        os.replace(tmp_path, dest)
        written.append(rel_file)
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise

# Remove stale files ONLY within this checkout; other checkouts retain their files.
written_set = set(written)
prev_for_root = checkouts.get(root_real, [])
stale = [f for f in prev_for_root if f not in written_set]
remove_files(root_real, stale)
checkouts[root_real] = written

write_receipt(checkouts)
' "$1"
`.trim()

async function fetchManifestStrict(
  client: CloudEnvServiceDeps['client'],
  projectKey: string,
  environmentName: string,
): Promise<CloudEnvironmentManifest | null> {
  if (!client) return null
  // `getEnvironmentManifest` returns null ONLY on HTTP 404 (confirmed missing).
  // Any network/auth/5xx error MUST propagate so we never silently reset saved exclusions.
  return await client.getEnvironmentManifest(projectKey, environmentName)
}

export async function getCloudEnvStatus(
  projectPath: string,
  deps: CloudEnvServiceDeps,
  environmentName = 'default',
): Promise<CloudEnvStatusSummary> {
  const scanWithMeta = deps.scanEnvFilesWithMeta ?? scanProjectEnvFilesWithMeta
  const resolveKey = deps.resolveProjectKeyImpl ?? resolveProjectKey
  const projectKey = await resolveKey(projectPath)
  const { vars: scanned } = scanWithMeta(projectPath)
  const token = await deps.getAccessToken().catch(() => null)
  const workosUserId = extractJwtSub(token)

  let manifest: CloudEnvironmentManifest | null = null
  let manifestError = false
  try {
    manifest = await fetchManifestStrict(deps.client, projectKey, environmentName)
  } catch {
    manifestError = true
  }

  if (manifestError) {
    return {
      projectKey,
      environmentId: null,
      totalLocalVars: scanned.length,
      unreviewedCount: 0,
      changedValueCount: 0,
      onMachine: 0,
      onProxy: 0,
      omit: 0,
      manifestError: true,
    }
  }

  const diffed = diffLocalEnvWithManifest({ scanned, manifest, workosUserId, projectKey })

  let unreviewedCount = 0
  let changedValueCount = 0
  let onMachine = 0
  let onProxy = 0
  let omit = 0

  for (const entry of diffed) {
    if (entry.needsClassification) unreviewedCount += 1
    if (!entry.isNew && entry.valueChanged) changedValueCount += 1
    if (entry.saved) {
      if (entry.saved.placement === 'on_machine') onMachine += 1
      else if (entry.saved.placement === 'on_proxy') onProxy += 1
      else if (entry.saved.placement === 'omit') omit += 1
    }
  }

  return {
    projectKey,
    environmentId: manifest?.environment.id ?? null,
    totalLocalVars: scanned.length,
    unreviewedCount,
    changedValueCount,
    onMachine,
    onProxy,
    omit,
  }
}

export async function prepareCloudEnvReview(
  projectPath: string,
  deps: CloudEnvServiceDeps,
  environmentName = 'default',
): Promise<CloudEnvReviewDraft> {
  const scanWithMeta = deps.scanEnvFilesWithMeta ?? scanProjectEnvFilesWithMeta
  const resolveKey = deps.resolveProjectKeyImpl ?? resolveProjectKey
  const projectKey = await resolveKey(projectPath)
  const { vars: scanned, warnings: scanWarnings } = scanWithMeta(projectPath)
  const token = await deps.getAccessToken().catch(() => null)
  const workosUserId = extractJwtSub(token)

  // Fail closed on manifest read error so previously omitted secrets cannot be reset to defaults.
  const manifest = await fetchManifestStrict(deps.client, projectKey, environmentName)
  const diffed = diffLocalEnvWithManifest({ scanned, manifest, workosUserId, projectKey })

  const toClassify = diffed.filter((entry) => entry.needsClassification)
  const classified = await classifyEnvDescriptors({
    backendBaseUrl: deps.backendBaseUrl,
    accessToken: token,
    descriptors: toClassify.map((entry) => ({
      name: entry.scanned.varName,
      shape: entry.scanned.shape,
      ...(entry.scanned.prefixHint ? { prefixHint: entry.scanned.prefixHint } : {}),
      ...(entry.scanned.fileHint ? { fileHint: entry.scanned.fileHint } : {}),
    })),
    fetchImpl: deps.fetchImpl,
  })

  const items: CloudEnvReviewItem[] = diffed.map((entry) => {
    if (!entry.needsClassification && entry.saved) {
      return {
        targetFile: entry.scanned.targetFile,
        varName: entry.scanned.varName,
        shape: entry.scanned.shape,
        defaultPlacement: entry.saved.placement,
        decisionSource: entry.saved.decisionSource,
        risk: entry.saved.risk,
        recommendOmit: entry.saved.recommendOmit,
        needsReview: entry.valueChanged || (entry.saved.placement === 'on_proxy' && entry.saved.allowedHosts.length === 0),
        allowedHosts: [...entry.saved.allowedHosts],
        reason: entry.valueChanged
          ? 'Local value changed since last sync; saved placement kept'
          : 'Reused from saved Cloud Environment (0 Jev calls)',
        isNew: false,
        shapeChanged: false,
        valueChanged: entry.valueChanged,
        hasCloudValue: entry.saved.hasValue,
        proxyPlaceholder: entry.saved.proxyPlaceholder,
        confidence: null,
      }
    }

    const hit = classified.byName.get(entry.scanned.varName)
    return {
      targetFile: entry.scanned.targetFile,
      varName: entry.scanned.varName,
      shape: entry.scanned.shape,
      defaultPlacement: hit?.defaultPlacement ?? 'on_proxy',
      decisionSource: hit?.source ?? 'fallback',
      risk: hit?.risk ?? 'medium',
      recommendOmit: hit?.recommendOmit ?? false,
      needsReview: hit?.needsReview ?? true,
      allowedHosts: hit?.suggestedHosts ? [...hit.suggestedHosts] : [],
      reason: entry.shapeChanged
        ? `Value shape changed (${entry.saved?.shape ?? 'unknown'} → ${entry.scanned.shape}); re-classified`
        : (hit?.reason || 'Classified for Cloud Mac review'),
      isNew: entry.isNew,
      shapeChanged: entry.shapeChanged,
      valueChanged: entry.valueChanged,
      hasCloudValue: entry.saved?.hasValue ?? false,
      proxyPlaceholder: entry.saved?.proxyPlaceholder ?? null,
      confidence: hit?.confidence ?? null,
    }
  })

  return {
    projectKey,
    environmentId: manifest?.environment.id ?? null,
    environmentName,
    environmentVersion: manifest?.environment.version ?? null,
    degraded: classified.degraded,
    jevCalls: classified.jevCalls,
    classifiedCount: toClassify.length,
    reusedCount: diffed.length - toClassify.length,
    scanWarnings,
    items: sortReviewItems(items),
  }
}

async function materializeAndPushToVm(
  vmId: string,
  projectPath: string,
  deps: CloudEnvServiceDeps,
  remoteProjectPath?: string,
): Promise<boolean> {
  if (!deps.client || !deps.writeEnvBundleToVm) return false
  const bundle = await deps.client.materializeVmEnvironment(vmId)
  if (!bundle) return false
  return await deps.writeEnvBundleToVm(vmId, projectPath, bundle, remoteProjectPath)
}

export async function saveCloudEnvReview(
  request: CloudEnvSaveRequest,
  deps: CloudEnvServiceDeps,
): Promise<CloudEnvSaveResult> {
  if (!deps.client) {
    throw new Error('Cloud Environments require Cloud Macs to be enabled and signed in.')
  }
  const scanWithMeta = deps.scanEnvFilesWithMeta ?? scanProjectEnvFilesWithMeta
  const resolveKey = deps.resolveProjectKeyImpl ?? resolveProjectKey
  const environmentName = request.environmentName?.trim() || 'default'
  const projectKey = await resolveKey(request.projectPath)
  const { vars: scanned } = scanWithMeta(request.projectPath)
  const localByKey = new Map(scanned.map((s) => [`${s.targetFile}\u0000${s.varName}`, s]))

  const token = await deps.getAccessToken().catch(() => null)
  const workosUserId = extractJwtSub(token)

  // Fail closed on manifest read error so we don't accidentally overwrite or lose prior state.
  const existingManifest = await fetchManifestStrict(deps.client, projectKey, environmentName)
  const savedByKey = new Map(
    (existingManifest?.vars ?? []).map((v) => [`${v.targetFile}\u0000${v.varName}`, v]),
  )

  const vars: CloudEnvironmentVarUpsertInput[] = request.items.map((item) => {
    const key = `${item.targetFile}\u0000${item.varName}`
    const local = localByKey.get(key)
    const prior = savedByKey.get(key)

    let normalizedHosts: string[] = []
    if (item.placement === 'on_proxy') {
      const unique = new Set<string>()
      for (const rawHost of item.allowedHosts) {
        const cleaned = rawHost.trim()
        if (!cleaned) continue
        const normalized = normalizeAllowedHost(cleaned)
        if (!normalized) {
          throw new Error(`Invalid egress host "${cleaned}" for ${item.varName} (must be a public hostname).`)
        }
        unique.add(normalized)
      }
      normalizedHosts = [...unique]
    }

    if (item.placement === 'omit') {
      return {
        targetFile: item.targetFile,
        varName: item.varName,
        placement: 'omit',
        decisionSource: item.decisionSource,
        allowedHosts: [],
        shape: local?.shape ?? item.shape,
        risk: item.risk,
        recommendOmit: item.recommendOmit,
      }
    }

    const transitioningProxyToMachine = prior?.placement === 'on_proxy' && item.placement === 'on_machine'
    let needsValue = !prior || !prior.hasValue || prior.placement === 'omit' || transitioningProxyToMachine
    if (!needsValue && local) {
      if (!prior?.valueDigest || !workosUserId) {
        needsValue = true
      } else {
        const localDigest = computeLocalEnvValueDigest({
          workosUserId,
          projectKey,
          targetFile: item.targetFile,
          varName: item.varName,
          value: local.value,
        })
        if (localDigest !== prior.valueDigest) {
          needsValue = true
        }
      }
    }

    if (needsValue && !local) {
      throw new Error(`Local value for ${item.varName} in ${item.targetFile} is no longer present on disk.`)
    }

    return {
      targetFile: item.targetFile,
      varName: item.varName,
      placement: item.placement,
      decisionSource: item.decisionSource,
      allowedHosts: normalizedHosts,
      shape: local?.shape ?? item.shape,
      risk: item.risk,
      recommendOmit: item.recommendOmit,
      ...(needsValue && local ? { value: local.value } : {}),
    }
  })

  const upsertReq: CloudEnvironmentUpsertRequest = {
    version: 1,
    projectKey,
    name: environmentName,
    vars,
  }
  const savedManifest = await deps.client.upsertEnvironment(upsertReq)

  let boundVmId: string | null = null
  let syncedToVm = false
  if (request.vmId) {
    await deps.client.bindVmEnvironment({
      version: 1,
      vmId: request.vmId,
      environmentId: savedManifest.environment.id,
    })
    boundVmId = request.vmId
    syncedToVm = await materializeAndPushToVm(
      request.vmId,
      request.projectPath,
      deps,
      request.remoteProjectPath,
    )
  }

  return {
    environmentId: savedManifest.environment.id,
    projectKey: savedManifest.environment.projectKey,
    environmentName: savedManifest.environment.name,
    version: savedManifest.environment.version,
    boundVmId,
    syncedToVm,
    counts: savedManifest.environment.counts,
  }
}

/**
 * Binds an already-saved Cloud Environment for `projectPath` to `vmId` and materializes
 * its `.env*` files onto the VM — used whenever connecting to a Cloud Mac (even when no
 * new review is needed or when switching to a different Cloud Mac).
 */
export async function bindAndSyncCloudEnvToVm(
  request: CloudEnvBindVmRequest,
  deps: CloudEnvServiceDeps,
): Promise<CloudEnvBindVmResult> {
  if (!deps.client) {
    return { bound: false, environmentId: null, syncedToVm: false }
  }
  const resolveKey = deps.resolveProjectKeyImpl ?? resolveProjectKey
  const environmentName = request.environmentName?.trim() || 'default'
  const projectKey = await resolveKey(request.projectPath)
  const manifest = await fetchManifestStrict(deps.client, projectKey, environmentName)
  if (!manifest) {
    return { bound: false, environmentId: null, syncedToVm: false }
  }

  await deps.client.bindVmEnvironment({
    version: 1,
    vmId: request.vmId,
    environmentId: manifest.environment.id,
  })
  const syncedToVm = await materializeAndPushToVm(
    request.vmId,
    request.projectPath,
    deps,
    request.remoteProjectPath,
  )
  return {
    bound: true,
    environmentId: manifest.environment.id,
    syncedToVm,
  }
}
