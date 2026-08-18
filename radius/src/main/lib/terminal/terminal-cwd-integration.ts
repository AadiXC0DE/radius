import { basename } from 'node:path'

const MAX_CWD_OSC_BUFFER_CHARS = 4_096
const MAX_COMMAND_OSC_BUFFER_CHARS = 512
const MAX_TITLE_OSC_BUFFER_CHARS = 1_024
const MAX_PROJECT_SCRIPT_OSC_BUFFER_CHARS = 1_024
const CWD_INTEGRATION_READY_PRINTF = "printf '\\033]777;radius-cwd-ready\\007'"
const OSC_ESCAPE = '\\x1b'
const OSC_BEL = '\\x07'
const OSC_TERMINATOR_PATTERN = new RegExp(`(?:${OSC_BEL}|${OSC_ESCAPE}\\\\)`)
const CWD_INTEGRATION_READY_PATTERN = new RegExp(`${OSC_ESCAPE}\\]777;radius-cwd-ready${OSC_TERMINATOR_PATTERN.source}`)
const CWD_OSC_PATTERN = new RegExp(`${OSC_ESCAPE}\\]7;([^${OSC_BEL}${OSC_ESCAPE}]*)(?:${OSC_BEL}|${OSC_ESCAPE}\\\\)`, 'g')
const COMMAND_OSC_PREFIX = '\x1b]777;radius-command:'
const COMMAND_OSC_PATTERN = new RegExp(
  `${OSC_ESCAPE}\\]777;radius-command:(start|end)(?:;([^${OSC_BEL}${OSC_ESCAPE}]*))?${OSC_TERMINATOR_PATTERN.source}`,
  'g',
)
const TITLE_OSC_PATTERN = new RegExp(
  `${OSC_ESCAPE}\\][02];([^${OSC_BEL}${OSC_ESCAPE}]*)${OSC_TERMINATOR_PATTERN.source}`,
  'g',
)
const PROJECT_SCRIPT_OSC_PREFIX = '\x1b]777;radius-project-script:'
const PROJECT_SCRIPT_OSC_PATTERN = new RegExp(
  `${OSC_ESCAPE}\\]777;radius-project-script:([a-zA-Z0-9-]+):(-?\\d+)${OSC_TERMINATOR_PATTERN.source}`,
  'g',
)

function shellCommand(lines: string[]): string {
  return `${lines.join('; ')}\r`
}

export function createCwdIntegrationCommand(shellCommandPath: string): string | null {
  const shellName = basename(shellCommandPath)
  if (shellName === 'zsh') {
    return shellCommand([
      '__radius_emit_cwd() { printf \'\\033]7;file://%s%s\\007\' "${HOST:-localhost}" "$PWD"; }',
      '__radius_emit_command_start() { local cmd="${3:-$1}"; cmd="${cmd%%[[:space:]]*}"; cmd="${cmd##*/}"; printf \'\\033]777;radius-command:start;%s\\007\' "${cmd//[^a-zA-Z0-9_.-]/}"; }',
      '__radius_emit_command_end() { printf \'\\033]777;radius-command:end\\007\'; __radius_emit_cwd; }',
      'autoload -Uz add-zsh-hook 2>/dev/null',
      'add-zsh-hook preexec __radius_emit_command_start 2>/dev/null || {',
      '  case " ${preexec_functions[*]} " in *" __radius_emit_command_start "*) ;; *) preexec_functions+=(__radius_emit_command_start);; esac',
      '}',
      'add-zsh-hook precmd __radius_emit_command_end 2>/dev/null || {',
      '  case " ${precmd_functions[*]} " in *" __radius_emit_command_end "*) ;; *) precmd_functions+=(__radius_emit_command_end);; esac',
      '}',
      '__radius_emit_command_end',
      CWD_INTEGRATION_READY_PRINTF,
    ])
  }
  if (shellName === 'bash') {
    return shellCommand([
      '__radius_emit_cwd() { printf \'\\033]7;file://%s%s\\007\' "${HOSTNAME:-localhost}" "$PWD"; }',
      '__radius_emit_command_start() { case "$BASH_COMMAND" in __radius_emit_command_start*|__radius_emit_command_end*|__radius_emit_cwd*|printf*radius-cwd-ready*) return;; esac; if [ "${__radius_command_running:-0}" != "1" ]; then __radius_command_running=1; local cmd="${BASH_COMMAND%%[[:space:]]*}"; cmd="${cmd##*/}"; printf \'\\033]777;radius-command:start;%s\\007\' "${cmd//[^a-zA-Z0-9_.-]/}"; fi; }',
      '__radius_emit_command_end() { __radius_command_running=0; printf \'\\033]777;radius-command:end\\007\'; __radius_emit_cwd; }',
      'case ";${PROMPT_COMMAND:-};" in *";__radius_emit_command_end;"*) ;; *) PROMPT_COMMAND="${PROMPT_COMMAND:+$PROMPT_COMMAND;}__radius_emit_command_end";; esac',
      "trap '__radius_emit_command_start' DEBUG",
      '__radius_emit_command_end',
      CWD_INTEGRATION_READY_PRINTF,
    ])
  }
  if (shellName === 'fish') {
    return shellCommand([
      'function __radius_emit_cwd; printf \'\\033]7;file://%s%s\\007\' (hostname) "$PWD"; end',
      'function __radius_emit_command_start --on-event fish_preexec; set -l cmd (string match -r \'^\\S+\' -- "$argv[1]"); set cmd (string replace -r \'^.*/\' \'\' -- "$cmd"); printf \'\\033]777;radius-command:start;%s\\007\' (string replace -ra \'[^a-zA-Z0-9_.-]\' \'\' -- "$cmd"); end',
      'function __radius_emit_command_end --on-event fish_prompt; printf \'\\033]777;radius-command:end\\007\'; __radius_emit_cwd; end',
      '__radius_emit_command_end',
      CWD_INTEGRATION_READY_PRINTF,
    ])
  }
  return null
}

export class TerminalStartupIntegrationOutputFilter {
  private isFiltering = false

  start(): void {
    this.isFiltering = true
  }

  removeSetupOutput(data: string): string {
    if (!this.isFiltering) return data

    const readyMatch = CWD_INTEGRATION_READY_PATTERN.exec(data)
    if (!readyMatch) return ''

    this.isFiltering = false
    return data.slice(readyMatch.index + readyMatch[0].length)
  }
}

export class TerminalCwdOscTracker {
  private buffer = ''

  consume(data: string, onCwd: (cwd: string) => void): void {
    const input = `${this.buffer}${data}`
    CWD_OSC_PATTERN.lastIndex = 0
    let lastMatchEnd = 0
    let match: RegExpExecArray | null

    while ((match = CWD_OSC_PATTERN.exec(input))) {
      lastMatchEnd = CWD_OSC_PATTERN.lastIndex
      const cwd = cwdFromOscPayload(match[1])
      if (cwd) onCwd(cwd)
    }

    const lastStart = input.lastIndexOf('\x1b]7;')
    if (lastStart >= lastMatchEnd && !OSC_TERMINATOR_PATTERN.test(input.slice(lastStart))) {
      this.buffer = input.slice(lastStart, lastStart + MAX_CWD_OSC_BUFFER_CHARS)
    } else {
      this.buffer = ''
    }
  }
}

export class TerminalCommandOscTracker {
  private buffer = ''

  consume(data: string, onCommandRunning: (running: boolean, commandName: string | null) => void): string {
    const input = `${this.buffer}${data}`
    this.buffer = ''
    COMMAND_OSC_PATTERN.lastIndex = 0

    let visibleData = ''
    let lastMatchEnd = 0
    let match: RegExpExecArray | null

    while ((match = COMMAND_OSC_PATTERN.exec(input))) {
      visibleData += input.slice(lastMatchEnd, match.index)
      lastMatchEnd = COMMAND_OSC_PATTERN.lastIndex
      const running = match[1] === 'start'
      onCommandRunning(running, running ? match[2]?.trim() || null : null)
    }

    visibleData += input.slice(lastMatchEnd)

    const partialStart = visibleData.lastIndexOf(COMMAND_OSC_PREFIX)
    if (partialStart >= 0 && !OSC_TERMINATOR_PATTERN.test(visibleData.slice(partialStart))) {
      this.buffer = visibleData.slice(partialStart, partialStart + MAX_COMMAND_OSC_BUFFER_CHARS)
      visibleData = visibleData.slice(0, partialStart)
    }

    return visibleData
  }
}

export class TerminalTitleOscTracker {
  private buffer = ''

  consume(data: string, onTitle: (title: string) => void): void {
    const input = `${this.buffer}${data}`
    TITLE_OSC_PATTERN.lastIndex = 0
    let lastMatchEnd = 0
    let match: RegExpExecArray | null

    while ((match = TITLE_OSC_PATTERN.exec(input))) {
      lastMatchEnd = TITLE_OSC_PATTERN.lastIndex
      onTitle(match[1])
    }

    const lastStart = Math.max(input.lastIndexOf('\x1b]0;'), input.lastIndexOf('\x1b]2;'))
    if (lastStart >= lastMatchEnd && !OSC_TERMINATOR_PATTERN.test(input.slice(lastStart))) {
      this.buffer = input.slice(lastStart, lastStart + MAX_TITLE_OSC_BUFFER_CHARS)
    } else {
      this.buffer = ''
    }
  }
}

export class TerminalProjectScriptOscTracker {
  private buffer = ''

  consume(data: string, onComplete: (commandId: string, exitCode: number) => void): string {
    const input = `${this.buffer}${data}`
    this.buffer = ''
    PROJECT_SCRIPT_OSC_PATTERN.lastIndex = 0

    let visibleData = ''
    let lastMatchEnd = 0
    let match: RegExpExecArray | null
    while ((match = PROJECT_SCRIPT_OSC_PATTERN.exec(input))) {
      visibleData += input.slice(lastMatchEnd, match.index)
      lastMatchEnd = PROJECT_SCRIPT_OSC_PATTERN.lastIndex
      onComplete(match[1], Number.parseInt(match[2], 10))
    }
    visibleData += input.slice(lastMatchEnd)

    const partialStart = visibleData.lastIndexOf(PROJECT_SCRIPT_OSC_PREFIX)
    if (partialStart >= 0 && !OSC_TERMINATOR_PATTERN.test(visibleData.slice(partialStart))) {
      this.buffer = visibleData.slice(
        partialStart,
        partialStart + MAX_PROJECT_SCRIPT_OSC_BUFFER_CHARS,
      )
      visibleData = visibleData.slice(0, partialStart)
    }
    return visibleData
  }
}

function cwdFromOscPayload(payload: string): string | null {
  if (!payload.startsWith('file://')) return null
  const withoutScheme = payload.slice('file://'.length)
  const pathStart = withoutScheme.indexOf('/')
  if (pathStart < 0) return null

  const rawPath = withoutScheme.slice(pathStart)
  try {
    return decodeURIComponent(rawPath)
  } catch {
    return rawPath
  }
}
