import * as React from 'react'
import { Check, ChevronDown, Cloud, Laptop, LoaderCircle, Plus } from 'lucide-react'

import type { CloudMachineOption, ConversationMachineState } from '@shared/cloud-agents/viewer-contracts'

export interface ChatMachineDropdownProps {
  conversationId: string | null | undefined
  /** True once at least one turn has been sent in this conversation. */
  hasMessages: boolean
  /** Sends a prompt to the running agent so the agent itself handles moving work cleanly. */
  onRequestAgentSwitch?: (prompt: string) => void
  /** Notifies the composer while initial machine selection is resolving so the first send waits. */
  onBusyChange?: (busy: boolean) => void
}

function stateHint(state: CloudMachineOption['state']): string | null {
  if (!state || state === 'running') return null
  if (state === 'stopped') return 'Asleep'
  if (state === 'starting' || state === 'creating') return 'Starting'
  if (state === 'stopping') return 'Stopping'
  return null
}

/**
 * Quiet "where does this chat run?" pill mounted beside `ChatBranchDropdown`
 * in `chat-input-project-strip`.
 *
 * - Fresh chat: calls `setInitialMachine` so Turn 1 starts directly on the chosen
 *   Cloud Mac or Other Mac (and opens `<CloudVmPip />` for Cloud Macs).
 * - Existing chat: sends a handoff prompt so the agent itself moves work cleanly via
 *   `switch_workspace`, and updates the selected pill only when the move succeeds.
 */
export function ChatMachineDropdown({
  conversationId,
  hasMessages,
  onRequestAgentSwitch,
  onBusyChange,
}: ChatMachineDropdownProps) {
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const [isOpen, setIsOpen] = React.useState(false)
  const [cloudEnabled, setCloudEnabled] = React.useState(false)
  const [machines, setMachines] = React.useState<CloudMachineOption[]>([])
  const [currentMachine, setCurrentMachine] = React.useState<ConversationMachineState | null>(null)
  const [busyLabel, setBusyLabel] = React.useState<string | null>(null)
  const [errorText, setErrorText] = React.useState<string | null>(null)

  React.useEffect(() => {
    onBusyChange?.(busyLabel !== null)
    return () => { onBusyChange?.(false) }
  }, [busyLabel, onBusyChange])

  const refreshMachines = React.useCallback(async () => {
    const api = window.browserShell?.cloudVms
    if (!api?.listMachines) return
    try {
      const snap = await api.listMachines()
      setCloudEnabled(snap.enabled)
      setMachines(snap.machines)
    } catch {
      // Leave previous machine list intact on transient errors.
    }
  }, [])

  React.useEffect(() => {
    void refreshMachines()
  }, [refreshMachines, conversationId])

  React.useEffect(() => {
    if (!conversationId) {
      setCurrentMachine(null)
      return undefined
    }
    const api = window.browserShell?.cloudVms
    if (!api) return undefined
    let cancelled = false
    void api.getConversationMachine?.(conversationId)
      .then((state) => {
        if (!cancelled && state) setCurrentMachine(state)
      })
      .catch(() => {})
    const unsub = api.onMachineChanged?.((event) => {
      if (event.conversationId === conversationId) {
        setCurrentMachine(event)
      }
    })
    return () => {
      cancelled = true
      unsub?.()
    }
  }, [conversationId])

  React.useEffect(() => {
    if (!isOpen) return undefined
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [isOpen])

  const activeKind = currentMachine?.kind ?? 'local'
  const activeName = currentMachine?.name ?? 'This Mac'
  const visible = cloudEnabled || machines.length > 0 || activeKind !== 'local'
  if (!visible) return null

  const isCloudActive = activeKind === 'cloud-mac'
  const isBusy = busyLabel !== null
  const otherMacs = machines.filter((m) => m.kind === 'other-mac')
  const cloudMacs = machines.filter((m) => m.kind === 'cloud-mac')

  const handleToggle = () => {
    setErrorText(null)
    setIsOpen((prev) => {
      const next = !prev
      if (next) void refreshMachines()
      return next
    })
  }

  const handleSelectLocal = async () => {
    setIsOpen(false)
    if (activeKind === 'local' || !conversationId) return
    const api = window.browserShell?.cloudVms
    if (hasMessages && onRequestAgentSwitch) {
      onRequestAgentSwitch('Switch this session back to local using switch_workspace.')
      return
    }
    if (api?.setInitialMachine) {
      const next = await api.setInitialMachine({ conversationId, kind: 'local' }).catch(() => null)
      if (next) setCurrentMachine(next)
    } else {
      await api?.detachConversation(conversationId).catch(() => {})
    }
  }

  const handleSelectOtherMac = async (machine: CloudMachineOption) => {
    setIsOpen(false)
    setErrorText(null)
    if (!conversationId) return
    if (hasMessages && onRequestAgentSwitch) {
      onRequestAgentSwitch(`Move this session to "${machine.name}" using switch_workspace.`)
      return
    }
    const api = window.browserShell?.cloudVms
    if (!api?.setInitialMachine) return
    setBusyLabel('Connecting…')
    try {
      const next = await api.setInitialMachine({
        conversationId,
        kind: 'other-mac',
        name: machine.name,
        target: machine.target,
      })
      setCurrentMachine(next)
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : `Could not connect to ${machine.name}`)
    } finally {
      setBusyLabel(null)
    }
  }

  const handleSelectCloudMac = async (machine: CloudMachineOption) => {
    setIsOpen(false)
    setErrorText(null)
    if (!conversationId || !machine.vmId) return
    const api = window.browserShell?.cloudVms
    if (!api) return
    setBusyLabel(machine.state === 'stopped' ? 'Waking…' : 'Connecting…')
    try {
      if (hasMessages && onRequestAgentSwitch) {
        if (machine.state === 'stopped') {
          await api.wake(machine.vmId)
        }
        onRequestAgentSwitch(
          `Switch this session to Cloud Mac "${machine.name}" using switch_workspace. If we have local work in progress that belongs there, move it over first.`,
        )
      } else if (api.setInitialMachine) {
        const next = await api.setInitialMachine({
          conversationId,
          kind: 'cloud-mac',
          name: machine.name,
          target: machine.target,
          vmId: machine.vmId,
        })
        setCurrentMachine(next)
      }
      await refreshMachines()
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not connect to Cloud Mac')
    } finally {
      setBusyLabel(null)
    }
  }

  const handleCreateCloudMac = async () => {
    setIsOpen(false)
    setErrorText(null)
    const api = window.browserShell?.cloudVms
    if (!api) return
    setBusyLabel('Creating Cloud Mac…')
    try {
      const created = await api.create({ identityTier: 'agent_only' })
      await refreshMachines()
      if (created && conversationId) {
        const snap = await api.listMachines().catch(() => null)
        const matched = snap?.machines.find((m) => m.vmId === created.id)
        const agentName = matched?.name ?? created.name
        if (hasMessages && onRequestAgentSwitch) {
          onRequestAgentSwitch(
            `Switch this session to Cloud Mac "${agentName}" using switch_workspace. If we have local work in progress that belongs there, move it over first.`,
          )
        } else if (api.setInitialMachine) {
          const next = await api.setInitialMachine({
            conversationId,
            kind: 'cloud-mac',
            name: agentName,
            target: matched?.target,
            vmId: created.id,
          })
          setCurrentMachine(next)
        }
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not create Cloud Mac')
    } finally {
      setBusyLabel(null)
    }
  }

  return (
    <div className="browser-shell-chat-branch relative" ref={rootRef} data-cloud-machine-dropdown="">
      <button
        type="button"
        className="browser-shell-chat-branch-trigger"
        onClick={handleToggle}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-busy={isBusy || undefined}
        disabled={isBusy}
      >
        {isCloudActive ? (
          <Cloud size={14} strokeWidth={1.8} aria-hidden />
        ) : (
          <Laptop size={14} strokeWidth={1.8} aria-hidden />
        )}
        <span>{busyLabel ?? activeName}</span>
        {isBusy ? (
          <LoaderCircle
            className="browser-shell-chat-branch-trigger-spinner"
            size={13}
            strokeWidth={1.8}
            aria-hidden="true"
          />
        ) : (
          <ChevronDown size={13} strokeWidth={1.8} aria-hidden="true" />
        )}
      </button>

      {isOpen ? (
        <div
          role="menu"
          aria-label="Run this chat on"
          className="absolute bottom-full left-0 z-50 mb-1.5 w-60 rounded-xl border border-white/10 bg-[#1a1c21]/95 p-1.5 text-xs text-white/90 shadow-[0_12px_32px_rgba(0,0,0,0.45)] backdrop-blur-md"
        >
          <div className="px-2 py-1 text-[11px] font-medium text-white/45">
            {hasMessages ? 'Move chat to' : 'Run chat on'}
          </div>

          <button
            type="button"
            role="menuitemradio"
            aria-checked={activeKind === 'local'}
            onClick={() => { void handleSelectLocal() }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/10"
          >
            <Laptop size={13} strokeWidth={1.8} className="shrink-0 text-white/65" aria-hidden />
            <span className="truncate">This Mac</span>
            {activeKind === 'local' ? <Check size={13} className="ml-auto shrink-0 text-white/80" aria-hidden /> : null}
          </button>

          {otherMacs.map((mac) => {
            const selected = activeKind === 'other-mac' && currentMachine?.name === mac.name
            return (
              <button
                key={mac.target}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => { void handleSelectOtherMac(mac) }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/10"
              >
                <Laptop size={13} strokeWidth={1.8} className="shrink-0 text-white/65" aria-hidden />
                <span className="truncate">{mac.name}</span>
                {selected ? <Check size={13} className="ml-auto shrink-0 text-white/80" aria-hidden /> : null}
              </button>
            )
          })}

          {(cloudMacs.length > 0 || cloudEnabled) ? (
            <div className="my-1 border-t border-white/10" />
          ) : null}

          {cloudMacs.map((vm) => {
            const selected = activeKind === 'cloud-mac' && currentMachine?.vmId === vm.vmId
            const hint = stateHint(vm.state)
            return (
              <button
                key={vm.vmId ?? vm.target}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => { void handleSelectCloudMac(vm) }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/10"
              >
                <Cloud size={13} strokeWidth={1.8} className="shrink-0 text-white/65" aria-hidden />
                <span className="truncate">{vm.name}</span>
                {hint ? <span className="ml-auto shrink-0 text-[11px] text-white/45">{hint}</span> : null}
                {selected ? <Check size={13} className="ml-auto shrink-0 text-white/80" aria-hidden /> : null}
              </button>
            )
          })}

          {cloudEnabled ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => { void handleCreateCloudMac() }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-white/75 transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/10 hover:text-white"
            >
              <Plus size={13} strokeWidth={1.8} className="shrink-0" aria-hidden />
              <span>New Cloud Mac</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {errorText ? (
        <div className="browser-shell-chat-branch-error" role="status">
          {errorText}
        </div>
      ) : null}
    </div>
  )
}
