export function parseGitBranchNames(stdout: string): string[] {
  const seen = new Set<string>()
  const branches: string[] = []
  for (const raw of stdout.split(/\r?\n/)) {
    const name = raw.trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    branches.push(name)
  }
  return branches
}

export function rankProjectGitBranchNames(
  branchNames: string[],
  currentBranch: string | null,
  defaultBranch: string | null = null,
): string[] {
  const seen = new Set<string>()
  const ranked: string[] = []
  pushRankedBranch(defaultBranch, ranked, seen)
  pushRankedBranch(currentBranch, ranked, seen)
  for (const branchName of branchNames) {
    pushRankedBranch(branchName, ranked, seen)
  }
  return ranked
}

function pushRankedBranch(branchName: string | null | undefined, ranked: string[], seen: Set<string>): void {
  if (!branchName || seen.has(branchName)) return
  seen.add(branchName)
  ranked.push(branchName)
}
