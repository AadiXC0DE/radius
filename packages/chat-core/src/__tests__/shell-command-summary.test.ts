import { describe, expect, it } from 'vitest'

import {
  fileFromShellReadCommand,
  isShellSedCommand,
  meaningfulToolLabel,
  searchQueryFromShellCommand,
  shellArgCommand,
  shellArgPath,
  shellCommandKind,
  summarizeShellCommand,
} from '../agent/shell-command-summary'

describe('shell command summary helpers', () => {
  it('keeps sed line-selection commands in the terminal command lane', () => {
    const command = "nl -ba packages/chat-ui/src/agent-items/SharedInterleavedExploreView.tsx | sed -n '1,120p'"

    expect(isShellSedCommand(command)).toBe(true)
    expect(shellCommandKind(command)).toBe('command')
    expect(fileFromShellReadCommand(command)).toBe('')
    expect(summarizeShellCommand(command)).toMatch(/^Running nl -ba .*SharedInterleavedExploreView/)
  })

  it('still treats numbered file reads without sed as reads', () => {
    const command = 'nl -ba packages/chat-ui/src/agent-items/SharedInterleavedExploreView.tsx'

    expect(isShellSedCommand(command)).toBe(false)
    expect(shellCommandKind(command)).toBe('read')
    expect(fileFromShellReadCommand(command)).toBe('packages/chat-ui/src/agent-items/SharedInterleavedExploreView.tsx')
    expect(summarizeShellCommand(command)).toBe('Reading SharedInterleavedExploreView.tsx')
  })

  it('extracts common command args and path args from tool payloads', () => {
    expect(shellArgCommand({ command: 'pnpm test' })).toBe('pnpm test')
    expect(shellArgCommand({ cmd: 'npm run build' })).toBe('npm run build')
    expect(shellArgPath({ filename: 'src/app.ts' })).toBe('src/app.ts')
    expect(shellArgPath({ target_file: 'src/page.tsx' })).toBe('src/page.tsx')
  })

  it('keeps generic labels out of rendered detail copy', () => {
    expect(meaningfulToolLabel('Running command')).toBe('')
    expect(meaningfulToolLabel('Reading package.json')).toBe('Reading package.json')
  })

  it('extracts search query copy from quoted shell searches', () => {
    expect(shellCommandKind("rg \"context automatically\" packages/chat-ui")).toBe('search')
    expect(searchQueryFromShellCommand("rg \"context automatically\" packages/chat-ui")).toBe('context automatically')
    expect(summarizeShellCommand("rg \"context automatically\" packages/chat-ui")).toBe('Searching for context automatically')
  })
})
