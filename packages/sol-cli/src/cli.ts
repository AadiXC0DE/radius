import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { requestInstance, selectInstance, SolCliError, subscribeInstance } from './client.js'
import {
  SOL_AUTOMATION_PROTOCOL_MAX,
  SOL_AUTOMATION_PROTOCOL_MIN,
  type SolAutomationCommand,
  type SolAutomationHandshake,
} from './protocol.js'

declare const __SOL_CLI_VERSION__: string

const execFileAsync = promisify(execFile)

type Parsed = {
  command?: SolAutomationCommand
  follow: boolean
  instance?: string
  json: boolean
  jsonl: boolean
  launch: boolean
  printCliVersion: boolean
  timeoutMs: number
}

const CLI_VERSION = __SOL_CLI_VERSION__

function cliDistribution(): 'app' | 'npm' {
  return process.env.SOL_CLI_DISTRIBUTION === 'app' ? 'app' : 'npm'
}

function usage(): string {
  return `sol <resource> <verb> [subject] [options]

Resources: app, window, group, tab, events
Examples:
  sol group rename "$SOL_GROUP_ID" Inspector
  sol tab open http://localhost:5180 --right-of "$SOL_TAB_ID"
  sol tab focus tab_123
  sol events --follow --jsonl`
}

function parseSize(value: string): number {
  const normalized = value.endsWith('%') ? Number(value.slice(0, -1)) / 100 : Number(value)
  if (!Number.isFinite(normalized) || normalized <= 0 || normalized >= 1) {
    throw new SolCliError('INVALID_REQUEST', '--size must be between 0% and 100%')
  }
  return normalized
}

function parse(argv: string[]): Parsed {
  if (argv.length === 1 && (argv[0] === '--version' || argv[0] === '-v')) {
    return { follow: false, json: false, jsonl: false, launch: false, printCliVersion: true, timeoutMs: 10_000 }
  }
  if (argv.length === 0 || argv.includes('--help') || argv[0] === 'help') {
    return { follow: false, json: false, jsonl: false, launch: false, printCliVersion: false, timeoutMs: 10_000 }
  }
  if (argv[0] === 'version' || argv[0] === 'doctor') {
    return {
      command: { resource: 'app', verb: argv[0] },
      follow: false,
      json: argv.includes('--json'),
      jsonl: false,
      launch: false,
      printCliVersion: false,
      timeoutMs: 10_000,
    }
  }
  const resource = argv[0]
  if (!['app', 'window', 'group', 'tab', 'events'].includes(resource)) {
    throw new SolCliError('INVALID_REQUEST', `Unknown resource: ${resource}`)
  }
  const verb = resource === 'events' ? 'subscribe' : argv[1]
  if (!verb) throw new SolCliError('INVALID_REQUEST', `${resource} requires a verb`)
  const options: Record<string, unknown> = {}
  const values: string[] = []
  let instance: string | undefined
  let json = false
  let jsonl = false
  let launch = false
  let follow = false
  let timeoutMs = 10_000
  const args = resource === 'events' ? argv.slice(1) : argv.slice(2)
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    const next = () => {
      const value = args[index + 1]
      if (!value) throw new SolCliError('INVALID_REQUEST', `${arg} requires a value`)
      index += 1
      return value
    }
    switch (arg) {
      case '--json': json = true; break
      case '--jsonl': jsonl = true; break
      case '--id': options.idOnly = true; break
      case '--follow': follow = true; break
      case '--launch': launch = true; break
      case '--instance': instance = next(); break
      case '--timeout-ms': timeoutMs = Number(next()); break
      case '--window': options.windowId = next(); break
      case '--group': options.groupId = next(); break
      case '--if-workspace-revision': options.ifWorkspaceRevision = Number(next()); break
      case '--left-of': options.direction = 'left'; options.anchorTabId = next(); break
      case '--right-of': options.direction = 'right'; options.anchorTabId = next(); break
      case '--above':
        options.direction = 'up'
        options[verb === 'split' ? 'targetTabId' : 'anchorTabId'] = next()
        break
      case '--below':
        options.direction = 'down'
        options[verb === 'split' ? 'targetTabId' : 'anchorTabId'] = next()
        break
      case '--left': options.direction = 'left'; options.targetTabId = next(); break
      case '--right': options.direction = 'right'; options.targetTabId = next(); break
      case '--up': options.direction = 'up'; options.targetTabId = next(); break
      case '--down': options.direction = 'down'; options.targetTabId = next(); break
      case '--above-tab': options.direction = 'up'; options.targetTabId = next(); break
      case '--below-tab': options.direction = 'down'; options.targetTabId = next(); break
      case '--size': options.size = parseSize(next()); break
      case '--keep-anchor-active': options.keepAnchorActive = true; break
      case '--move-between-groups': options.moveBetweenGroups = true; break
      case '--load': options.waitForLoad = true; break
      case '--url': options.urlPattern = next(); break
      default:
        if (arg.startsWith('-')) throw new SolCliError('INVALID_REQUEST', `Unknown option: ${arg}`)
        values.push(arg)
    }
  }
  const commandResource = resource === 'events' ? 'app' : resource
  if (!options.windowId && process.env.SOL_WINDOW_ID) options.windowId = process.env.SOL_WINDOW_ID
  if (!options.groupId && resource === 'tab' && verb === 'open' && process.env.SOL_GROUP_ID) {
    options.groupId = process.env.SOL_GROUP_ID
  }
  options.timeoutMs = timeoutMs
  return {
    command: {
      resource: commandResource as SolAutomationCommand['resource'],
      verb,
      subject: values[0],
      values: values.slice(1),
      options,
    },
    follow,
    instance,
    json,
    jsonl,
    launch,
    printCliVersion: false,
    timeoutMs,
  }
}

function capabilityFor(command: SolAutomationCommand): string | null {
  if (command.resource === 'group') return `groups.${command.verb}`
  if (command.resource === 'tab') return command.verb === 'open' && command.options?.anchorTabId
    ? 'tabs.openAdjacent'
    : `tabs.${command.verb}`
  if (command.resource === 'window') return `windows.${command.verb}`
  return null
}

function mutation(command: SolAutomationCommand): boolean {
  return command.resource === 'group' ? command.verb === 'rename'
    : command.resource === 'tab' && ['open', 'navigate', 'focus', 'close', 'split', 'separate'].includes(command.verb)
}

function human(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((entry) => human(entry)).join('\n')
  if (!value || typeof value !== 'object') return String(value ?? '')
  const record = value as Record<string, unknown>
  if (typeof record.text === 'string') return record.text
  return Object.entries(record).map(([key, entry]) => `${key}: ${typeof entry === 'object' ? JSON.stringify(entry) : entry}`).join('\n')
}

async function launchSol(): Promise<void> {
  if (process.platform === 'darwin') {
    try {
      await execFileAsync('open', ['-a', 'Radius'])
    } catch {
      // Older desktop releases still use the previous bundle display name.
      await execFileAsync('open', ['-a', 'Sol'])
    }
    return
  }
  throw new SolCliError('SOL_NOT_RUNNING', 'Automatic launch is currently supported only on macOS')
}

async function main(): Promise<void> {
  const parsed = parse(process.argv.slice(2))
  if (parsed.printCliVersion) {
    process.stdout.write(`${CLI_VERSION}\n`)
    return
  }
  if (!parsed.command) {
    process.stdout.write(`${usage()}\n`)
    return
  }
  let instance
  try {
    instance = selectInstance(parsed.instance)
  } catch (error) {
    if (!parsed.launch) throw error
    await launchSol()
    const deadline = Date.now() + parsed.timeoutMs
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      try { instance = selectInstance(parsed.instance); break } catch { /* keep waiting */ }
    }
    if (!instance) throw new SolCliError('SOL_NOT_RUNNING', 'Radius did not become ready')
  }
  if (parsed.command.verb === 'subscribe') {
    await subscribeInstance(instance, parsed.command.options ?? {}, (event) => {
      process.stdout.write(`${JSON.stringify(event)}\n`)
    })
    return
  }
  const handshake = await requestInstance(instance, 'handshake', {
    client: 'sol-cli',
    clientVersion: CLI_VERSION,
    protocol: { min: SOL_AUTOMATION_PROTOCOL_MIN, max: SOL_AUTOMATION_PROTOCOL_MAX },
  }, parsed.timeoutMs) as SolAutomationHandshake
  const capability = capabilityFor(parsed.command)
  if (capability && handshake.capabilities[capability] === undefined) {
    throw new SolCliError('CAPABILITY_UNAVAILABLE', `The connected Radius app does not support ${capability}`)
  }
  const commandValue = await requestInstance(instance, 'command', { command: parsed.command }, parsed.timeoutMs)
  const value = parsed.command.resource === 'app' && parsed.command.verb === 'doctor'
    ? {
        ...(commandValue && typeof commandValue === 'object' ? commandValue as Record<string, unknown> : {}),
        cliVersion: CLI_VERSION,
        distribution: cliDistribution(),
        appVersion: handshake.appVersion,
        protocol: handshake.protocol,
        compatible: true,
      }
    : commandValue
  if (parsed.json || parsed.jsonl) {
    process.stdout.write(`${JSON.stringify(value, null, parsed.jsonl ? 0 : 2)}\n`)
    return
  }
  if (parsed.command.resource === 'tab' && parsed.command.verb === 'open' && value && typeof value === 'object') {
    const id = (value as Record<string, unknown>).id
    if (typeof id === 'string') process.stdout.write(`${id}\n`)
    return
  }
  if (mutation(parsed.command)) return
  if (value !== null && value !== undefined && value !== '') process.stdout.write(`${human(value)}\n`)
}

main().catch((error) => {
  const normalized = error instanceof SolCliError
    ? error
    : new SolCliError('INTERNAL_ERROR', error instanceof Error ? error.message : String(error))
  const wantsJson = process.argv.includes('--json') || process.argv.includes('--jsonl')
  process.stderr.write(`${wantsJson ? JSON.stringify({ error: { code: normalized.code, message: normalized.message, details: normalized.details } }) : `${normalized.code}: ${normalized.message}`}\n`)
  process.exitCode = normalized.code === 'INVALID_REQUEST' ? 2
    : normalized.code.endsWith('_NOT_FOUND') ? 3
      : normalized.code.includes('CONFLICT') ? 4
        : ['SOL_NOT_RUNNING', 'INSTANCE_AMBIGUOUS', 'AUTHENTICATION_FAILED', 'PROTOCOL_INCOMPATIBLE'].includes(normalized.code) ? 5
          : 1
})
