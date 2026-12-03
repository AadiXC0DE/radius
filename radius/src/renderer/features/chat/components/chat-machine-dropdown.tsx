import * as React from 'react'
import { Check, ChevronDown, Cloud, KeyRound, Laptop, LoaderCircle, Plus } from 'lucide-react'

import type {
  CloudEnvReviewDraft,
  CloudEnvSaveItem,
  CloudEnvStatusSummary,
  CloudMachineOption,
  ConversationMachineState,
} from '@shared/cloud-agents/viewer-contracts'
import { CloudEnvReviewModal } from './cloud-env-review-modal'

export interface ChatMachineDropdownProps {
  conversationId: string | null | undefined
  /** Local project folder path (used to scan `.env*` files for Cloud Environment review). */
  projectPath?: string | null
  /** True once at least one turn has been sent in this conversation. */
  hasMessages: boolean
  /** Sends a prompt to the running agent so the agent itself handles moving work cleanly. */
  onRequestAgentSwitch?: (prompt: string) => void
  /** Notifies the composer while initial machine selection is resolving so the first send waits. */
  onBusyChange?: (busy: boolean) => void
  /** Notifies the composer when a local `switch_workspace("local", path)` updates the chat's local folder. */
  onLocalCwdChange?: (cwd: string | null) => void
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
  projectPath,
  hasMessages,
  onRequestAgentSwitch,
  onBusyChange,
  onLocalCwdChange,
}: ChatMachineDropdownProps) {
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const [isOpen, setIsOpen] = React.useState(false)
  const [cloudEnabled, setCloudEnabled] = React.useState(false)
  const [machines, setMachines] = React.useState<CloudMachineOption[]>([])
  const [currentMachine, setCurrentMachine] = React.useState<ConversationMachineState | null>(null)
  const [busyLabel, setBusyLabel] = React.useState<string | null>(null)
  const [errorText, setErrorText] = React.useState<string | null>(null)
  const [envStatus, setEnvStatus] = React.useState<CloudEnvStatusSummary | null>(null)
  const [activeReview, setActiveReview] = React.useState<{
    conversationId: string | null
    projectPath: string
    draft: CloudEnvReviewDraft
    pendingCloudMac: CloudMachineOption | null
  } | null>(null)
  const reviewRequestSeqRef = React.useRef(0)
  const activeContextRef = React.useRef({
    conversationId: conversationId ?? null,
    projectPath: projectPath ?? null,
  })

  React.useEffect(() => {
    activeContextRef.current = {
      conversationId: conversationId ?? null,
      projectPath: projectPath ?? null,
    }
    // Discard any in-flight or open review tied to a different conversation or project,
    // and clear review busy state so the picker and composer never stay disabled.
    reviewRequestSeqRef.current += 1
    setActiveReview(null)
    setBusyLabel((prev) => (prev === 'Checking .env…' ? null : prev))
  }, [conversationId, projectPath])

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
    if (projectPath && api.getEnvironmentStatus) {
      try {
        const status = await api.getEnvironmentStatus(projectPath)
        setEnvStatus(status)
      } catch {
        // Ignore transient status failures.
      }
    } else {
      setEnvStatus(null)
    }
  }, [projectPath])

  React.useEffect(() => {
    void refreshMachines()
  }, [refreshMachines, conversationId])

  React.useEffect(() => {
    if (!conversationId) {
      setCurrentMachine(null)
      onLocalCwdChange?.(null)
      return undefined
    }
    const api = window.browserShell?.cloudVms
    if (!api) return undefined
    let cancelled = false
    void api.getConversationMachine?.(conversationId)
      .then((state) => {
        if (!cancelled && state) {
          setCurrentMachine(state)
          onLocalCwdChange?.(state.kind === 'local' ? (state.cwd ?? null) : null)
        }
      })
      .catch(() => {})
    const unsub = api.onMachineChanged?.((event) => {
      if (event.conversationId === conversationId) {
        setCurrentMachine(event)
        onLocalCwdChange?.(event.kind === 'local' ? (event.cwd ?? null) : null)
      }
    })
    return () => {
      cancelled = true
      unsub?.()
    }
  }, [conversationId, onLocalCwdChange])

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

  const connectCloudMacNow = async (
    machine: CloudMachineOption,
    options: { skipEnvBind?: boolean; boundProjectPath?: string | null } = {},
  ) => {
    if (!conversationId || !machine.vmId) return
    const api = window.browserShell?.cloudVms
    if (!api) return
    const targetProjectPath = options.boundProjectPath ?? projectPath
    setBusyLabel(machine.state === 'stopped' ? 'Waking…' : 'Connecting…')
    try {
      if (machine.state === 'stopped') {
        await api.wake(machine.vmId)
      }
      // Bind and sync any saved Cloud Environment to the chosen VM (even when no review
      // was needed or when switching to a different Cloud Mac).
      if (!options.skipEnvBind && targetProjectPath && api.bindEnvironmentToVm) {
        await api.bindEnvironmentToVm({
          projectPath: targetProjectPath,
          vmId: machine.vmId,
          conversationId,
        }).catch(() => null)
      }
      if (hasMessages && onRequestAgentSwitch) {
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

  const openEnvReview = async (forMachine: CloudMachineOption | null) => {
    if (!projectPath) return
    const api = window.browserShell?.cloudVms
    if (!api?.prepareEnvironmentReview) return
    const requestSeq = reviewRequestSeqRef.current + 1
    reviewRequestSeqRef.current = requestSeq
    const snapshotConversationId = conversationId ?? null
    const snapshotProjectPath = projectPath
    setIsOpen(false)
    setErrorText(null)
    setBusyLabel('Checking .env…')
    try {
      const draft = await api.prepareEnvironmentReview(snapshotProjectPath)
      const current = activeContextRef.current
      if (
        reviewRequestSeqRef.current !== requestSeq
        || current.conversationId !== snapshotConversationId
        || current.projectPath !== snapshotProjectPath
      ) {
        return
      }
      setActiveReview({
        conversationId: snapshotConversationId,
        projectPath: snapshotProjectPath,
        draft,
        pendingCloudMac: forMachine,
      })
    } catch (err) {
      const current = activeContextRef.current
      if (
        reviewRequestSeqRef.current !== requestSeq
        || current.conversationId !== snapshotConversationId
        || current.projectPath !== snapshotProjectPath
      ) {
        return
      }
      setErrorText(err instanceof Error ? err.message : 'Could not prepare Cloud Environment review')
    } finally {
      if (reviewRequestSeqRef.current === requestSeq) {
        setBusyLabel(null)
      }
    }
  }

  const handleSelectCloudMac = async (machine: CloudMachineOption) => {
    setIsOpen(false)
    setErrorText(null)
    if (!conversationId || !machine.vmId) return
    const api = window.browserShell?.cloudVms
    if (!api) return
    // If this project has unreviewed local `.env` variables, present the 1-click review modal first.
    if (projectPath && api.prepareEnvironmentReview && envStatus && envStatus.unreviewedCount > 0) {
      await openEnvReview(machine)
      return
    }
    await connectCloudMacNow(machine)
  }

  const handleSaveEnvReview = async (items: CloudEnvSaveItem[]) => {
    const api = window.browserShell?.cloudVms
    const review = activeReview
    if (!api?.saveEnvironmentReview || !review) {
      throw new Error('Cloud Environment saving is unavailable.')
    }
    const targetVmId = review.pendingCloudMac?.vmId ?? (isCloudActive ? currentMachine?.vmId : undefined)
    const saved = await api.saveEnvironmentReview({
      projectPath: review.projectPath,
      ...(targetVmId ? { vmId: targetVmId } : {}),
      ...(review.conversationId ? { conversationId: review.conversationId } : {}),
      items,
    })
    const nextMachine = review.pendingCloudMac
    const savedProjectPath = review.projectPath
    setActiveReview(null)
    await refreshMachines()
    if (nextMachine) {
      await connectCloudMacNow(nextMachine, {
        skipEnvBind: saved.syncedToVm,
        boundProjectPath: savedProjectPath,
      })
    }
    return saved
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
        if (projectPath && api.bindEnvironmentToVm) {
          await api.bindEnvironmentToVm({ projectPath, vmId: created.id, conversationId }).catch(() => null)
        }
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

          {cloudEnabled && projectPath && envStatus && envStatus.totalLocalVars > 0 ? (
            <>
              <div className="my-1 border-t border-white/10" />
              <button
                type="button"
                role="menuitem"
                onClick={() => { void openEnvReview(null) }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-white/80 transition-colors duration-[var(--interaction-duration,80ms)] hover:bg-white/10 hover:text-white"
              >
                <KeyRound size={13} strokeWidth={1.8} className="shrink-0 text-sky-400" aria-hidden />
                <span className="truncate">Cloud environment</span>
                <span className="ml-auto shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white/75">
                  {envStatus.unreviewedCount > 0
                    ? `${envStatus.unreviewedCount} new`
                    : `${envStatus.totalLocalVars} vars`}
                </span>
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {activeReview ? (
        <CloudEnvReviewModal
          projectPath={activeReview.projectPath}
          draft={activeReview.draft}
          targetVmId={activeReview.pendingCloudMac?.vmId ?? (isCloudActive ? currentMachine?.vmId : undefined)}
          targetVmName={activeReview.pendingCloudMac?.name ?? (isCloudActive ? activeName : undefined)}
          allowSkip={activeReview.pendingCloudMac !== null}
          onSave={handleSaveEnvReview}
          onSkip={() => {
            const nextMachine = activeReview.pendingCloudMac
            const reviewProjectPath = activeReview.projectPath
            setActiveReview(null)
            if (nextMachine) {
              void connectCloudMacNow(nextMachine, { skipEnvBind: true, boundProjectPath: reviewProjectPath })
            }
          }}
          onClose={() => {
            setActiveReview(null)
          }}
        />
      ) : null}

      {errorText ? (
        <div className="browser-shell-chat-branch-error" role="status">
          {errorText}
        </div>
      ) : null}
    </div>
  )
}
