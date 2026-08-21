import { basename, delimiter, join } from 'node:path'

export const RADIUS_PATH_BLOCK_START = '# >>> Radius CLI >>>'
export const RADIUS_PATH_BLOCK_END = '# <<< Radius CLI <<<'

export type RadiusShellKind = 'zsh' | 'bash' | 'sh' | 'fish'

export type RadiusShellProfile = {
  kind: RadiusShellKind
  path: string
}

export function radiusShellKind(shellPath: string): RadiusShellKind | undefined {
  const shellName = basename(shellPath.trim())
  if (shellName === 'zsh' || shellName === 'bash' || shellName === 'sh' || shellName === 'fish') {
    return shellName
  }
  return undefined
}

export function radiusShellProfile(
  shellPath: string,
  homeDirectory: string,
  pathExists: (path: string) => boolean,
): RadiusShellProfile | undefined {
  const kind = radiusShellKind(shellPath)
  if (!kind) return undefined
  if (kind === 'zsh') return { kind, path: join(homeDirectory, '.zprofile') }
  if (kind === 'fish') return { kind, path: join(homeDirectory, '.config', 'fish', 'config.fish') }
  if (kind === 'sh') return { kind, path: join(homeDirectory, '.profile') }

  const bashCandidates = ['.bash_profile', '.bash_login', '.profile']
    .map((fileName) => join(homeDirectory, fileName))
  return {
    kind,
    path: bashCandidates.find(pathExists) ?? bashCandidates[0],
  }
}

export function radiusManagedPathBlock(kind: RadiusShellKind): string {
  const pathSetup = kind === 'fish'
    ? [
        'if not contains -- "$HOME/.local/bin" $PATH',
        '    set -gx PATH "$HOME/.local/bin" $PATH',
        'end',
      ].join('\n')
    : 'export PATH="$HOME/.local/bin:$PATH"'
  return `${RADIUS_PATH_BLOCK_START}\n${pathSetup}\n${RADIUS_PATH_BLOCK_END}`
}

export function removeRadiusManagedPathBlock(contents: string): string {
  const lines = contents.split('\n')
  while (true) {
    const startIndex = lines.indexOf(RADIUS_PATH_BLOCK_START)
    if (startIndex < 0) break
    const endOffset = lines.slice(startIndex + 1).indexOf(RADIUS_PATH_BLOCK_END)
    if (endOffset < 0) break
    const endIndex = startIndex + 1 + endOffset
    const removeFrom = startIndex > 0 && lines[startIndex - 1] === '' ? startIndex - 1 : startIndex
    lines.splice(removeFrom, endIndex - removeFrom + 1)
  }
  return lines.join('\n')
}

export function upsertRadiusManagedPathBlock(contents: string, kind: RadiusShellKind): string {
  const withoutManagedBlock = removeRadiusManagedPathBlock(contents).replace(/\n+$/u, '')
  const prefix = withoutManagedBlock.length > 0 ? `${withoutManagedBlock}\n\n` : ''
  return `${prefix}${radiusManagedPathBlock(kind)}\n`
}

export function pathContainsDirectory(pathValue: string, directory: string): boolean {
  return pathValue.split(delimiter).filter(Boolean).includes(directory)
}
