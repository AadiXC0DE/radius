import type {
  ProjectGitBranchDiffEnumerateResponse,
  ProjectGitBranchDiffPathSummaryResponse,
  ProjectGitErrorType,
} from '@shared/project-git/contracts'
import { enumerateBranchDiff, summarizeBranchDiffPaths } from './branch-diff.ts'
import type { ProjectGitWorkerMessage, ProjectGitWorkerRequest } from './project-git-background.ts'

type UtilityProcessGlobal = NodeJS.Process & {
  parentPort?: { postMessage(message: unknown): void }
}

const maybeParentPort = (process as UtilityProcessGlobal).parentPort
if (!maybeParentPort) {
  console.error('[project-git] worker has no parentPort; it must be forked via utilityProcess')
  process.exit(1)
}
const parentPort = maybeParentPort

function post(message: ProjectGitWorkerMessage): void {
  parentPort.postMessage(message)
}

function decodeWorkerPayload(): ProjectGitWorkerRequest {
  const encoded = process.argv[2]
  if (!encoded) throw new Error('Missing project git worker payload.')
  return JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) as ProjectGitWorkerRequest
}

function classifyWorkerError(error: unknown): ProjectGitErrorType {
  const message = error instanceof Error ? error.message : String(error)
  if (/produced more than|ERR_CHILD_PROCESS_STDIO_MAXBUFFER/i.test(message)) return 'diff-too-large'
  if (/took longer than|timed? out|timeout/i.test(message)) return 'diff-timeout'
  return 'git-command-failed'
}

function postEnumerateFailure(
  request: Extract<ProjectGitWorkerRequest, { kind: 'enumerate' }>,
  error: unknown,
): void {
  post({
    id: request.id,
    kind: 'enumerate',
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    errorType: classifyWorkerError(error),
  })
}

function postPathSummaryFailure(
  request: Extract<ProjectGitWorkerRequest, { kind: 'path-summary' }>,
  error: unknown,
): void {
  post({
    id: request.id,
    kind: 'path-summary',
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    errorType: classifyWorkerError(error),
  })
}

setInterval(() => {}, 60_000)

const request = decodeWorkerPayload()
if (request.kind === 'enumerate') {
  enumerateBranchDiff(
    request.request.projectPath,
    request.request.baseBranch,
    request.request.mode,
    {
      maxFiles: request.request.maxFiles,
      includeHunkStats: request.request.includeHunkStats,
    },
  ).then((result: ProjectGitBranchDiffEnumerateResponse) => {
    post({
      id: request.id,
      kind: 'enumerate',
      ok: true,
      result,
    })
  }).catch((error) => postEnumerateFailure(request, error))
} else {
  summarizeBranchDiffPaths(
    request.request.projectPath,
    request.request.paths,
    request.request.baseBranch,
    request.request.mode,
  ).then((result: ProjectGitBranchDiffPathSummaryResponse) => {
    post({
      id: request.id,
      kind: 'path-summary',
      ok: true,
      result,
    })
  }).catch((error) => postPathSummaryFailure(request, error))
}
