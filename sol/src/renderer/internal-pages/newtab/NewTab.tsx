import React from 'react'
import {
  ArrowUp,
  ChevronDown,
  Cpu,
  FileText,
  GitBranch,
  Hand,
  Plus,
  ShieldCheck,
  ShieldQuestion,
  X,
  Zap,
} from 'lucide-react'
import { ImagePreviewCard, PageReferenceCard } from '@inspector/chat-ui/components'
import { createChatInputExtensions, PlanModeToggle, TipTapEditor } from '@inspector/chat-ui/composer'
import type { ChatAttachment } from '@inspector/contracts'

import {
  CHAT_PAGE,
  NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH,
  type NewtabGlobalSnapshot,
  type NewtabTabSnapshot,
} from '@shared/internal-pages/contracts/chat'
import { buildSolCoreTerminalPopoutPageUrl } from '@shared/internal-pages/urls'
import { BrowserShellMentionNode } from '@renderer/features/chat/input/browser-shell-mention-node'
import { extractMentionContextsFromJSON } from '@renderer/features/chat/input/browser-shell-mention-context'
import {
  browserShellSkillSuggestionPluginKey,
  createSkillSlashCommandSuggestion,
} from '@renderer/features/chat/input/browser-shell-skill-suggestion'
import { ProjectGitBlockedCheckoutModal } from '@renderer/features/project-git/components/project-git-blocked-checkout-modal'
import { ProjectGitBranchMenu } from '@renderer/features/project-git/components/project-git-branch-menu'
import { ProjectGitCommitCheckoutModal } from '@renderer/features/project-git/components/project-git-commit-checkout-modal'
import { ProjectGitCreateBranchModal } from '@renderer/features/project-git/components/project-git-create-branch-modal'
import {
  NEWTAB_GLOBAL_SNAPSHOT_CHANNEL,
  NEWTAB_TAB_SNAPSHOT_CHANNEL,
  sendNewtabAttachFiles,
  sendNewtabAttachProject,
  sendNewtabDefaultBrowserStatusRequest,
  sendNewtabOpenUrl,
  sendNewtabOpenUrlInSplit,
  sendNewtabRemoveProject,
  sendNewtabSelectRecentProject,
  sendNewtabSetDefaultBrowser,
  sendNewtabStartChat,
  type NewtabRecentProject,
} from '@shared/internal-pages/newtab-commands'
import Tooltip from '@renderer/components/native-tooltip'
import {
  ProjectTerminalDock,
  type ProjectTerminalDockHandle,
} from '@renderer/features/terminal/project-terminal-dock'
import { WorkspaceIcon } from '@renderer/features/workspaces/components/workspace-icon'
import {
  toRecentProjectWorkspaceOptions,
  workspaceMetadataWithFallback,
} from '@renderer/features/workspaces/lib/workspace-metadata'
import { applyInternalPageTheme } from '@renderer/lib/internal-pages/theme'
import { useContentViewPage } from '@renderer/lib/internal-pages/use-content-view-page'
import { NewtabMenuAnchor } from './components/newtab-menu-anchor'
import { NewtabModelMenu } from './components/newtab-model-menu'
import { ProjectDropdown } from './components/project-dropdown'
import { SolLogoMark } from './components/SolLogoMark'
import { logNewtabSplitDebug, summarizeDebugElement } from './debug-log'
import {
  DEFAULT_INTELLIGENCE_OPTION,
  DEFAULT_MODEL_OPTION,
  DEFAULT_SPEED_OPTION,
  NEWTAB_RUNTIME_PROVIDER,
  PERMISSION_OPTIONS,
  chatModeForLabel,
  clampIntelligenceForModelId,
  clampSpeedForModelId,
  compactModelLabel,
  defaultModelOptionForInferenceProvider,
  fastModelOptionsForInferenceProvider,
  intelligenceLabelForId,
  intelligenceOptionsForModelId,
  isPlanModeAvailableForAgent,
  modelIdForLabel,
  modelOptionsForInferenceProvider,
  otherModelOptionsForInferenceProvider,
  permissionModeForLabel,
  primaryModelOptionsForInferenceProvider,
  providerForAgent,
  shouldShowIntelligenceForModelId,
  speedOptionsForModelId,
  type IntelligenceOption,
  type ModeOption,
  type ModelOption,
  type PermissionOption,
  type SpeedOption,
} from './helpers/control-options'
import { withMenuClose } from './helpers/menu-callbacks'
import { useNewtabMenuState } from './use-newtab-menu-state'
import { handleNewtabAccentUpdate } from './use-newtab-accent-sync'
import { useNewtabSnapshot } from './use-newtab-snapshot'
import { useProjectBranchWorkflow } from '../shared/use-project-branch-workflow'

const PROJECT_TRIGGER_LABEL_FALLBACK = 'Work in a project'
const NEWTAB_INPUT_PLACEHOLDER = 'Ask anything. / for skills, @ for plugins or files'
const BRANCH_MENU_WIDTH = 296
const BRANCH_MENU_HEIGHT = 286
const MENU_VIEWPORT_PADDING = 8
const MENU_VERTICAL_GAP = 6
const NEWTAB_TERMINAL_HEIGHT_PX = 280

type NewtabAttachedFile = {
  id: string
  name: string
  previewUrl?: string
  previewObjectUrl?: boolean
  imageAttachment?: ChatAttachment
}

type NewtabEditorHandle = {
  commands: {
    focus: () => unknown
  }
  getHTML: () => string
  getJSON: () => unknown
  getText: () => string
  state: unknown
}

type DefaultBrowserPromptState = 'visible' | 'pending' | 'dismissed'

type NewtabSnapshotHandlers = {
  applyGlobalSnapshot: (snapshot: NewtabGlobalSnapshot | null | undefined) => void
  applyTabSnapshot: (snapshot: NewtabTabSnapshot | null | undefined) => void
}

function readNewtabModelCatalog(
  provider: NewtabGlobalSnapshot['defaultInferenceProvider'],
  _overridesIdentity: NewtabGlobalSnapshot['piRuntimeModelOverrides'],
) {
  return {
    defaultModelLabel: defaultModelOptionForInferenceProvider(provider),
    modelOptions: modelOptionsForInferenceProvider(provider),
    primaryModelOptions: primaryModelOptionsForInferenceProvider(provider),
    otherModelOptions: otherModelOptionsForInferenceProvider(provider),
    fastModelOptions: fastModelOptionsForInferenceProvider(provider),
  }
}

function createAttachedFileId(): string {
  return `newtab-file-${crypto.randomUUID()}`
}

function clampMenuPosition(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function getProjectLabel(projectPath: string): string {
  const normalized = projectPath.replace(/[\\/]+$/, '')
  return normalized.split(/[\\/]/).pop() || projectPath
}

function isImageAttachmentFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(file.name)
}

function createAttachedFilesFromNames(fileNames: string[]): NewtabAttachedFile[] {
  return fileNames
    .filter((fileName) => fileName.length > 0)
    .map((fileName) => ({
      id: createAttachedFileId(),
      name: fileName,
    }))
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
        return
      }
      reject(new Error('Failed to read dropped image attachment'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read dropped image attachment'))
    reader.readAsDataURL(file)
  })
}

async function createDroppedImageAttachment(file: File): Promise<ChatAttachment | null> {
  try {
    return {
      id: createAttachedFileId(),
      originalName: file.name || 'image',
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      createdAt: file.lastModified || Date.now(),
      dataUrl: await readFileAsDataUrl(file),
    }
  } catch (error) {
    console.warn('[newtab] failed to read dropped image attachment', file.name, error)
    return null
  }
}

async function createAttachedFilesFromDrop(fileList: FileList): Promise<NewtabAttachedFile[]> {
  const imageFiles = Array.from(fileList).filter(isImageAttachmentFile)
  const attachments = await Promise.all(
    imageFiles.map(async (file) => {
      const imageAttachment = await createDroppedImageAttachment(file)
      if (!imageAttachment) return null
      return {
        id: imageAttachment.id ?? createAttachedFileId(),
        name: file.name,
        previewUrl: URL.createObjectURL(file),
        previewObjectUrl: true,
        imageAttachment,
      }
    }),
  )
  return attachments.filter((attachment): attachment is NonNullable<typeof attachment> => Boolean(attachment))
}

function createAttachedFilesFromImageAttachments(
  imageAttachments: ChatAttachment[],
  fileNames: string[],
): NewtabAttachedFile[] {
  const imageNameCounts = new Map<string, number>()
  const imageCards = imageAttachments.map((attachment) => {
    const name = attachment.originalName || attachment.absolutePath?.split(/[\\/]/).pop() || 'image'
    imageNameCounts.set(name, (imageNameCounts.get(name) ?? 0) + 1)
    return {
      id: attachment.id ?? createAttachedFileId(),
      name,
      previewUrl: attachment.dataUrl,
      imageAttachment: attachment,
    }
  })

  const remainingFileNames = fileNames.filter((fileName) => {
    const count = imageNameCounts.get(fileName) ?? 0
    if (count <= 0) return true
    imageNameCounts.set(fileName, count - 1)
    return false
  })
  return [...imageCards, ...createAttachedFilesFromNames(remainingFileNames)]
}

function revokeAttachedFilePreview(attachment: NewtabAttachedFile): void {
  if (attachment.previewObjectUrl && attachment.previewUrl) {
    URL.revokeObjectURL(attachment.previewUrl)
  }
}

function dragEventContainsFiles(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false
  if (Array.from(dataTransfer.types).includes('Files')) return true
  if (Array.from(dataTransfer.items).some((item) => item.kind === 'file')) return true
  return dataTransfer.files.length > 0
}

function isDragEventInsideCurrentTarget(event: React.DragEvent<HTMLElement>): boolean {
  const rect = event.currentTarget.getBoundingClientRect()
  return (
    event.clientX >= rect.left
    && event.clientX <= rect.right
    && event.clientY >= rect.top
    && event.clientY <= rect.bottom
  )
}

function renderPermissionOptionIcon(option: PermissionOption): React.ReactNode {
  switch (option) {
    case 'Default permissions':
      return <Hand size={14} strokeWidth={1.8} />
    case 'Ask every time':
      return <ShieldQuestion size={14} strokeWidth={1.8} />
    case 'Auto approve':
      return <ShieldCheck size={14} strokeWidth={1.8} />
  }
}

export default function NewTab() {
  const snapshotHandlersRef = React.useRef<NewtabSnapshotHandlers | null>(null)
  const terminalDockRef = React.useRef<ProjectTerminalDockHandle | null>(null)
  const { info, post } = useContentViewPage(CHAT_PAGE, {
    'theme:changed': ({ theme }) => {
      applyInternalPageTheme(theme)
    },
    'profiles:updated': ({ colorHex, offTheRecord }) => {
      handleNewtabAccentUpdate({ colorHex, offTheRecord })
    },
    'newtab:focus-input': () => {
      window.requestAnimationFrame(() => {
        inputRef.current?.commands.focus()
      })
    },
    'newtab:toggle-terminal': () => {
      toggleTerminal()
    },
    'terminal:new-tab': () => {
      terminalDockRef.current?.newTerminal()
    },
    'terminal:close-tab': () => {
      terminalDockRef.current?.closeActiveTerminalTab()
    },
    'file-attachment:updated': ({ fileNames, imageAttachments }) => {
      replaceAttachedFiles(createAttachedFilesFromImageAttachments(imageAttachments ?? [], fileNames))
    },
    'project-branches:updated': (payload) => {
      handleProjectBranchesUpdated(payload)
    },
    'newtab:default-browser-status': ({ isDefault, canPrompt }) => {
      console.info('[newtab:default-browser] status', { isDefault, canPrompt })
      setDefaultBrowserPromptState((current) => {
        if (isDefault || !canPrompt) return 'dismissed'
        if (current === 'pending') return 'visible'
        return current
      })
    },
    [NEWTAB_GLOBAL_SNAPSHOT_CHANNEL]: (payload) => {
      snapshotHandlersRef.current?.applyGlobalSnapshot(payload)
    },
    [NEWTAB_TAB_SNAPSHOT_CHANNEL]: (payload) => {
      snapshotHandlersRef.current?.applyTabSnapshot(payload)
    },
  })

  const {
    global,
    tab,
    setProjectAttachment,
    suggestionLoader,
    applyGlobalSnapshot,
    applyTabSnapshot,
  } = useNewtabSnapshot(info)
  snapshotHandlersRef.current = { applyGlobalSnapshot, applyTabSnapshot }
  const projectAttachment = tab.projectAttachment
  const recentProjects = global.recentProjects
  const agent = global.defaultChatAgent
  const defaultInferenceProvider = global.defaultInferenceProvider
  const [query, setQuery] = React.useState('')
  const [attachedFiles, setAttachedFiles] = React.useState<NewtabAttachedFile[]>([])
  const [permissionLabel, setPermissionLabel] = React.useState<PermissionOption>(PERMISSION_OPTIONS[0])
  const [modelLabel, setModelLabel] = React.useState<ModelOption>(DEFAULT_MODEL_OPTION)
  const [intelligenceLevel, setIntelligenceLevel] =
    React.useState<IntelligenceOption>(DEFAULT_INTELLIGENCE_OPTION)
  const [speed, setSpeed] = React.useState<SpeedOption>(DEFAULT_SPEED_OPTION)
  const [modeLabel, setModeLabel] = React.useState<ModeOption>('Agent')
  const [isFileDragOver, setIsFileDragOver] = React.useState(false)
  const [isTerminalOpen, setIsTerminalOpen] = React.useState(false)
  const [terminalHeightPx, setTerminalHeightPx] = React.useState(NEWTAB_TERMINAL_HEIGHT_PX)
  const [defaultBrowserPromptState, setDefaultBrowserPromptState] =
    React.useState<DefaultBrowserPromptState>('visible')
  const [fallbackTerminalId] = React.useState(() => `newtab-terminal-${crypto.randomUUID()}`)
  const attachedFilesRef = React.useRef<NewtabAttachedFile[]>([])
  const isPlanModeAvailable = isPlanModeAvailableForAgent(agent)
  // Plan mode falls back to Agent when the active agent can't plan. Derived
  // during render rather than corrected via effect, so there is no stale frame.
  const effectiveModeLabel: ModeOption = isPlanModeAvailable ? modeLabel : 'Agent'
  // Memoize the provider's model lists so they keep stable identities across
  // renders (the model menu props and the derived effectiveModelLabel depend on
  // them). The runtime catalog is mutated in place when settings override a
  // provider's models; global.piRuntimeModelOverrides changes identity on each
  // host snapshot, which is exactly when that catalog can change.
  const {
    defaultModelLabel,
    modelOptions,
    primaryModelOptions,
    otherModelOptions,
    fastModelOptions,
  } = React.useMemo(
    () => readNewtabModelCatalog(defaultInferenceProvider, global.piRuntimeModelOverrides),
    [defaultInferenceProvider, global.piRuntimeModelOverrides],
  )
  // When the inference provider changes the stored label may no longer be a
  // valid option; fall back to the provider default. Deriving keeps the user's
  // choice when it is still valid and avoids the render-then-correct effect.
  const effectiveModelLabel = modelOptions.includes(modelLabel) ? modelLabel : defaultModelLabel
  const runtimeModelId = React.useMemo(
    () => modelIdForLabel(defaultInferenceProvider, effectiveModelLabel),
    [defaultInferenceProvider, effectiveModelLabel],
  )
  const intelligenceOptions = React.useMemo(
    () => intelligenceOptionsForModelId(runtimeModelId),
    [runtimeModelId],
  )
  const speedOptions = React.useMemo(
    () => speedOptionsForModelId(runtimeModelId),
    [runtimeModelId],
  )
  const showIntelligence = shouldShowIntelligenceForModelId(runtimeModelId)
  const showSpeed = speedOptions.some((option) => option.id === 'fast')
  const selectedModelSupportsFastMode = fastModelOptions.includes(effectiveModelLabel)
  // Intelligence/speed are clamped to whatever the active model supports.
  // Derived during render so a model change can't leave an out-of-range value
  // on screen for a frame; the select handlers and submit clamp on write too.
  const effectiveIntelligenceLevel = clampIntelligenceForModelId(runtimeModelId, intelligenceLevel)
  const effectiveSpeed = clampSpeedForModelId(runtimeModelId, speed)
  React.useEffect(() => {
    attachedFilesRef.current = attachedFiles
  }, [attachedFiles])
  React.useEffect(() => {
    return () => {
      attachedFilesRef.current.forEach(revokeAttachedFilePreview)
    }
  }, [])
  const logoRef = React.useRef<HTMLHeadingElement | null>(null)
  const inputRef = React.useRef<NewtabEditorHandle | null>(null)
  const projectTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const branchTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const [branchMenuStyle, setBranchMenuStyle] = React.useState<React.CSSProperties | null>(null)
  const [modelMenuFocusRequest, setModelMenuFocusRequest] = React.useState(0)
  const { activeMenu, cardRef, portalOwnerId, toggleMenu, closeMenu } = useNewtabMenuState()
  const hasAttachedProject = Boolean(projectAttachment.projectLabel || projectAttachment.projectPath)
  const projectAttachmentPath = projectAttachment.projectPath === NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH
    ? null
    : projectAttachment.projectPath
  const branchWorkflowProjectPath = projectAttachmentPath
    ?? (hasAttachedProject ? NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH : null)
  const logProjectTriggerEvent = React.useCallback((
    event: React.MouseEvent<HTMLButtonElement> | React.PointerEvent<HTMLButtonElement>,
  ) => {
    logNewtabSplitDebug('project-trigger', 'H9', event.type, {
      activeMenu,
      portalOwnerId,
      button: 'button' in event ? event.button : null,
      clientX: Math.round(event.clientX),
      clientY: Math.round(event.clientY),
      isTrusted: event.nativeEvent.isTrusted,
      target: summarizeDebugElement(event.target),
      currentTarget: summarizeDebugElement(event.currentTarget),
      elementFromPoint: summarizeDebugElement(document.elementFromPoint(event.clientX, event.clientY)),
      trigger: summarizeDebugElement(projectTriggerRef.current),
    })
  }, [activeMenu, portalOwnerId])
  const {
    branchOptions,
    branchNames,
    pendingBranchName,
    branchError,
    createBranchOpen,
    newBranchName,
    blockedCheckout,
    isCommitModalOpen,
    isCommitting,
    commitError,
    currentBranch,
    isCreatingBranch,
    setNewBranchName,
    handleProjectBranchesUpdated,
    resetProjectBranches,
    refreshBranches,
    selectBranch,
    openCreateBranch,
    closeCreateBranch,
    submitCreateBranch,
    openCommitFlow,
    closeBlockedCheckout,
    commitAndSwitchBranch,
  } = useProjectBranchWorkflow({
    projectPath: branchWorkflowProjectPath,
    post,
    isBranchMenuOpen: activeMenu === 'branch',
    closeMenu,
  })

  React.useEffect(() => {
    post('newtab:ready', { url: info?.url ?? null })
    console.info('[newtab:default-browser] request-status', {
      url: info?.url ?? null,
    })
    sendNewtabDefaultBrowserStatusRequest(post)
  }, [info, post])

  const trimmedQuery = query.trim()
  const hasTyped = trimmedQuery.length > 0
  const editorExtensions = React.useMemo(() => createChatInputExtensions({
    placeholder: NEWTAB_INPUT_PLACEHOLDER,
    slashCommandSuggestion: createSkillSlashCommandSuggestion(suggestionLoader),
    mentionNodeView: BrowserShellMentionNode,
    enableSlashCommands: true,
  }), [suggestionLoader])
  const hasAttachedFiles = attachedFiles.length > 0
  const attachedRecentProject = React.useMemo(
    () => recentProjects.find((project) => project.path === projectAttachmentPath) ?? null,
    [projectAttachmentPath, recentProjects],
  )
  const projectAttachmentWorkspace = React.useMemo(
    () => workspaceMetadataWithFallback(projectAttachment, attachedRecentProject),
    [attachedRecentProject, projectAttachment],
  )
  const projectTriggerLabel = projectAttachment.projectLabel ?? PROJECT_TRIGGER_LABEL_FALLBACK
  const terminalProjectPath = projectAttachment.projectPath ?? null
  const terminalProjectLabel = projectAttachment.projectLabel
    ?? (projectAttachment.projectPath ? getProjectLabel(projectAttachment.projectPath) : 'Home')
  const newtabTerminalId = tab.browserTabId !== null
    ? `newtab-terminal-tab-${tab.browserTabId}`
    : fallbackTerminalId
  const showBranchControl = hasAttachedProject && Boolean(currentBranch)

  // The newtab prompt always seeds a chat. URL navigation belongs to the
  // address bar at the top of the window — routing it from here too caused
  // the input to fire both a chat and a Google search for the same submit.
  const togglePlanMode = React.useCallback(() => {
    if (!isPlanModeAvailable) return false
    setModeLabel((current) => (current === 'Plan' ? 'Agent' : 'Plan'))
    closeMenu()
    return true
  }, [closeMenu, isPlanModeAvailable])

  const prepareLogoExitAnimation = React.useCallback(() => {
    const logo = logoRef.current
    const logoMark = logo?.querySelector<HTMLElement>('.newtab-title-logo')
    if (!logo || !logoMark) return () => {}

    const rect = logoMark.getBoundingClientRect()
    const ghost = document.createElement('div')
    const clone = logoMark.cloneNode(true) as HTMLElement
    const computedStyle = window.getComputedStyle(logoMark)

    ghost.className = 'newtab-title-logo-ghost'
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
      ghost.classList.add('newtab-title-logo-ghost--running')
      window.setTimeout(removeGhost, 700)
    }
  }, [])

  const handleSubmit = React.useCallback(
    (event?: React.FormEvent) => {
      event?.preventDefault()
      const editor = inputRef.current
      const prompt = (editor?.getText() ?? query).trim()
      const mentionContexts = editor ? extractMentionContextsFromJSON(editor.getJSON()) : []
      const htmlContent = editor?.getHTML()
      const imageAttachments = attachedFiles
        .map((attachment) => attachment.imageAttachment)
        .filter((attachment): attachment is ChatAttachment => Boolean(attachment))
      if (!prompt && mentionContexts.length === 0) return
      const composerRect = cardRef.current?.getBoundingClientRect()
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
      const startLogoExitAnimation = prepareLogoExitAnimation()
      sendNewtabStartChat(post, prompt, {
        provider: providerForAgent(agent) ?? NEWTAB_RUNTIME_PROVIDER,
        model: runtimeModelId,
        intelligenceLevel: effectiveIntelligenceLevel,
        speed: effectiveSpeed,
        permissionMode: permissionModeForLabel(permissionLabel),
        chatMode: chatModeForLabel(effectiveModeLabel),
      }, mentionContexts, htmlContent, imageAttachments)
      window.requestAnimationFrame(startLogoExitAnimation)
    },
    [
      agent,
      attachedFiles,
      cardRef,
      effectiveIntelligenceLevel,
      effectiveModeLabel,
      effectiveSpeed,
      permissionLabel,
      post,
      prepareLogoExitAnimation,
      query,
      runtimeModelId,
    ],
  )

  const handleEditorKeyDown = React.useCallback((event: KeyboardEvent) => {
    if (event.key === 'Tab' && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (!togglePlanMode()) return false
      event.preventDefault()
      event.stopPropagation()
      return true
    }

    if (event.key !== 'Enter' || event.shiftKey) return false
    // If the `/` skill suggestion menu is open, let the suggestion
    // plugin handle Enter (insert the highlighted skill). Otherwise
    // we'd intercept Enter via editorProps.handleKeyDown before the
    // plugin sees it and submit a stray `/` as the prompt.
    const editorState = inputRef.current?.state as
      | Parameters<typeof browserShellSkillSuggestionPluginKey.getState>[0]
      | undefined
    const skillSuggestionState = editorState
      ? browserShellSkillSuggestionPluginKey.getState(editorState)
      : null
    if (skillSuggestionState?.active === true) return false
    event.preventDefault()
    handleSubmit()
    return true
  }, [handleSubmit, togglePlanMode])

  const handleAttachProject = React.useCallback(() => {
    sendNewtabAttachProject(post)
    closeMenu()
  }, [closeMenu, post])

  const handleRemoveProject = React.useCallback(() => {
    setProjectAttachment({
      projectPath: null,
      projectLabel: null,
      workspaceKind: null,
      workspaceId: null,
      sourceProjectPath: null,
    })
    resetProjectBranches({ closeCreateBranch: true })
    sendNewtabRemoveProject(post)
    closeMenu()
  }, [closeMenu, post, resetProjectBranches, setProjectAttachment])

  const handleSelectRecentProject = React.useCallback(
    (project: NewtabRecentProject) => {
      const workspaceOptions = toRecentProjectWorkspaceOptions(project)
      setProjectAttachment({
        projectPath: project.path,
        projectLabel: project.name,
        workspaceKind: workspaceOptions.kind ?? null,
        workspaceId: workspaceOptions.workspaceId ?? null,
        sourceProjectPath: workspaceOptions.sourceProjectPath ?? null,
      })
      sendNewtabSelectRecentProject(post, {
        path: project.path,
        label: project.name,
        ...workspaceOptions,
      })
      closeMenu()
    },
    [closeMenu, post, setProjectAttachment],
  )

  const handleFileAttachClick = React.useCallback(() => {
    sendNewtabAttachFiles(post)
  }, [post])

  const handleSetDefaultBrowserClick = React.useCallback(() => {
    console.info('[newtab:default-browser] set-default-click', {
      bridgeReady: Boolean(info),
      internalPageUrl: info?.url ?? null,
      promptState: defaultBrowserPromptState,
    })
    setDefaultBrowserPromptState('pending')
    sendNewtabSetDefaultBrowser(post)
  }, [defaultBrowserPromptState, info, post])

  const focusInput = React.useCallback(() => {
    window.requestAnimationFrame(() => {
      inputRef.current?.commands.focus()
    })
  }, [])

  const closeTerminalAndFocusInput = React.useCallback(() => {
    setIsTerminalOpen(false)
    focusInput()
  }, [focusInput])

  const toggleTerminal = React.useCallback(() => {
    closeMenu()
    setIsTerminalOpen((current) => {
      const next = !current
      if (!next) focusInput()
      return next
    })
  }, [closeMenu, focusInput])

  React.useEffect(() => {
    const handleToggleTerminalEvent = () => {
      toggleTerminal()
    }
    window.addEventListener('newtab:toggle-terminal', handleToggleTerminalEvent)
    return () => {
      window.removeEventListener('newtab:toggle-terminal', handleToggleTerminalEvent)
    }
  }, [toggleTerminal])

  const buildTerminalPopoutUrl = React.useCallback((terminalInstanceId: string) => (
    buildSolCoreTerminalPopoutPageUrl({
      scopeId: newtabTerminalId,
      conversationId: newtabTerminalId,
      terminalInstanceId,
      projectPath: terminalProjectPath,
      projectLabel: terminalProjectLabel,
      allowHomeDirectory: true,
    })
  ), [
    newtabTerminalId,
    terminalProjectLabel,
    terminalProjectPath,
  ])

  const handlePopOutTerminal = React.useCallback((terminalInstanceId: string) => {
    sendNewtabOpenUrl(post, buildTerminalPopoutUrl(terminalInstanceId))
  }, [
    buildTerminalPopoutUrl,
    post,
  ])

  const handleOpenTerminalInSplit = React.useCallback((terminalInstanceId: string) => {
    sendNewtabOpenUrlInSplit(post, buildTerminalPopoutUrl(terminalInstanceId))
  }, [
    buildTerminalPopoutUrl,
    post,
  ])

  const handleTerminalFocusChange = React.useCallback((focused: boolean) => {
    post('terminal:focus-changed', { focused })
  }, [post])

  const replaceAttachedFiles = React.useCallback((nextAttachments: NewtabAttachedFile[]) => {
    attachedFilesRef.current.forEach(revokeAttachedFilePreview)
    attachedFilesRef.current = nextAttachments
    setAttachedFiles(nextAttachments)
  }, [])

  const removeAttachedFile = React.useCallback((attachmentId: string) => {
    setAttachedFiles((current) => {
      const attachment = current.find((candidate) => candidate.id === attachmentId)
      if (attachment) {
        revokeAttachedFilePreview(attachment)
      }
      const nextAttachments = current.filter((candidate) => candidate.id !== attachmentId)
      attachedFilesRef.current = nextAttachments
      return nextAttachments
    })
  }, [])

  const handleFileDragEnter = React.useCallback((event: React.DragEvent<HTMLElement>) => {
    if (!dragEventContainsFiles(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
    closeMenu()
    setIsFileDragOver(true)
  }, [closeMenu])

  const handleFileDragOver = React.useCallback((event: React.DragEvent<HTMLElement>) => {
    if (!dragEventContainsFiles(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
    setIsFileDragOver(true)
  }, [])

  const handleFileDragLeave = React.useCallback((event: React.DragEvent<HTMLElement>) => {
    if (!dragEventContainsFiles(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    if (!isDragEventInsideCurrentTarget(event)) {
      setIsFileDragOver(false)
    }
  }, [])

  const handleFileDrop = React.useCallback((event: React.DragEvent<HTMLElement>) => {
    if (!dragEventContainsFiles(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    const fileList = event.dataTransfer.files
    setIsFileDragOver(false)
    void createAttachedFilesFromDrop(fileList).then((nextAttachments) => {
      if (nextAttachments.length > 0) {
        replaceAttachedFiles(nextAttachments)
      }
    })
  }, [replaceAttachedFiles])

  const selectPermission = React.useCallback((next: PermissionOption) => {
    withMenuClose(setPermissionLabel, closeMenu)(next)
  }, [closeMenu])
  const selectModel = React.useCallback((next: ModelOption) => {
    setModelLabel(next)
    const nextRuntimeModelId = modelIdForLabel(defaultInferenceProvider, next)
    setIntelligenceLevel((current) => clampIntelligenceForModelId(nextRuntimeModelId, current))
    setSpeed((current) => clampSpeedForModelId(nextRuntimeModelId, current))
    closeMenu()
  }, [closeMenu, defaultInferenceProvider])
  const selectIntelligence = React.useCallback((next: IntelligenceOption) => {
    withMenuClose(setIntelligenceLevel, closeMenu)(clampIntelligenceForModelId(runtimeModelId, next))
  }, [closeMenu, runtimeModelId])
  const selectSpeed = React.useCallback((next: SpeedOption) => {
    withMenuClose(setSpeed, closeMenu)(clampSpeedForModelId(runtimeModelId, next))
  }, [closeMenu, runtimeModelId])

  const openModelMenuForKeyboard = React.useCallback(() => {
    if (activeMenu !== 'model') toggleMenu('model')
    setModelMenuFocusRequest((request) => request + 1)
  }, [activeMenu, toggleMenu])

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return
      if (event.key.toLowerCase() !== 'm') return

      event.preventDefault()
      openModelMenuForKeyboard()
    }

    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  }, [openModelMenuForKeyboard])

  const toggleBranchMenu = React.useCallback(() => {
    refreshBranches()
    toggleMenu('branch')
  }, [refreshBranches, toggleMenu])

  const updateBranchMenuPosition = React.useCallback(() => {
    const trigger = branchTriggerRef.current
    if (!trigger) {
      setBranchMenuStyle(null)
      return
    }

    const rect = trigger.getBoundingClientRect()
    const maxHeight = Math.max(72, window.innerHeight - (MENU_VIEWPORT_PADDING * 2))
    const visibleHeight = Math.min(BRANCH_MENU_HEIGHT, maxHeight)
    setBranchMenuStyle({
      position: 'fixed',
      left: clampMenuPosition(rect.left, MENU_VIEWPORT_PADDING, window.innerWidth - BRANCH_MENU_WIDTH - MENU_VIEWPORT_PADDING),
      right: 'auto',
      top: clampMenuPosition(
        rect.bottom + MENU_VERTICAL_GAP,
        MENU_VIEWPORT_PADDING,
        window.innerHeight - visibleHeight - MENU_VIEWPORT_PADDING,
      ),
      width: BRANCH_MENU_WIDTH,
      maxHeight,
      overflowY: 'auto',
    })
  }, [])

  React.useLayoutEffect(() => {
    if (activeMenu !== 'branch') {
      setBranchMenuStyle(null)
      return undefined
    }

    updateBranchMenuPosition()
    window.addEventListener('resize', updateBranchMenuPosition)
    window.addEventListener('scroll', updateBranchMenuPosition, true)
    return () => {
      window.removeEventListener('resize', updateBranchMenuPosition)
      window.removeEventListener('scroll', updateBranchMenuPosition, true)
    }
  }, [activeMenu, updateBranchMenuPosition])

  const modelTriggerLabel = compactModelLabel(effectiveModelLabel)
  const intelligenceTriggerLabel = intelligenceLabelForId(effectiveIntelligenceLevel)
  const newtabCardClassName = [
    'newtab-card',
    hasAttachedFiles ? 'newtab-card--has-attachments' : null,
  ].filter(Boolean).join(' ')
  const newtabRootClassName = [
    'newtab-root',
    isTerminalOpen ? 'newtab-root--terminal-open' : null,
  ].filter(Boolean).join(' ')

  return (
    <main
      className={newtabRootClassName}
      style={{
        '--newtab-terminal-height': `${terminalHeightPx}px`,
      } as React.CSSProperties}
    >
      <div className="newtab-stack">
        <h1 ref={logoRef} className="newtab-title newtab-title--logo" aria-label="Sol">
          <SolLogoMark className="newtab-title-logo" />
        </h1>

        <form className="newtab-card-wrap" onSubmit={handleSubmit}>
          <div className="newtab-halo" aria-hidden="true" />
          <div ref={cardRef} className={newtabCardClassName}>
            <div
              className="newtab-composer-shell"
              data-newtab-file-drop-active={isFileDragOver ? 'true' : undefined}
              onDragEnter={handleFileDragEnter}
              onDragOver={handleFileDragOver}
              onDragLeave={handleFileDragLeave}
              onDrop={handleFileDrop}
            >
              {hasAttachedFiles ? (
                <div className="newtab-attachment-strip" data-newtab-attachment-cards="">
                  {attachedFiles.map((attachment) => (
                    attachment.previewUrl ? (
                      <ImagePreviewCard
                        key={attachment.id}
                        src={attachment.previewUrl}
                        alt={attachment.name}
                        onRemove={() => removeAttachedFile(attachment.id)}
                      />
                    ) : (
                      <PageReferenceCard
                        key={attachment.id}
                        title={attachment.name}
                        subtitle="File attachment"
                        icon={<FileText size={18} strokeWidth={1.8} />}
                        onRemove={() => removeAttachedFile(attachment.id)}
                      />
                    )
                  ))}
                </div>
              ) : null}

                  <div className="newtab-input-row">
                    <div className="newtab-tiptap-wrap">
                      <TipTapEditor
                        extensions={editorExtensions}
                        value={query}
                        onChange={setQuery}
                        onKeyDown={handleEditorKeyDown}
                        onEditorReady={(editor) => {
                          inputRef.current = editor as NewtabEditorHandle
                          window.requestAnimationFrame(() => {
                            editor.commands.focus()
                          })
                        }}
                        placeholder={NEWTAB_INPUT_PLACEHOLDER}
                        className="newtab-input newtab-tiptap-editor"
                      />
                    </div>
                  </div>

                  <div className="newtab-input-controls">
                    <div className="newtab-input-controls-left">
                      <button
                        type="button"
                        className="newtab-icon-button newtab-context-button"
                        onClick={handleFileAttachClick}
                        aria-label={hasAttachedFiles ? 'Add more files' : 'Add context'}
                      >
                        <Plus size={17} strokeWidth={1.8} />
                      </button>

                      <NewtabMenuAnchor
                        isOpen={activeMenu === 'permissions'}
                        options={PERMISSION_OPTIONS}
                        selectedValue={permissionLabel}
                        menuId="permissions"
                        portalOwnerId={portalOwnerId}
                        getOptionIcon={renderPermissionOptionIcon}
                        onSelect={selectPermission}
                      >
                        <button
                          type="button"
                          className="newtab-control-pill newtab-permission-pill"
                          onClick={() => toggleMenu('permissions')}
                          aria-expanded={activeMenu === 'permissions'}
                        >
                          {renderPermissionOptionIcon(permissionLabel)}
                          <span className="newtab-control-label">{permissionLabel}</span>
                          <ChevronDown size={14} strokeWidth={1.8} />
                        </button>
                      </NewtabMenuAnchor>
                    </div>

                    <div className="newtab-input-controls-right">
                      {effectiveModeLabel === 'Plan' ? (
                        <PlanModeToggle
                          active
                          disabled={!isPlanModeAvailable}
                          className="newtab-plan-toggle-pill"
                          onToggle={togglePlanMode}
                        />
                      ) : null}

                      <NewtabModelMenu
                        isOpen={activeMenu === 'model'}
                        modelLabel={effectiveModelLabel}
                        primaryModelOptions={primaryModelOptions}
                        otherModelOptions={otherModelOptions}
                        fastModelOptions={fastModelOptions}
                        intelligenceLevel={effectiveIntelligenceLevel}
                        intelligenceOptions={intelligenceOptions}
                        showIntelligence={showIntelligence}
                        speed={effectiveSpeed}
                        speedOptions={speedOptions}
                        showSpeed={showSpeed}
                        onSelectModel={selectModel}
                        onSelectIntelligence={selectIntelligence}
                        onSelectSpeed={selectSpeed}
                        focusRequest={modelMenuFocusRequest}
                      >
                        <Tooltip title="Select model" shortcut="⌃⇧M" placement="above">
                          <button
                            type="button"
                            className="newtab-model-pill newtab-model-selector-pill"
                            onClick={() => toggleMenu('model')}
                            onKeyDown={(event) => {
                              if (event.key !== 'ArrowDown' && event.key !== 'Enter' && event.key !== ' ') return
                              event.preventDefault()
                              openModelMenuForKeyboard()
                            }}
                            aria-expanded={activeMenu === 'model'}
                            aria-keyshortcuts="Control+Shift+M"
                          >
                            {selectedModelSupportsFastMode ? (
                              <Zap size={15} strokeWidth={2.1} fill="currentColor" />
                            ) : (
                              <Cpu size={15} strokeWidth={2} />
                            )}
                            <span>{modelTriggerLabel}</span>
                            {showIntelligence ? (
                              <span className="newtab-model-intelligence-label">{intelligenceTriggerLabel}</span>
                            ) : null}
                            <ChevronDown size={14} strokeWidth={1.8} />
                          </button>
                        </Tooltip>
                      </NewtabModelMenu>

                      <button
                        type="submit"
                        className="newtab-submit"
                        disabled={!hasTyped}
                        aria-label="Submit"
                      >
                        <ArrowUp size={20} strokeWidth={2.2} />
                      </button>
                    </div>
                  </div>
            </div>
            <div className="newtab-controls">
              <div className="newtab-menu-anchor">
                <button
                  ref={projectTriggerRef}
                  type="button"
                  className="newtab-bottom-control newtab-project-control"
                  onPointerDown={logProjectTriggerEvent}
                  onMouseDown={logProjectTriggerEvent}
                  onClick={(event) => {
                    logProjectTriggerEvent(event)
                    toggleMenu('project')
                  }}
                  aria-expanded={activeMenu === 'project'}
                  aria-haspopup="menu"
                  title={projectTriggerLabel}
                >
                  <WorkspaceIcon
                    fallback={hasAttachedProject ? 'folder' : 'folder-plus'}
                    size={14}
                    strokeWidth={1.8}
                    workspace={projectAttachmentWorkspace}
                  />
                  <span className="newtab-control-label">{projectTriggerLabel}</span>
                  <ChevronDown size={14} strokeWidth={1.8} />
                </button>
                <ProjectDropdown
                  isOpen={activeMenu === 'project'}
                  triggerRef={projectTriggerRef}
                  recentProjects={recentProjects}
                  attachedProjectPath={projectAttachment.projectPath}
                  attachedProjectLabel={projectAttachment.projectLabel}
                  menuId="project"
                  portalOwnerId={portalOwnerId}
                  onSelectRecentProject={handleSelectRecentProject}
                  onPickProject={handleAttachProject}
                  onClearAttachedProject={handleRemoveProject}
                  onDismiss={closeMenu}
                />
              </div>

              {showBranchControl && currentBranch ? (
                <div className="newtab-menu-anchor">
                  <button
                    ref={branchTriggerRef}
                    type="button"
                    className="newtab-bottom-control"
                    onClick={toggleBranchMenu}
                    aria-expanded={activeMenu === 'branch'}
                    aria-haspopup="menu"
                  >
                    <GitBranch size={15} strokeWidth={1.8} />
                    <span>{currentBranch}</span>
                    <ChevronDown size={14} strokeWidth={1.8} />
                  </button>
                  {activeMenu === 'branch' ? (
                    <ProjectGitBranchMenu
                      branches={branchOptions}
                      classPrefix="newtab-branch"
                      currentBranch={currentBranch}
                      pendingBranchName={pendingBranchName}
                      style={branchMenuStyle ?? undefined}
                      onSelect={selectBranch}
                      onCreateBranch={openCreateBranch}
                      onClose={closeMenu}
                      onRetry={refreshBranches}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </form>

        {branchError && !createBranchOpen && !blockedCheckout ? (
          <div className="newtab-branch-error" role="status">
            {branchError}
          </div>
        ) : null}

        {createBranchOpen ? (
          <ProjectGitCreateBranchModal
            branchNames={branchNames}
            classPrefix="newtab-branch"
            value={newBranchName}
            error={branchError}
            isCreating={isCreatingBranch}
            onChange={setNewBranchName}
            onClose={closeCreateBranch}
            onSubmit={submitCreateBranch}
          />
        ) : null}

        {blockedCheckout && !isCommitModalOpen ? (
          <ProjectGitBlockedCheckoutModal
            branchName={blockedCheckout.branchName}
            classPrefix="newtab-branch"
            error={blockedCheckout.error}
            onClose={closeBlockedCheckout}
            onCommitAndSwitch={openCommitFlow}
          />
        ) : null}

        {blockedCheckout && isCommitModalOpen ? (
          <ProjectGitCommitCheckoutModal
            branchName={blockedCheckout.branchName}
            classPrefix="newtab-branch"
            error={blockedCheckout.error}
            isCommitting={isCommitting}
            commitError={commitError}
            onClose={closeBlockedCheckout}
            onCommit={commitAndSwitchBranch}
          />
        ) : null}
      </div>
      <ProjectTerminalDock
        ref={terminalDockRef}
        allowHomeDirectory
        conversationId={newtabTerminalId}
        height={terminalHeightPx}
        isOpen={isTerminalOpen}
        onClose={closeTerminalAndFocusInput}
        onHeightChange={setTerminalHeightPx}
        onOpenTerminalInSplit={handleOpenTerminalInSplit}
        onPopOutTerminal={handlePopOutTerminal}
        onTerminalFocusChange={handleTerminalFocusChange}
        projectLabel={terminalProjectLabel}
        projectPath={terminalProjectPath}
        scopeId={newtabTerminalId}
      />
      {defaultBrowserPromptState !== 'dismissed' ? (
        <section className="newtab-default-browser-prompt" aria-label="Default browser suggestion">
          <div className="newtab-default-browser-copy">
            <span>Sol works best as your default browser</span>
          </div>
          <div className="newtab-default-browser-actions">
            <button
              type="button"
              className="newtab-default-browser-secondary"
              onClick={handleSetDefaultBrowserClick}
              disabled={defaultBrowserPromptState === 'pending'}
            >
              Try for 7 days
            </button>
            <button
              type="button"
              className="newtab-default-browser-primary"
              onClick={handleSetDefaultBrowserClick}
              disabled={defaultBrowserPromptState === 'pending'}
            >
              Set default
            </button>
            <button
              type="button"
              className="newtab-default-browser-dismiss"
              onClick={() => setDefaultBrowserPromptState('dismissed')}
              aria-label="Dismiss default browser suggestion"
            >
              <X size={16} strokeWidth={1.8} />
            </button>
          </div>
        </section>
      ) : null}
    </main>
  )
}
