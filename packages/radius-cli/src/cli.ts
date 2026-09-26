import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

import { requestInstance, selectInstance, RadiusCliError, subscribeInstance } from './client.js'
import {
  RADIUS_AUTOMATION_PROTOCOL_MAX,
  RADIUS_AUTOMATION_PROTOCOL_MIN,
  type RadiusAutomationCommand,
  type RadiusAutomationHandshake,
} from './protocol.js'

declare const __RADIUS_CLI_VERSION__: string

const execFileAsync = promisify(execFile)

type Parsed = {
  command?: RadiusAutomationCommand
  instance?: string
  json: boolean
  jsonl: boolean
  launch: boolean
  printCliVersion: boolean
  timeoutMs: number
}

const CLI_VERSION = __RADIUS_CLI_VERSION__

function cliDistribution(): 'app' | 'npm' {
  return process.env.RADIUS_CLI_DISTRIBUTION === 'app' ? 'app' : 'npm'
}

function usage(): string {
  return `radius <resource> <verb> [subject] [options]

Resources: app, window, group, tab, events
Examples:
  radius group create "Research" --tab "$RADIUS_TAB_ID"
  radius group rename "$RADIUS_GROUP_ID" Inspector
  radius tab open https://example.com --group "$RADIUS_GROUP_ID" --background
  radius tab open radius://chat/ --project-path "$RADIUS_WORKSPACE_PATH"
  radius tab open radius://diffs --project-path "$RADIUS_WORKSPACE_PATH" --right-of "$RADIUS_TAB_ID"
  radius tab open http://localhost:5180 --right-of "$RADIUS_TAB_ID"
  radius tab focus tab_123
  radius events --window "$RADIUS_WINDOW_ID" --group "$RADIUS_GROUP_ID"`
}

function parseSize(value: string): number {
  const normalized = value.endsWith('%') ? Number(value.slice(0, -1)) / 100 : Number(value)
  if (!Number.isFinite(normalized) || normalized <= 0 || normalized >= 1) {
    throw new RadiusCliError('INVALID_REQUEST', '--size must be between 0% and 100%')
  }
  return normalized
}

function parse(argv: string[]): Parsed {
  if (argv.length === 1 && (argv[0] === '--version' || argv[0] === '-v')) {
    return { json: false, jsonl: false, launch: false, printCliVersion: true, timeoutMs: 10_000 }
  }
  if (argv.length === 0 || argv.includes('--help') || argv[0] === 'help') {
    return { json: false, jsonl: false, launch: false, printCliVersion: false, timeoutMs: 10_000 }
  }
  if (argv[0] === 'version' || argv[0] === 'doctor') {
    return {
      command: { resource: 'app', verb: argv[0] },
      json: argv.includes('--json'),
      jsonl: false,
      launch: false,
      printCliVersion: false,
      timeoutMs: 10_000,
    }
  }
  const resource = argv[0]
  if (!['app', 'window', 'group', 'tab', 'events'].includes(resource)) {
    throw new RadiusCliError('INVALID_REQUEST', `Unknown resource: ${resource}`)
  }
  const verb = resource === 'events' ? 'subscribe' : argv[1]
  if (!verb) throw new RadiusCliError('INVALID_REQUEST', `${resource} requires a verb`)
  const options: Record<string, unknown> = {}
  const values: string[] = []
  let instance: string | undefined
  let json = false
  let jsonl = false
  let launch = false
  let timeoutMs = 10_000
  const args = resource === 'events' ? argv.slice(1) : argv.slice(2)
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    const next = () => {
      const value = args[index + 1]
      if (!value) throw new RadiusCliError('INVALID_REQUEST', `${arg} requires a value`)
      index += 1
      return value
    }
    switch (arg) {
      case '--json':
        if (resource !== 'events') json = true
        break
      case '--jsonl':
        if (resource !== 'events') jsonl = true
        break
      case '--id': options.idOnly = true; break
      case '--follow': break
      case '--launch': launch = true; break
      case '--instance': instance = next(); break
      case '--timeout-ms': timeoutMs = Number(next()); break
      case '--window': options.windowId = next(); break
      case '--group': options.groupId = next(); break
      case '--tab': options.tabId = next(); break
      case '--project-path': options.projectPath = resolve(next()); break
      case '--background': options.background = true; break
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
        if (arg.startsWith('-')) throw new RadiusCliError('INVALID_REQUEST', `Unknown option: ${arg}`)
        values.push(arg)
    }
  }
  const commandResource = resource === 'events' ? 'app' : resource
  if (resource !== 'events' && !options.windowId && process.env.RADIUS_WINDOW_ID) {
    options.windowId = process.env.RADIUS_WINDOW_ID
  }
  if (
    !options.groupId &&
    resource === 'tab' &&
    verb === 'open' &&
    process.env.RADIUS_GROUP_ID &&
    !(typeof options.projectPath === 'string' && isRadiusChatUrl(values[0]))
  ) {
    options.groupId = process.env.RADIUS_GROUP_ID
  }
  if (resource !== 'events') options.timeoutMs = timeoutMs
  return {
    command: {
      resource: commandResource as RadiusAutomationCommand['resource'],
      verb,
      subject: values[0],
      values: values.slice(1),
      options,
    },
    instance,
    json,
    jsonl,
    launch,
    printCliVersion: false,
    timeoutMs,
  }
}

function capabilityFor(command: RadiusAutomationCommand): string | null {
  if (command.resource === 'group') return `groups.${command.verb}`
  if (
    command.resource === 'tab' &&
    command.verb === 'open' &&
    typeof command.options?.projectPath === 'string' &&
    isRadiusChatUrl(command.subject)
  ) {
    return 'tabs.openProjectChat'
  }
  if (command.resource === 'tab') return command.verb === 'open' && command.options?.anchorTabId
    ? 'tabs.openAdjacent'
    : `tabs.${command.verb}`
  if (command.resource === 'window') return `windows.${command.verb}`
  return null
}

function isRadiusChatUrl(value: string | undefined): boolean {
  if (!value) return false
  try {
    const url = new URL(value)
    return url.protocol === 'radius:' && url.hostname === 'chat'
  } catch {
    return false
  }
}

function mutation(command: RadiusAutomationCommand): boolean {
  return command.resource === 'group' ? ['create', 'rename'].includes(command.verb)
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

async function launchRadius(): Promise<void> {
  if (process.platform === 'darwin') {
    await execFileAsync('open', ['-a', 'Radius'])
    return
  }
  throw new RadiusCliError('RADIUS_NOT_RUNNING', 'Automatic launch is currently supported only on macOS')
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
    await launchRadius()
    const deadline = Date.now() + parsed.timeoutMs
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      try { instance = selectInstance(parsed.instance); break } catch { /* keep waiting */ }
    }
    if (!instance) throw new RadiusCliError('RADIUS_NOT_RUNNING', 'Radius did not become ready')
  }
  const handshake = await requestInstance(instance, 'handshake', {
    client: 'radius-cli',
    clientVersion: CLI_VERSION,
    protocol: { min: RADIUS_AUTOMATION_PROTOCOL_MIN, max: RADIUS_AUTOMATION_PROTOCOL_MAX },
  }, parsed.timeoutMs) as RadiusAutomationHandshake
  if (parsed.command.verb === 'subscribe') {
    await subscribeInstance(instance, parsed.command.options ?? {}, (event) => {
      process.stdout.write(`${JSON.stringify(event)}\n`)
    })
    return
  }
  const capability = capabilityFor(parsed.command)
  if (capability && handshake.capabilities[capability] === undefined) {
    throw new RadiusCliError('CAPABILITY_UNAVAILABLE', `The connected Radius app does not support ${capability}`)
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
  if (parsed.command.resource === 'group' && parsed.command.verb === 'create' && value && typeof value === 'object') {
    const id = (value as Record<string, unknown>).id
    if (typeof id === 'string') process.stdout.write(`${id}\n`)
    return
  }
  if (mutation(parsed.command)) return
  if (value !== null && value !== undefined && value !== '') process.stdout.write(`${human(value)}\n`)
}

main().catch((error) => {
  const normalized = error instanceof RadiusCliError
    ? error
    : new RadiusCliError('INTERNAL_ERROR', error instanceof Error ? error.message : String(error))
  const wantsJson = process.argv[2] !== 'events' &&
    (process.argv.includes('--json') || process.argv.includes('--jsonl'))
  process.stderr.write(`${wantsJson ? JSON.stringify({ error: { code: normalized.code, message: normalized.message, details: normalized.details } }) : `${normalized.code}: ${normalized.message}`}\n`)
  process.exitCode = normalized.code === 'INVALID_REQUEST' ? 2
    : normalized.code.endsWith('_NOT_FOUND') ? 3
      : normalized.code.includes('CONFLICT') ? 4
        : ['RADIUS_NOT_RUNNING', 'INSTANCE_AMBIGUOUS', 'AUTHENTICATION_FAILED', 'PROTOCOL_INCOMPATIBLE'].includes(normalized.code) ? 5
          : 1
})
