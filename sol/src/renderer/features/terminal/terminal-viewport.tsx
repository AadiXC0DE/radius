import type { TerminalTab } from './terminal-types'

interface TerminalViewportProps {
  activeInstanceId: string
  getTerminalContainerRef: (instanceId: string) => (container: HTMLDivElement | null) => void
  projectPath?: string | null
  tabs: readonly TerminalTab[]
}

export function TerminalViewport({
  activeInstanceId,
  getTerminalContainerRef,
  projectPath,
  tabs,
}: TerminalViewportProps) {
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden bg-white px-3 py-2">
      {!projectPath ? (
        <div className="flex h-full items-center justify-center text-[12px] text-neutral-400">
          Attach a project to use the terminal.
        </div>
      ) : null}
      {tabs.map((tab) => (
        <div
          key={tab.instanceId}
          ref={getTerminalContainerRef(tab.instanceId)}
          className={`absolute inset-0 px-3 py-2 ${projectPath ? '' : 'hidden'} ${
            tab.instanceId === activeInstanceId
              ? 'pointer-events-auto visible'
              : 'pointer-events-none invisible'
          } [&_.xterm]:h-full [&_.xterm]:bg-white [&_.xterm-screen]:!bg-white [&_.xterm-viewport]:!overflow-y-auto [&_.xterm-viewport]:!bg-white`}
        />
      ))}
    </div>
  )
}
