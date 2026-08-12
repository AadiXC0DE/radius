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
  if (window.__browserShellBenchmarkProfilerEnabled !== true) return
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
  return (
    <React.Profiler id={id} onRender={handleBrowserFrameProfilerRender}>
      {children}
    </React.Profiler>
  )
}
