import * as React from 'react'
import { Folder } from 'lucide-react'

import { ToolDisclosureView } from '../../ToolDisclosureView'
import { getLanguageIconData } from '../../agent-items/languageIcon'
import type { ToolItem } from '@inspector/chat-core'
import { getDirectoryName } from '../helpers'
import { useToolHostContext } from '../ToolHostContext'

function extractInnerCommand(command: string): string {
  const shellWrapperMatch = command.match(/(?:\/bin\/(?:zsh|bash|sh)|zsh|bash|sh)\s+(?:-[a-z]+\s+)*['"]?(.+?)['"]?$/)
  if (shellWrapperMatch) return shellWrapperMatch[1].trim()
  return command.trim()
}

function filterSandboxNoise(output: string): string {
  if (!output) return output
  const noisePatterns = [
    /^.*brew\.sh:.*cannot create temp file for here document.*$/gm,
    /^.*shellenv\.sh:.*\/bin\/ps: Operation not permitted.*$/gm,
    /^.*Operation not permitted.*$/gm,
  ]
  let filtered = output
  for (const pattern of noisePatterns) {
    filtered = filtered.replace(pattern, '')
  }
  return filtered.replace(/\n{3,}/g, '\n\n').trim()
}

function extractPathFromCommand(command: string, cwd?: string): string {
  const inner = extractInnerCommand(command)
  if (/^\s*pwd\s*$/.test(inner)) return cwd ?? '.'
  const lsMatch = inner.match(/\bls\s+(?:-[a-zA-Z]+\s+)*(.+)$/)
  if (lsMatch) return lsMatch[1].trim()
  const treeMatch = inner.match(/\btree\s+(?:-[a-zA-Z]+\s+)*(.+)$/)
  if (treeMatch) return treeMatch[1].trim()
  return cwd ?? '.'
}

interface FileEntry {
  name: string
  isDirectory: boolean
}

function parseLsOutput(output: string): FileEntry[] {
  if (!output) return []
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((name) => {
      const isDirectory =
        name.endsWith('/') ||
        (!name.includes('.') && !name.startsWith('.')) ||
        ['node_modules', 'src', 'lib', 'dist', 'build', 'public', 'assets', 'components', 'pages', 'app', 'api', 'utils', 'hooks', 'styles', 'tests', '__tests__', 'spec', 'docs', 'config', 'scripts', 'bin', 'vendor', 'packages'].includes(name.toLowerCase())
      return {
        name: name.replace(/\/$/, ''),
        isDirectory,
      }
    })
}

const FileList: React.FC<{ files: FileEntry[] }> = ({ files }) => {
  return (
    <div className="whitespace-pre">
      {files.map((file, index) => {
        if (file.isDirectory) {
          return (
            <div key={`${file.name}-${index}`} className="flex items-center">
              <span className="shrink-0 text-neutral-400 dark:text-neutral-500">
                <Folder size="0.875em" className="inline-block" />
              </span>
              <span className="ml-1">{file.name}</span>
            </div>
          )
        }

        const iconData = getLanguageIconData(file.name)
        const IconComponent = iconData.component

        return (
          <div key={`${file.name}-${index}`} className="flex items-center">
            <span className={`${iconData.colorClass} shrink-0`}>
              {IconComponent ? (
                <IconComponent size="0.875em" className="inline-block" />
              ) : (
                iconData.fallback
              )}
            </span>
            <span className="ml-1">{file.name}</span>
          </div>
        )
      })}
    </div>
  )
}

export const CodexLsTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming

  const args = payload?.args ?? {}
  const result = payload?.result?.success ?? {}
  const streamingOutput = payload?.streamingOutput ?? ''

  const command = result?.command ?? args?.command ?? ''
  const cwd = args?.cwd ?? ''

  // Completion can restore an early prefix omitted from output deltas.
  const rawOutput = active ? streamingOutput : (result?.stdout ?? streamingOutput)
  const output = filterSandboxNoise(rawOutput)
  const path = extractPathFromCommand(command, cwd)
  const directoryName = getDirectoryName(path)

  const files = parseLsOutput(output)
  const totalFiles = files.length

  const inner = extractInnerCommand(command)
  const isPwd = /^\s*pwd\s*$/.test(inner)
  const isFind = /\bfind\b/.test(inner)

  const activeVerb = isPwd ? 'Getting' : isFind ? 'Finding' : 'Listing'
  const completedVerb = isPwd ? 'Got' : isFind ? 'Found' : 'Listed'

  if (isPwd) {
    return (
      <div className="flex items-center gap-1.5 text-xs whitespace-nowrap overflow-hidden text-neutral-600 dark:text-neutral-300">
        {active ? (
          <span style={shimmerStyle}>
            <span className="text-neutral-500 dark:text-neutral-400">{activeVerb}</span>
            <span className="text-neutral-400 dark:text-neutral-500"> working directory</span>
          </span>
        ) : (
          <>
            <span className="text-neutral-500 dark:text-neutral-400 shrink-0">{completedVerb}</span>
            <span className="text-neutral-400 dark:text-neutral-500 truncate">{output || directoryName}</span>
          </>
        )}
      </div>
    )
  }

  return (
    <ToolDisclosureView
      active={active}
      activeLabel={
        <>
          <span className="text-neutral-500 dark:text-neutral-400">{activeVerb}</span>
          <span className="text-neutral-400 dark:text-neutral-500"> {directoryName}</span>
        </>
      }
      summaryLabel={
        <>
          <span className="text-neutral-500 dark:text-neutral-400">{completedVerb}</span>
          <span className="text-neutral-400 dark:text-neutral-500">
            {totalFiles} {totalFiles === 1 ? 'file' : 'files'} in {directoryName}
          </span>
        </>
      }
      details={
        files.length > 0 ? (
          <FileList files={files} />
        ) : (
          <span className="text-neutral-400">(empty directory)</span>
        )
      }
      detailsClassName="mt-1.5 ml-4 max-h-64 overflow-auto text-xs text-neutral-800 dark:text-neutral-100"
      shimmerStyle={shimmerStyle}
    />
  )
}
