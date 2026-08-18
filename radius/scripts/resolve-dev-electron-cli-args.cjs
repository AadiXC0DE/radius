#!/usr/bin/env node

const DISABLED_VALUES = new Set(['0', 'false', 'no', 'off'])
const MOCK_KEYCHAIN_SWITCH = '--use-mock-keychain'

function exitWithError(message) {
  if (require.main === module) {
    console.error(message)
    process.exit(1)
  }
  throw new Error(message)
}

function readExistingArgs(env = process.env) {
  const raw = env.ELECTRON_CLI_ARGS?.trim()
  if (!raw) return []

  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    exitWithError(`ELECTRON_CLI_ARGS must be a JSON array: ${error.message}`)
  }

  if (!Array.isArray(parsed) || parsed.some((value) => typeof value !== 'string')) {
    exitWithError('ELECTRON_CLI_ARGS must be a JSON array of strings')
  }

  return parsed
}

function resolveDevElectronCliArgs(env = process.env, platform = process.platform) {
  const args = readExistingArgs(env)
  const mockKeychainDisabled = DISABLED_VALUES.has(
    env.RADIUS_DEV_USE_MOCK_KEYCHAIN?.trim().toLowerCase() ?? '',
  )

  if (
    platform === 'darwin'
    && !mockKeychainDisabled
    && !args.some((arg) => arg === MOCK_KEYCHAIN_SWITCH || arg.startsWith(`${MOCK_KEYCHAIN_SWITCH}=`))
  ) {
    args.push(MOCK_KEYCHAIN_SWITCH)
  }

  return args
}

if (require.main === module) {
  process.stdout.write(JSON.stringify(resolveDevElectronCliArgs()))
}

module.exports = {
  resolveDevElectronCliArgs,
}
