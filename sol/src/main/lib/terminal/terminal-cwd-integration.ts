import { basename } from 'node:path'

const MAX_CWD_OSC_BUFFER_CHARS = 4_096
const CWD_INTEGRATION_READY_PRINTF = "printf '\\033]777;sol-cwd-ready\\007'"
const OSC_ESCAPE = '\\x1b'
const OSC_BEL = '\\x07'
const OSC_TERMINATOR_PATTERN = new RegExp(`(?:${OSC_BEL}|${OSC_ESCAPE}\\\\)`)
const CWD_INTEGRATION_READY_PATTERN = new RegExp(`${OSC_ESCAPE}\\]777;sol-cwd-ready${OSC_TERMINATOR_PATTERN.source}`)
const CWD_OSC_PATTERN = new RegExp(`${OSC_ESCAPE}\\]7;([^${OSC_BEL}${OSC_ESCAPE}]*)(?:${OSC_BEL}|${OSC_ESCAPE}\\\\)`, 'g')

function shellCommand(lines: string[]): string {
  return `${lines.join('; ')}\r`
}

export function createCwdIntegrationCommand(shellCommandPath: string): string | null {
  const shellName = basename(shellCommandPath)
  if (shellName === 'zsh') {
    return shellCommand([
      '__sol_emit_cwd() { printf \'\\033]7;file://%s%s\\007\' "${HOST:-localhost}" "$PWD"; }',
      'autoload -Uz add-zsh-hook 2>/dev/null',
      'add-zsh-hook precmd __sol_emit_cwd 2>/dev/null || {',
      '  case " ${precmd_functions[*]} " in *" __sol_emit_cwd "*) ;; *) precmd_functions+=(__sol_emit_cwd);; esac',
      '}',
      '__sol_emit_cwd',
      CWD_INTEGRATION_READY_PRINTF,
    ])
  }
  if (shellName === 'bash') {
    return shellCommand([
      '__sol_emit_cwd() { printf \'\\033]7;file://%s%s\\007\' "${HOSTNAME:-localhost}" "$PWD"; }',
      'case ";${PROMPT_COMMAND:-};" in *";__sol_emit_cwd;"*) ;; *) PROMPT_COMMAND="__sol_emit_cwd${PROMPT_COMMAND:+;$PROMPT_COMMAND}";; esac',
      '__sol_emit_cwd',
      CWD_INTEGRATION_READY_PRINTF,
    ])
  }
  if (shellName === 'fish') {
    return shellCommand([
      'function __sol_emit_cwd --on-event fish_prompt; printf \'\\033]7;file://%s%s\\007\' (hostname) "$PWD"; end',
      '__sol_emit_cwd',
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
