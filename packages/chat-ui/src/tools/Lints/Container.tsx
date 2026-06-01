import * as React from 'react'

import { LintsToolPresentation } from './Presentation'
import { getFileName } from '../../helpers/toolViewUtils'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

export const LintsTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming

  const result = payload && typeof payload === 'object' ? payload.result : undefined
  const success = result && typeof result === 'object' ? result.success : undefined
  const args = payload && typeof payload === 'object' ? payload.args : undefined

  const totalDiagnostics = success?.totalDiagnostics ?? 0
  const pathDisplay = React.useMemo(() => {
    const paths = (args && typeof args === 'object' ? args.paths : undefined) ?? []
    if (!paths || paths.length === 0) return 'workspace'
    if (paths.length === 1) return getFileName(paths[0])
    return `${paths.length} files`
  }, [args])

  const title = active ? 'Reading lints' : 'Read Lints'

  return (
    <LintsToolPresentation
      active={active}
      pathDisplay={pathDisplay}
      totalDiagnostics={totalDiagnostics}
      title={title}
      shimmerStyle={shimmerStyle}
    />
  )
}
