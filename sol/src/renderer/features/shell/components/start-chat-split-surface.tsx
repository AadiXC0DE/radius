import * as React from 'react'
import { ChevronDown, Plus, X } from 'lucide-react'

import { buildTerminalPopoutPageUrl } from '@shared/internal-pages/urls'
import type { BrowserShellChatMode, BrowserShellPermissionMode } from '@shared/chat/contracts'
import type { NewtabRecentProject } from '@shared/internal-pages/newtab-commands'
import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
} from '@shared/pi/codex-runtime-settings'
import {
  clampPiCodexIntelligenceLevelForRuntimeModel,
  clampPiCodexSpeedForRuntimeModel,
  intelligenceOptionsForPiRuntimeModel,
  shouldShowPiIntelligenceControl,
  speedOptionsForPiRuntimeModel,
} from '@shared/pi/codex-models'
import { ChatPageShell } from '@inspector/chat-ui'
import {
  ChatComposerCore,
  BROWSER_SHELL_CHAT_PERMISSION_OPTIONS,
  type ChatComposerController,
} from '@renderer/features/chat/components/chat-surface'
import { ChatBranchDropdown } from '@renderer/features/chat/components/chat-branch-dropdown'
import { BrowserShellChatComposerFrame } from '@renderer/features/chat/components/chat-surface-layout'
import { buildChatSurfaceAccentStyle } from '@renderer/features/chat/components/chat-surface.helpers'
import { useChatConversations } from '@renderer/features/chat/context/chat-conversations-context'
import { createBrowserShellChatInputExtensions } from '@renderer/features/chat/input/browser-shell-chat-input-extensions'
import {
  ACCEPTED_BROWSER_SHELL_IMAGE_TYPES,
  buildChatInputAttachmentFeature,
  materializeImageAttachmentsForSend,
  useBrowserShellImageAttachments,
} from '@renderer/features/chat/input/browser-shell-image-attachments'
import { extractMentionContextsFromJSON } from '@renderer/features/chat/input/browser-shell-mention-context'
import { type BrowserShellMentionTab } from '@renderer/features/chat/input/browser-shell-mention-tabs'
import {
  applyRuntimeProviderModelsFromSettingsPreferences,
  chatModeOptionsForProvider,
  defaultModelForPiInferenceProvider,
  modelsForPiInferenceProvider,
} from '@renderer/features/chat/runtime/browser-shell-runtime-providers'
import { ProjectDropdown } from '@renderer/internal-pages/newtab/components/project-dropdown'
import { WorkspaceIcon } from '@renderer/features/workspaces/components/workspace-icon'
import { ProjectTerminalDock } from '@renderer/features/terminal/project-terminal-dock'
import {
  evictTerminalDockState,
  getTerminalDockUi,
  updateTerminalDockUi,
  useTerminalDockUi,
} from '@renderer/features/terminal/terminal-dock-store'
import { buildTerminalDockUiKey } from '@renderer/features/terminal/terminal-session-keys'
import { registerTabDestroyedCleanup } from '@renderer/features/tabs/state/tab-destroyed-cleanup'
import { hexToRgbTriplet } from '@renderer/internal-pages/newtab/helpers/halo-color'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { GRAPHITE_LOADER_FALLBACK } from '@renderer/features/profiles/lib/profile-frame-style'
import { recentProjectsStore } from '@renderer/features/tabs/state/recent-projects-store'
import { dispatchNewtabStartChat } from '@renderer/features/tabs/internal-pages/newtab-events'
import { useTabs } from '@renderer/features/tabs/context/tabs-context'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import {
  toAttachProjectWorkspaceOptions,
  toRecentProjectWorkspaceOptions,
  workspaceMetadataWithFallback,
} from '@renderer/features/workspaces/lib/workspace-metadata'
import { DEFAULT_PROFILE_COLOR_ID, resolveProfileColor } from '@shared/profiles/palette'
import {
  parsePiInferenceProviderId,
  PI_DEFAULT_INFERENCE_PROVIDER_ID,
  type PiInferenceProviderId,
} from '@shared/pi/inference-providers'

const PROJECT_TRIGGER_LABEL_FALLBACK = 'Work in a project'
const DEFAULT_START_CHAT_TERMINAL_HEIGHT_PX = 280
const START_CHAT_PAGE_BACKGROUND_OVERRIDES = {
  background: 'var(--newtab-bg)',
  ['--chat-page-glow-primary-start-dark' as string]: 'transparent',
  ['--chat-page-glow-primary-mid-dark' as string]: 'transparent',
  ['--chat-page-glow-secondary-start-dark' as string]: 'transparent',
  ['--chat-page-glow-secondary-mid-dark' as string]: 'transparent',
} satisfies React.CSSProperties

interface StartChatSplitSurfaceProps {
  browserTabId: number
}

type StartChatEditorHandle = {
  commands?: {
    blur?: () => boolean
    focus?: () => boolean
  }
  getJSON?: () => unknown
}

function getProjectLabel(projectPath: string): string {
  const normalized = projectPath.replace(/[\\/]+$/, '')
  return normalized.split(/[\\/]/).pop() || projectPath
}

function useDefaultInferenceProvider(): { provider: PiInferenceProviderId; revision: number } {
  const [state, setState] = React.useState<{ provider: PiInferenceProviderId; revision: number }>({
    provider: PI_DEFAULT_INFERENCE_PROVIDER_ID,
    revision: 0,
  })

  React.useEffect(() => {
    let cancelled = false
    const applyPreferences = (preferences: Record<string, unknown> | null | undefined): void => {
      applyRuntimeProviderModelsFromSettingsPreferences(preferences)
      const provider = parsePiInferenceProviderId(preferences?.defaultInferenceProvider)
      setState((prev) => ({ provider, revision: prev.revision + 1 }))
    }
    void window.browserShell
      .getSettingsPreferences()
      .then((preferences) => {
        if (cancelled) return
        applyPreferences(preferences)
      })
      .catch(() => {
        if (cancelled) return
        setState((prev) => ({ provider: PI_DEFAULT_INFERENCE_PROVIDER_ID, revision: prev.revision + 1 }))
      })

    const unsubscribe = window.browserShell.onSettingsPreferencesUpdated((preferences) => {
      applyPreferences(preferences)
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return state
}

function readProviderModelCatalog(
  provider: PiInferenceProviderId,
  _catalogRevision: number,
) {
  return {
    defaultProviderModel: defaultModelForPiInferenceProvider(provider),
    providerModels: modelsForPiInferenceProvider(provider),
  }
}

function SolLogoMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width="313"
      height="292"
      viewBox="0 0 313 292"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M156.219 22.6675C97.9653 22.658 50.5874 28.4374 50.4072 33.6906C50.2318 38.9911 97.6144 42.0681 156.219 42.106C214.829 42.0728 262.211 38.9959 262.031 33.6906C261.851 28.4327 214.468 22.658 156.219 22.6675Z" fill="currentColor" />
      <path d="M156.22 6.94726e-06C126.114 -0.00473416 101.668 2.41797 101.616 4.81697C101.564 7.2302 126.014 8.74261 156.22 8.74735C186.425 8.73786 210.875 7.22545 210.823 4.81697C210.771 2.41797 186.321 -0.00473416 156.22 6.94726e-06Z" fill="currentColor" />
      <path d="M156.219 282.992C126.014 283.001 101.564 284.513 101.616 286.927C101.668 289.321 126.118 291.744 156.219 291.739C186.325 291.744 210.77 289.321 210.823 286.927C210.875 284.513 186.43 283.001 156.219 282.992ZM156.219 249.633C97.6097 249.671 50.2318 252.748 50.4072 258.049C50.5874 263.307 97.97 269.081 156.219 269.072C214.473 269.081 261.856 263.307 262.031 258.049C262.211 252.748 214.829 249.671 156.219 249.633Z" fill="currentColor" />
      <path d="M262.292 158.922C261.728 158.983 261.728 159.799 262.292 159.865C290.222 163.009 307.522 167.38 307.475 172.244C307.399 178.374 279.692 184.249 237.937 187.7C237.359 187.748 237.354 188.596 237.937 188.644C273.012 191.673 295.774 196.661 295.646 202.587C295.475 209.993 259.504 217.285 208.661 220.385C208.059 220.423 208.073 221.31 208.675 221.334C252.009 222.813 282.029 226.151 281.892 230.768C281.698 237.036 225.425 243.816 156.229 243.811C87.0372 243.816 30.7603 237.036 30.5659 230.768C30.4284 226.151 60.4491 222.818 103.783 221.334C104.385 221.315 104.399 220.423 103.797 220.385C52.9487 217.289 16.9826 209.998 16.812 202.587C16.684 196.666 39.446 191.678 74.5207 188.644C75.0991 188.592 75.0944 187.748 74.5207 187.7C32.7658 184.249 5.05876 178.374 4.98765 172.244C4.93549 167.38 22.2358 163.013 50.1704 159.87C50.7346 159.808 50.7346 158.988 50.1704 158.926C19.3247 155.598 0.00474111 150.9 0 145.865C0 140.834 19.3058 136.141 50.1277 132.812C50.6919 132.751 50.6919 131.935 50.1277 131.869C22.2216 128.73 4.93549 124.359 4.98765 119.499C5.05876 113.364 32.7753 107.49 74.5492 104.043C75.1276 103.996 75.1323 103.147 74.5492 103.1C39.4602 100.07 16.684 95.0827 16.8167 89.1563C16.9874 81.7507 52.9629 74.4589 103.816 71.3582C104.418 71.3203 104.404 70.4337 103.802 70.41C60.4633 68.9307 30.4332 65.5977 30.5707 60.9799C30.765 54.7074 87.042 47.9324 156.234 47.9324C225.425 47.9324 281.702 54.7074 281.897 60.9799C282.034 65.5977 252.004 68.9307 208.666 70.41C208.063 70.4289 208.049 71.3203 208.651 71.3582C259.504 74.4589 295.48 81.7459 295.651 89.1563C295.779 95.0827 273.007 100.07 237.918 103.1C237.34 103.152 237.345 103.996 237.918 104.043C279.687 107.49 307.404 113.364 307.484 119.499C307.532 124.359 290.251 128.726 262.344 131.869C261.78 131.931 261.78 132.751 262.344 132.812C293.166 136.141 312.463 140.834 312.467 145.865C312.467 150.9 293.147 155.598 262.302 158.922H262.292Z" fill="currentColor" />
    </svg>
  )
}

export function StartChatSplitSurface({ browserTabId }: StartChatSplitSurfaceProps) {
  const {
    getBrowserTabExtras,
  } = useChatConversations()
  const {
    addTab,
    attachProjectToBrowserTabAndGroup,
    detachProjectFromBrowserTabAndGroup,
  } = useTabs()
  const [input, setInput] = React.useState('')
  const [permissionMode, setPermissionMode] = React.useState<BrowserShellPermissionMode>('default')
  const [chatMode, setChatMode] = React.useState<BrowserShellChatMode>('agent')
  const { provider: defaultInferenceProvider, revision: providerCatalogRevision } =
    useDefaultInferenceProvider()
  // Memoize the provider model list so it keeps a stable identity across
  // renders (the controller memo and the derived effectiveModel depend on it).
  // The catalog is mutated in place when settings override the provider's
  // models, so key on the revision the hook bumps on every preferences update.
  const { defaultProviderModel, providerModels } = React.useMemo(
    () => readProviderModelCatalog(defaultInferenceProvider, providerCatalogRevision),
    [defaultInferenceProvider, providerCatalogRevision],
  )
  const [model, setModel] = React.useState(() =>
    defaultModelForPiInferenceProvider(PI_DEFAULT_INFERENCE_PROVIDER_ID),
  )
  const [intelligenceLevel, setIntelligenceLevel] = React.useState(PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL)
  const [speed, setSpeed] = React.useState(PI_CODEX_DEFAULT_SPEED)
  // Derive the effective selection during render instead of correcting state in
  // effects: when the provider changes the stored model may no longer be valid,
  // and intelligence/speed must stay clamped to the active model. The select
  // handlers and startChat clamp on write too, so stored state stays clean.
  const effectiveModel = providerModels.some((option) => option.id === model)
    ? model
    : defaultProviderModel
  const effectiveIntelligenceLevel = clampPiCodexIntelligenceLevelForRuntimeModel(
    effectiveModel,
    intelligenceLevel,
  )
  const effectiveSpeed = clampPiCodexSpeedForRuntimeModel(effectiveModel, speed)
  const intelligenceOptions = React.useMemo(
    () => intelligenceOptionsForPiRuntimeModel(effectiveModel),
    [effectiveModel],
  )
  const showIntelligence = shouldShowPiIntelligenceControl(effectiveModel)
  const speedOptions = React.useMemo(
    () => speedOptionsForPiRuntimeModel(effectiveModel),
    [effectiveModel],
  )
  const showSpeed = speedOptions.some((option) => option.id === 'fast')
  const [projectDropdownOpen, setProjectDropdownOpen] = React.useState(false)
  // Keyed by browser tab (not a per-mount UUID): the surface unmounts on
  // every tab switch, and a stable scope lets the dock reattach to the
  // same pty sessions instead of orphaning them and spawning fresh ones.
  const terminalScopeId = `newtab-terminal-tab-${browserTabId}`
  const terminalDockUiKey = buildTerminalDockUiKey({
    scopeId: terminalScopeId,
    conversationId: terminalScopeId,
  })
  const { isOpen: isTerminalOpen, heightPx: terminalHeightPx } = useTerminalDockUi(
    terminalDockUiKey,
    DEFAULT_START_CHAT_TERMINAL_HEIGHT_PX,
  )
  const setIsTerminalOpen = React.useCallback((next: boolean) => {
    updateTerminalDockUi(
      terminalDockUiKey,
      (current) => ({ ...current, isOpen: next }),
      DEFAULT_START_CHAT_TERMINAL_HEIGHT_PX,
    )
  }, [terminalDockUiKey])
  const setTerminalHeightPx = React.useCallback((next: number) => {
    updateTerminalDockUi(
      terminalDockUiKey,
      (current) => ({ ...current, heightPx: next }),
      DEFAULT_START_CHAT_TERMINAL_HEIGHT_PX,
    )
  }, [terminalDockUiKey])
  React.useEffect(() => {
    registerTabDestroyedCleanup(
      browserTabId,
      `terminal-dock:${terminalDockUiKey}`,
      () => evictTerminalDockState(terminalDockUiKey),
    )
  }, [browserTabId, terminalDockUiKey])
  const [isSubmitting, setIsSubmitting] = React.useState(false)
  const [defaultBrowserPromptVisible, setDefaultBrowserPromptVisible] = React.useState(true)
  const editorRef = React.useRef<StartChatEditorHandle | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const didAutoFocusComposerRef = React.useRef(false)
  const isTerminalOpenRef = React.useRef(false)
  const logoRef = React.useRef<HTMLHeadingElement | null>(null)
  const composerRef = React.useRef<HTMLDivElement | null>(null)
  const projectTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const recentProjects = React.useSyncExternalStore(
    recentProjectsStore.subscribe,
    recentProjectsStore.getSnapshot,
    recentProjectsStore.getSnapshot,
  )
  const tabExtras = getBrowserTabExtras(browserTabId)
  const attachedProjectPath = tabExtras?.projectPath ?? null
  const attachedProjectLabel = tabExtras?.projectLabel ?? null
  const hasAttachedProject = Boolean(attachedProjectPath || attachedProjectLabel)
  const attachedRecentProject = React.useMemo(
    () => recentProjects.find((project) => project.path === attachedProjectPath) ?? null,
    [attachedProjectPath, recentProjects],
  )
  const attachedWorkspaceMetadata = React.useMemo(
    () => workspaceMetadataWithFallback(tabExtras, attachedRecentProject),
    [attachedRecentProject, tabExtras],
  )
  const projectTriggerLabel = attachedProjectLabel ?? PROJECT_TRIGGER_LABEL_FALLBACK
  const terminalProjectPath = attachedProjectPath ?? null
  const terminalProjectLabel = attachedProjectLabel
    ?? (attachedProjectPath ? getProjectLabel(attachedProjectPath) : 'Home')
  const trimmedInput = input.trim()
  const attachments = useBrowserShellImageAttachments()
  const {
    addFiles,
    attachments: imageAttachments,
    clearAttachments,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    isDragOver,
  } = attachments
  const currentProfile = useCurrentProfile()
  const profileColor = React.useMemo(
    () => resolveProfileColor(currentProfile),
    [currentProfile],
  )
  const chatSubmitAccent =
    profileColor.id === DEFAULT_PROFILE_COLOR_ID ? GRAPHITE_LOADER_FALLBACK : profileColor.hex
  const chatSurfaceStyle = React.useMemo(
    () => ({
      ...buildChatSurfaceAccentStyle(chatSubmitAccent),
      ...START_CHAT_PAGE_BACKGROUND_OVERRIDES,
    }),
    [chatSubmitAccent],
  )
  const {
    tabs: openBrowserTabs,
    activeTabId: activeBrowserTabId,
  } = useTabs()
  const mentionTabs = React.useMemo<BrowserShellMentionTab[]>(
    () => openBrowserTabs.map((tab) => ({
      tabId: tab.tabId,
      title: getBrowserTabChromeTitle(tab, ''),
      url: tab.url || '',
      favicon: tab.favicons?.[0],
      active: tab.tabId === activeBrowserTabId,
    })),
    [openBrowserTabs, activeBrowserTabId],
  )
  const mentionTabsRef = React.useRef<BrowserShellMentionTab[]>(mentionTabs)
  mentionTabsRef.current = mentionTabs

  React.useEffect(() => {
    isTerminalOpenRef.current = isTerminalOpen
  }, [isTerminalOpen])

  React.useEffect(() => {
    let cancelled = false
    console.info('[start-chat:default-browser] request-status')
    window.browserShell.getDefaultBrowserStatus()
      .then((status) => {
        console.info('[start-chat:default-browser] status', status)
        if (cancelled) return
        setDefaultBrowserPromptVisible(!status.isDefault && status.canPrompt)
      })
      .catch((error: unknown) => {
        console.warn('[start-chat:default-browser] failed to read status', error)
      })

    return () => {
      cancelled = true
    }
  }, [])

  React.useEffect(() => {
    const root = document.documentElement
    const previousStartAttr = root.getAttribute('data-start-chat-surface')
    const previousHaloRgb = root.style.getPropertyValue('--newtab-halo-rgb')
    const computed = window.getComputedStyle(root)
    const profileColor =
      computed.getPropertyValue('--profile-loader-color').trim() ||
      computed.getPropertyValue('--profile-color').trim()

    root.setAttribute('data-start-chat-surface', 'true')
    root.style.setProperty('--newtab-halo-rgb', hexToRgbTriplet(profileColor))

    return () => {
      if (previousStartAttr === null) {
        root.removeAttribute('data-start-chat-surface')
      } else {
        root.setAttribute('data-start-chat-surface', previousStartAttr)
      }
      if (previousHaloRgb) {
        root.style.setProperty('--newtab-halo-rgb', previousHaloRgb)
      } else {
        root.style.removeProperty('--newtab-halo-rgb')
      }
    }
  }, [])

  const inputExtensions = React.useMemo(
    () => createBrowserShellChatInputExtensions({
      getMentionTabs: () => mentionTabsRef.current,
    }),
    [],
  )

  const handlePickFiles = React.useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const handlePickProject = React.useCallback(() => {
    setProjectDropdownOpen(false)
    void window.browserShell.pickAgentProjectDirectory().then((result) => {
      if (!result.success || !result.path) return
      const label = getProjectLabel(result.path)
      attachProjectToBrowserTabAndGroup(browserTabId, result.path, label)
      recentProjectsStore.recordProjectOpen(result.path, label)
    })
  }, [attachProjectToBrowserTabAndGroup, browserTabId])

  const handleSelectRecentProject = React.useCallback((project: NewtabRecentProject) => {
    attachProjectToBrowserTabAndGroup(
      browserTabId,
      project.path,
      project.name,
      toAttachProjectWorkspaceOptions(project),
    )
    recentProjectsStore.recordProjectOpen(
      project.path,
      project.name,
      toRecentProjectWorkspaceOptions(project),
    )
    setProjectDropdownOpen(false)
  }, [attachProjectToBrowserTabAndGroup, browserTabId])

  const handleClearProject = React.useCallback(() => {
    detachProjectFromBrowserTabAndGroup(browserTabId)
    setProjectDropdownOpen(false)
  }, [browserTabId, detachProjectFromBrowserTabAndGroup])

  const closeProjectDropdown = React.useCallback(() => {
    setProjectDropdownOpen(false)
  }, [])

  const focusChatInput = React.useCallback(() => {
    window.requestAnimationFrame(() => {
      editorRef.current?.commands?.focus?.()
    })
  }, [])

  const closeTerminalAndFocusChatInput = React.useCallback(() => {
    isTerminalOpenRef.current = false
    setIsTerminalOpen(false)
    focusChatInput()
  }, [focusChatInput, setIsTerminalOpen])

  const handleSetDefaultBrowser = React.useCallback(() => {
    console.info('[start-chat:default-browser] set-default-click')
    setDefaultBrowserPromptVisible(false)
    void window.browserShell.setDefaultBrowser()
      .then((status) => {
        console.info('[start-chat:default-browser] set-default-result', status)
      })
      .catch((error: unknown) => {
        console.warn('[start-chat:default-browser] failed to set default', error)
      })
  }, [])

  const toggleTerminal = React.useCallback(() => {
    const next = !getTerminalDockUi(terminalDockUiKey, DEFAULT_START_CHAT_TERMINAL_HEIGHT_PX).isOpen
    isTerminalOpenRef.current = next
    setIsTerminalOpen(next)
    if (next) {
      editorRef.current?.commands?.blur?.()
      window.getSelection()?.removeAllRanges()
    } else {
      focusChatInput()
    }
  }, [focusChatInput, setIsTerminalOpen, terminalDockUiKey])
  const handleNewtabTerminalToggle = React.useEffectEvent(() => {
    toggleTerminal()
  })

  const handlePopOutTerminal = React.useCallback((terminalInstanceId: string) => {
    void addTab(buildTerminalPopoutPageUrl({
      scopeId: terminalScopeId,
      conversationId: terminalScopeId,
      terminalInstanceId,
      projectPath: terminalProjectPath,
      projectLabel: terminalProjectLabel,
      allowHomeDirectory: true,
    }))
  }, [
    addTab,
    terminalProjectLabel,
    terminalProjectPath,
    terminalScopeId,
  ])

  React.useEffect(() => {
    const handleToggleTerminal = (event: Event) => {
      const detail = event instanceof CustomEvent
        ? event.detail as { browserTabId?: number } | null
        : null
      if (detail?.browserTabId !== browserTabId) return
      handleNewtabTerminalToggle()
    }
    window.addEventListener('browser-shell:newtab-terminal-toggle', handleToggleTerminal)
    return () => {
      window.removeEventListener('browser-shell:newtab-terminal-toggle', handleToggleTerminal)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- React 19 Effect Events must not be listed in deps.
  }, [browserTabId])

  const prepareLogoExitAnimation = React.useCallback(() => {
    const logo = logoRef.current
    const logoMark = logo?.querySelector<HTMLElement>('.start-chat-split-surface__logo-mark')
    if (!logo || !logoMark) return () => {}

    const rect = logoMark.getBoundingClientRect()
    const ghost = document.createElement('div')
    const clone = logoMark.cloneNode(true) as HTMLElement
    const computedStyle = window.getComputedStyle(logoMark)

    ghost.className = 'start-chat-split-surface__logo-ghost'
    ghost.style.left = `${rect.left}px`
    ghost.style.top = `${rect.top}px`
    ghost.style.width = `${rect.width}px`
    ghost.style.height = `${rect.height}px`
    ghost.style.color = computedStyle.color
    clone.setAttribute('aria-hidden', 'true')
    ghost.appendChild(clone)
    document.body.appendChild(ghost)
    logo.style.opacity = '0'

    const removeGhost = () => ghost.remove()
    return () => {
      ghost.addEventListener('animationend', removeGhost, { once: true })
      ghost.classList.add('start-chat-split-surface__logo-ghost--running')
      window.setTimeout(removeGhost, 700)
    }
  }, [])

  const startChat = React.useCallback((content?: { text: string; html: string }) => {
    const text = (content?.text ?? input).trim()
    if (!text || isSubmitting) return
    const composerRect = composerRef.current?.getBoundingClientRect()
    if (composerRect) {
      const activeComposerTop = window.innerHeight - composerRect.height - 4
      const dropDistance = Math.max(0, Math.round(activeComposerTop - composerRect.top))
      document.documentElement.setAttribute('data-chat-input-drop-animation', 'true')
      document.documentElement.style.setProperty('--browser-shell-chat-input-drop-distance', `${dropDistance}px`)
      window.setTimeout(() => {
        document.documentElement.removeAttribute('data-chat-input-drop-animation')
        document.documentElement.style.removeProperty('--browser-shell-chat-input-drop-distance')
      }, 900)
    }
    const mentionContexts = extractMentionContextsFromJSON(editorRef.current?.getJSON?.())
    const startLogoExitAnimation = prepareLogoExitAnimation()
    setIsSubmitting(true)
    void materializeImageAttachmentsForSend(imageAttachments)
      .then((imageAttachments) => {
        dispatchNewtabStartChat({
          browserTabId,
          prompt: text,
          navigationMode: 'replace',
          runtime: {
            provider: 'pi',
            model: effectiveModel,
            intelligenceLevel: effectiveIntelligenceLevel,
            speed: effectiveSpeed,
            permissionMode,
            chatMode,
          },
          ...(mentionContexts.length ? { mentionContexts } : {}),
          ...(content?.html ? { htmlContent: content.html } : {}),
          ...(imageAttachments.length ? { imageAttachments } : {}),
        })
        clearAttachments()
        window.requestAnimationFrame(startLogoExitAnimation)
      })
      .catch((error: unknown) => {
        console.warn('[start-chat] failed to prepare image attachments', error)
        setIsSubmitting(false)
      })
  }, [
    browserTabId,
    chatMode,
    clearAttachments,
    effectiveIntelligenceLevel,
    effectiveModel,
    effectiveSpeed,
    imageAttachments,
    input,
    isSubmitting,
    permissionMode,
    prepareLogoExitAnimation,
  ])

  const attachmentFeature = React.useMemo(
    () => {
      const feature = buildChatInputAttachmentFeature(attachments, { enabled: true })
      return feature ? { ...feature, isDragOver: false } : feature
    },
    [attachments],
  )

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept={ACCEPTED_BROWSER_SHELL_IMAGE_TYPES}
      multiple
      className="hidden"
      onChange={(event) => {
        addFiles(event.currentTarget.files ?? [])
        event.currentTarget.value = ''
      }}
    />
  )

  const controller = React.useMemo<ChatComposerController>(() => ({
    input,
    setInput,
    onSend: () => startChat(),
    isStreaming: false,
    onStop: () => {},
    sendDisabled: trimmedInput.length === 0 || isSubmitting,
    projectContext: {
      picker: {
        icon: <Plus className="size-4" />,
        ariaLabel: 'Add context',
        title: 'Add context',
        onClick: handlePickFiles,
      },
    },
    permissions: {
      value: permissionMode,
      options: BROWSER_SHELL_CHAT_PERMISSION_OPTIONS,
      onChange: (next) => setPermissionMode(next as BrowserShellPermissionMode),
      openDirection: 'down',
    },
    providers: {
      value: chatMode,
      options: chatModeOptionsForProvider('pi'),
      onChange: (next) => {
        if (next === 'agent' || next === 'plan') setChatMode(next)
      },
      presentation: 'plan-toggle',
      openDirection: 'down',
    },
    models: {
      value: effectiveModel,
      options: providerModels,
      onChange: (next) => {
        setModel(next)
        setIntelligenceLevel((current) => clampPiCodexIntelligenceLevelForRuntimeModel(next, current))
        setSpeed((current) => clampPiCodexSpeedForRuntimeModel(next, current))
      },
      openDirection: 'down',
      enableShortcut: true,
    },
    intelligence: showIntelligence ? {
      value: effectiveIntelligenceLevel,
      options: intelligenceOptions,
      onChange: (next) => setIntelligenceLevel(clampPiCodexIntelligenceLevelForRuntimeModel(effectiveModel, next)),
    } : false,
    speed: showSpeed ? {
      value: effectiveSpeed,
      options: speedOptions,
      onChange: (next) => setSpeed(clampPiCodexSpeedForRuntimeModel(effectiveModel, next)),
    } : false,
    contextUsage: false,
    attachments: attachmentFeature,
    queue: false,
    shellClassName: isDragOver ? 'browser-shell-chat-input-drop-outline' : undefined,
    editor: {
      extensions: inputExtensions,
      onEditorReady: (nextEditorRef) => {
        editorRef.current = nextEditorRef.current as StartChatEditorHandle | null
        if (didAutoFocusComposerRef.current || isTerminalOpenRef.current) return
        didAutoFocusComposerRef.current = true
        window.requestAnimationFrame(() => {
          if (isTerminalOpenRef.current) return
          nextEditorRef.current?.commands.focus()
        })
      },
      onSendWithContent: startChat,
    },
    shortcuts: undefined,
    showBranchDropdown: false,
    branchProjectPath: null,
  }), [
    attachmentFeature,
    chatMode,
    effectiveIntelligenceLevel,
    effectiveModel,
    effectiveSpeed,
    handlePickFiles,
    input,
    inputExtensions,
    intelligenceOptions,
    isDragOver,
    isSubmitting,
    permissionMode,
    providerModels,
    showIntelligence,
    showSpeed,
    speedOptions,
    startChat,
    trimmedInput.length,
  ])

  return (
    <ChatPageShell contentWidth="full">
      <main
        className={isTerminalOpen
          ? 'start-chat-split-surface start-chat-split-surface--terminal-open'
          : 'start-chat-split-surface'}
        style={{
          ...chatSurfaceStyle,
          '--start-chat-terminal-height': `${terminalHeightPx}px`,
        } as React.CSSProperties}
      >
        <div className="start-chat-split-surface__stack">
          <h1 ref={logoRef} className="start-chat-split-surface__logo" aria-label="Sol">
            <SolLogoMark className="start-chat-split-surface__logo-mark" />
          </h1>
          <div ref={composerRef} className="start-chat-split-surface__composer">
            <BrowserShellChatComposerFrame
              dragHandlers={{
                onDragEnterCapture: handleDragEnter,
                onDragOverCapture: handleDragOver,
                onDragLeaveCapture: handleDragLeave,
                onDropCapture: handleDrop,
              }}
              fileInput={fileInput}
              inputContent={<ChatComposerCore controller={controller} />}
            />
          </div>
          <div className="start-chat-split-surface__project-row">
            <div className="newtab-menu-anchor">
              <button
                ref={projectTriggerRef}
                type="button"
                className="newtab-bottom-control newtab-project-control"
                onClick={() => setProjectDropdownOpen((open) => !open)}
                aria-expanded={projectDropdownOpen}
                aria-haspopup="menu"
                title={projectTriggerLabel}
              >
                <WorkspaceIcon
                  fallback={hasAttachedProject ? 'folder' : 'folder-plus'}
                  size={14}
                  strokeWidth={1.8}
                  workspace={attachedWorkspaceMetadata}
                />
                <span className="newtab-control-label">{projectTriggerLabel}</span>
                <ChevronDown size={14} strokeWidth={1.8} />
              </button>
              <ProjectDropdown
                isOpen={projectDropdownOpen}
                triggerRef={projectTriggerRef}
                recentProjects={recentProjects}
                attachedProjectPath={attachedProjectPath}
                attachedProjectLabel={attachedProjectLabel}
                onSelectRecentProject={handleSelectRecentProject}
                onPickProject={handlePickProject}
                onClearAttachedProject={handleClearProject}
                onDismiss={closeProjectDropdown}
              />
            </div>
            {attachedProjectPath ? (
              <ChatBranchDropdown
                copyToastContextKey={browserTabId}
                projectPath={attachedProjectPath}
              />
            ) : null}
          </div>
        </div>
        <ProjectTerminalDock
          allowHomeDirectory
          browserTabId={browserTabId}
          conversationId={terminalScopeId}
          height={terminalHeightPx}
          isOpen={isTerminalOpen}
          onClose={closeTerminalAndFocusChatInput}
          onHeightChange={setTerminalHeightPx}
          onPopOutTerminal={handlePopOutTerminal}
          projectLabel={terminalProjectLabel}
          projectPath={terminalProjectPath}
          scopeId={terminalScopeId}
        />
        {defaultBrowserPromptVisible ? (
          <section
            className="newtab-default-browser-prompt"
            aria-label="Default browser suggestion"
          >
            <div className="newtab-default-browser-copy">
              <span>Sol works best as your default browser</span>
            </div>
            <div className="newtab-default-browser-actions">
              <button
                type="button"
                className="newtab-default-browser-secondary"
                onClick={handleSetDefaultBrowser}
              >
                Try for 7 days
              </button>
              <button
                type="button"
                className="newtab-default-browser-primary"
                onClick={handleSetDefaultBrowser}
              >
                Set default
              </button>
              <button
                type="button"
                className="newtab-default-browser-dismiss"
                onClick={() => setDefaultBrowserPromptVisible(false)}
                aria-label="Dismiss default browser suggestion"
              >
                <X size={16} strokeWidth={1.8} />
              </button>
            </div>
          </section>
        ) : null}
      </main>
    </ChatPageShell>
  )
}
