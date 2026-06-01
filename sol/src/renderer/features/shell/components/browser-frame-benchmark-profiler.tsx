import * as React from 'react'

import { recordBenchmarkSample } from '@renderer/features/tabs/lib/benchmark-diagnostics'

const handleBrowserFrameProfilerRender: React.ProfilerOnRenderCallback = (
  id,
  phase,
  actualDuration,
  baseDuration,
  startTime,
  commitTime,
) => {
  recordBenchmarkSample(`reactProfiler.BrowserFrame.${id}.${phase}`, actualDuration, {
    baseDuration,
    startTime,
    commitTime,
  })
}

export function BrowserFrameBenchmarkProfiler({
  children,
  id,
}: {
  children: React.ReactNode
  id: string
}) {
  if (window.__browserShellBenchmarkProfilerEnabled !== true) return <>{children}</>
  return (
    <React.Profiler id={id} onRender={handleBrowserFrameProfilerRender}>
      {children}
    </React.Profiler>
  )
}
