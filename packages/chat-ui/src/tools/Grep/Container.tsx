import * as React from 'react'

import { ExpandableResultListView } from '../../ExpandableResultListView'
import { getLanguageIconData } from '../../agent-items/languageIcon'
import type { ToolItem } from '@inspector/chat-core'
import { getDirectoryPath, getFileName } from '../helpers'
import { useToolHostContext } from '../ToolHostContext'

export const GrepTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming
  const args = payload?.args
  const result = payload?.result
  const success = result?.success

  const pattern = args?.pattern ?? ''
  const path = args?.path ?? ''
  const flags: string[] = []
  if (args?.caseInsensitive) flags.push('i')
  if (args?.multiline) flags.push('m')

  const matches = React.useMemo(() => {
    if (!success?.workspaceResults) return []
    const aggregated: Array<{ file: string; matchCount: number }> = []
    for (const workspace of Object.keys(success.workspaceResults)) {
      const content = success.workspaceResults[workspace]
      if (content?.content?.matches) {
        for (const match of content.content.matches) {
          const matchCount = (match.matches ?? []).filter((line: any) => !line.isContextLine).length
          aggregated.push({ file: match.file, matchCount })
        }
      } else if (content?.files?.files) {
        for (const file of content.files.files) {
          aggregated.push({ file, matchCount: 0 })
        }
      }
    }
    return aggregated
  }, [success])

  const title = active ? 'Grepping' : 'Grepped'

  return (
    <ExpandableResultListView
      active={active}
      shimmerStyle={shimmerStyle}
      activeLabel={
        <>
          <span className="text-neutral-500 dark:text-neutral-400">{title}</span>
          {pattern ? <span className="text-neutral-400 dark:text-neutral-500"> {pattern}</span> : null}
          {path ? <span className="text-neutral-400 dark:text-neutral-500"> {path}</span> : null}
          {flags.length > 0 ? (
            <span className="text-neutral-400 dark:text-neutral-500"> [{flags.join('')}]</span>
          ) : null}
        </>
      }
      errorLabel={
        <>
          <span className="text-neutral-500 dark:text-neutral-400">Grep failed</span>
          {pattern ? <span className="text-neutral-400 dark:text-neutral-500"> {pattern}</span> : null}
        </>
      }
      emptyLabel={
        <>
          <span className="text-neutral-500 dark:text-neutral-400">{title}</span>
          {pattern ? <span className="text-neutral-400 dark:text-neutral-500"> {pattern}</span> : null}
        </>
      }
      summaryLabel={
        <>
          <span className="text-neutral-500 dark:text-neutral-400">{title}</span>
          {pattern ? <span className="text-neutral-400 dark:text-neutral-500">{pattern}</span> : null}
        </>
      }
      items={matches.map((match, idx) => {
        const fileName = getFileName(match.file)
        const dirPath = getDirectoryPath(match.file)
        const iconData = getLanguageIconData(match.file)
        const IconComponent = iconData.component
        return {
          key: `${match.file}-${idx}`,
          leading: (
            <span className={iconData.colorClass}>
              {IconComponent ? <IconComponent size="1em" className="inline-block" /> : iconData.fallback}
            </span>
          ),
          primary: fileName,
          secondary: dirPath ?? undefined,
          trailing: match.matchCount > 0 ? (
            <span className="rounded bg-neutral-200 px-1.5 py-0.5 text-[9px] font-medium text-neutral-700 dark:bg-neutral-700 dark:text-neutral-200">
              {match.matchCount}
            </span>
          ) : undefined,
        }
      })}
    />
  )
}
