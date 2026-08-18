const FORBIDDEN_BRANCH_INPUT_CHARACTERS = new Set(['~', '^', ':', '?', '*', '[', ']', '\\'])

function isControlBranchInputCharacter(character: string): boolean {
  const codePoint = character.codePointAt(0)
  return typeof codePoint === 'number' && (codePoint <= 0x20 || codePoint === 0x7f)
}

export function sanitizeProjectGitBranchInput(value: string): string {
  return Array.from(value.replaceAll(' ', '-'))
    .filter((character) => !/\s/u.test(character) && !FORBIDDEN_BRANCH_INPUT_CHARACTERS.has(character))
    .join('')
}

export function getProjectGitCreateBranchError(branchName: string, existingBranches: readonly string[]): string | null {
  const trimmed = branchName.trim()
  if (!trimmed) return null
  if (existingBranches.includes(trimmed)) return 'Branch already exists.'
  if (trimmed === '@') return 'Branch name cannot be "@".'
  if (trimmed.startsWith('/')) return 'Branch name cannot start with "/".'
  if (trimmed.endsWith('/')) return 'Branch name cannot end with "/".'
  if (trimmed.endsWith('.')) return 'Branch name cannot end with ".".'
  if (trimmed.includes('//')) return 'Branch name cannot contain "//".'
  if (trimmed.includes('..')) return 'Branch name cannot contain "..".'
  if (trimmed.includes('@{')) return 'Branch name cannot contain "@{".'
  if (Array.from(trimmed).some(isControlBranchInputCharacter)) return 'Branch name cannot contain spaces or control characters.'
  if (Array.from(trimmed).some((character) => FORBIDDEN_BRANCH_INPUT_CHARACTERS.has(character))) {
    return 'Branch name contains an invalid character.'
  }
  if (trimmed.split('/').some((part) => part.startsWith('.'))) {
    return 'Branch path parts cannot start with ".".'
  }
  if (trimmed.split('/').some((part) => part.endsWith('.lock'))) {
    return 'Branch path parts cannot end with ".lock".'
  }
  return null
}
