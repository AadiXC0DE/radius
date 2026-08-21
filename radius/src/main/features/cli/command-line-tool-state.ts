import { resolve } from 'node:path'

export type RadiusCommandEntry =
  | { kind: 'missing' }
  | { kind: 'symlink'; target: string; linkTarget: string }
  | { kind: 'other' }

export type RadiusCommandProbe =
  | { kind: 'working'; version: string }
  | { kind: 'failed'; message: string }

export const RADIUS_COMMAND_PROBE_TIMEOUT_MS = 5_000

export function probeRadiusCommandVersion(
  expectedVersion: string,
  runVersionCommand: () => string,
): RadiusCommandProbe {
  try {
    const version = runVersionCommand().trim()
    if (version !== expectedVersion) {
      return {
        kind: 'failed',
        message: `The Radius command reported version ${JSON.stringify(version)}, expected ${expectedVersion}.`,
      }
    }
    return { kind: 'working', version }
  } catch (error) {
    return {
      kind: 'failed',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

export type RadiusCommandInstallStatus =
  | { kind: 'unsupported' }
  | { kind: 'not-installed'; installPath: string; target: string }
  | {
      kind: 'installed'
      installPath: string
      target: string
      linkTarget: string
      resolvedCommand: string
      version: string
    }
  | {
      kind: 'not-on-path'
      installPath: string
      target: string
      linkTarget: string
      version: string
    }
  | {
      kind: 'shadowed'
      installPath: string
      target: string
      linkTarget: string
      existingCommand: string
      version: string
    }
  | {
      kind: 'damaged'
      installPath: string
      target: string
      linkTarget: string
      message: string
    }
  | {
      kind: 'repairable'
      installPath: string
      target: string
      existingTarget: string
      existingLinkTarget: string
    }
  | { kind: 'conflict'; installPath: string; target: string; existingCommand: string }

export function isRadiusOwnedCommandTarget(target: string): boolean {
  return /(?:^|\/)Radius\.app\/Contents\/Resources\/cli\/radius$/u.test(target)
}

export function classifyRadiusCommandInstall(input: {
  entry: RadiusCommandEntry
  installPath: string
  probe?: RadiusCommandProbe
  resolvedCommand?: string
  entryTargetIsRadiusOwned?: boolean
  target: string
}): RadiusCommandInstallStatus {
  if (input.entry.kind === 'symlink') {
    if (input.entry.target === input.target) {
      if (!input.probe || input.probe.kind === 'failed') {
        return {
          kind: 'damaged',
          installPath: input.installPath,
          target: input.target,
          linkTarget: input.entry.linkTarget,
          message: input.probe?.message ?? 'The installed Radius command could not be verified.',
        }
      }
      if (!input.resolvedCommand) {
        return {
          kind: 'not-on-path',
          installPath: input.installPath,
          target: input.target,
          linkTarget: input.entry.linkTarget,
          version: input.probe.version,
        }
      }
      if (resolve(input.resolvedCommand) !== resolve(input.installPath)) {
        return {
          kind: 'shadowed',
          installPath: input.installPath,
          target: input.target,
          linkTarget: input.entry.linkTarget,
          existingCommand: input.resolvedCommand,
          version: input.probe.version,
        }
      }
      return {
        kind: 'installed',
        installPath: input.installPath,
        target: input.target,
        linkTarget: input.entry.linkTarget,
        resolvedCommand: input.resolvedCommand,
        version: input.probe.version,
      }
    }
    if (input.entryTargetIsRadiusOwned ?? isRadiusOwnedCommandTarget(input.entry.target)) {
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
  return { kind: 'not-installed', installPath: input.installPath, target: input.target }
}
