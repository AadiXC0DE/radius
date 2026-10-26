export function createSentryBuildEnvironment(
  env?: NodeJS.ProcessEnv,
  options?: { trustDirectory?: string },
): NodeJS.ProcessEnv

export function initializeSentryBuildTrust(): void
