import type { TerminalTab } from './terminal-types'

interface TerminalViewportProps {
  activeInstanceId: string
  canStartTerminal: boolean
  getTerminalContainerRef: (instanceId: string) => (container: HTMLDivElement | null) => void
  onFocusTerminal: () => void
  onTerminalFocusChange?: (focused: boolean) => void
  tabs: readonly TerminalTab[]
}

export function TerminalViewport({
  activeInstanceId,
  canStartTerminal,
  getTerminalContainerRef,
  onFocusTerminal,
  onTerminalFocusChange,
  tabs,
}: TerminalViewportProps) {
  return (
    <div
      className="relative min-h-0 flex-1 overflow-hidden bg-white px-3 py-2 dark:bg-neutral-950"
      onPointerDownCapture={() => {
        onFocusTerminal()
        onTerminalFocusChange?.(true)
      }}
      onFocusCapture={() => {
        onFocusTerminal()
        onTerminalFocusChange?.(true)
      }}
      onBlurCapture={(event) => {
        const nextTarget = event.relatedTarget
        if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return
        onTerminalFocusChange?.(false)
      }}
    >
      {!canStartTerminal ? (
        <div className="flex h-full items-center justify-center text-[12px] text-neutral-400 dark:text-neutral-500">
          Attach a project to use the terminal.
        </div>
      ) : null}
      {tabs.map((tab) => (
        <div
          key={tab.instanceId}
          ref={getTerminalContainerRef(tab.instanceId)}
          className={`absolute inset-0 px-3 py-2 ${canStartTerminal ? '' : 'hidden'} ${
            tab.instanceId === activeInstanceId
              ? 'pointer-events-auto visible'
              : 'pointer-events-none invisible'
          } [&_.xterm]:h-full [&_.xterm]:bg-white [&_.xterm-screen]:!bg-white [&_.xterm-viewport]:!overflow-y-auto [&_.xterm-viewport]:!bg-white dark:[&_.xterm]:bg-neutral-950 dark:[&_.xterm-screen]:!bg-neutral-950 dark:[&_.xterm-viewport]:!bg-neutral-950`}
        />
      ))}
    </div>
  )
}
