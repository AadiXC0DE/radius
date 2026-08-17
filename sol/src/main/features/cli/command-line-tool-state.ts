import { resolve } from 'node:path'

export type SolCommandEntry =
  | { kind: 'missing' }
  | { kind: 'symlink'; target: string; linkTarget: string }
  | { kind: 'other' }

export type SolCommandInstallStatus =
  | { kind: 'unsupported' }
  | { kind: 'not-installed'; installPath: string; target: string }
  | { kind: 'installed'; installPath: string; target: string; linkTarget: string }
  | {
      kind: 'repairable'
      installPath: string
      target: string
      existingTarget: string
      existingLinkTarget: string
    }
  | { kind: 'conflict'; installPath: string; target: string; existingCommand: string }

export function isSolOwnedCommandTarget(target: string): boolean {
  return /(?:^|\/)Radius(?: [^/]+)?\.app\/Contents\/Resources\/cli\/sol$/u.test(target)
}

export function classifySolCommandInstall(input: {
  entry: SolCommandEntry
  installPath: string
  resolvedCommand?: string
  target: string
}): SolCommandInstallStatus {
  if (input.entry.kind === 'symlink') {
    if (input.entry.target === input.target) {
      return {
        kind: 'installed',
        installPath: input.installPath,
        target: input.target,
        linkTarget: input.entry.linkTarget,
      }
    }
    if (isSolOwnedCommandTarget(input.entry.target)) {
      return {
        kind: 'repairable',
        installPath: input.installPath,
        target: input.target,
        existingTarget: input.entry.target,
        existingLinkTarget: input.entry.linkTarget,
      }
    }
    return {
      kind: 'conflict',
      installPath: input.installPath,
      target: input.target,
      existingCommand: input.installPath,
    }
  }
  if (input.entry.kind === 'other') {
    return {
      kind: 'conflict',
      installPath: input.installPath,
      target: input.target,
      existingCommand: input.installPath,
    }
  }
  if (input.resolvedCommand && resolve(input.resolvedCommand) !== resolve(input.target)) {
    return {
      kind: 'conflict',
      installPath: input.installPath,
      target: input.target,
      existingCommand: input.resolvedCommand,
    }
  }
  return { kind: 'not-installed', installPath: input.installPath, target: input.target }
}
