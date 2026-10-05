import type { OmnibarDefaultAction, OmnibarOverlaySuggestion } from '@shared/omnibar-overlay/contracts'
import { buildRadiusCoreTerminalPopoutPageUrl, NEWTAB_URL } from '@shared/internal-pages/urls'
import type { NativeBrowserShellTabsSourceSnapshot } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import { isChatComposerSurfaceUrl } from '@renderer/features/tabs/lib/active-guest-focus'
import { browserShellTabExtrasFromMetadata, type BrowserShellTabExtras } from '@renderer/features/tabs/state/tab-extras-store'
import type { ProjectRecord } from '@renderer/features/chat/context/chat-conversations-state'
import { projectIdForRootPath } from '@renderer/features/chat/lib/chat-project-domain'
import { isProjectFolderTabGroup } from '@renderer/features/tabs/groups/tab-groups'

type OmnibarProject = Pick<BrowserShellTabExtras,
  'profileId' | 'projectLabel' | 'persistenceRootPath' | 'workspaceKind' | 'workspaceId' | 'sourceProjectPath'> & {
  projectPath: string
}

export interface OmnibarProjectActions {
  readTabExtras: (tabId: number) => BrowserShellTabExtras | undefined
  readProject?: (projectId: string) => ProjectRecord | undefined
  startChatInCurrentTab: (options: { browserTabId: number }) => Promise<number | null>
  attachProject: (tabId: number, project: OmnibarProject) => void
}

export const CONTACT_TEAM_URL = 'https://radiusbrowser.com/get-help'

export interface OmnibarDefaultActionContext {
  anchorTabId: number | null
  groupId: string | null
  /** A picker editing an already-created blank pane fills it in place. */
  replaceBlankTab?: boolean
  /** Command+T can create in a group, but must not replace the current chat. */
  opensNewTab?: boolean
  projectChat?: OmnibarProject
  /** Group creation keeps attached workspace context on webpages and terminals too. */
  groupProject?: OmnibarProject
  /** Capture folder identity even when its workspace has not resolved yet. */
  groupProjectId?: string
}

export function omnibarDefaultActionContext(
  tabs: Pick<NativeBrowserShellTabsSourceSnapshot, 'tabs' | 'tabGroups'>,
  anchorTabId: number | null,
  readTabExtras?: OmnibarProjectActions['readTabExtras'],
  readProject?: OmnibarProjectActions['readProject'],
): OmnibarDefaultActionContext {
  const anchor = tabs.tabs.find(tab => tab.tabId === anchorTabId)
  const extras = anchor && (readTabExtras
    ? readTabExtras(anchor.tabId)
    : browserShellTabExtrasFromMetadata(anchor.metadata))
  const projectPath = extras?.projectPath?.trim()
  const group = anchor ? tabs.tabGroups.find(group => group.tabIds.includes(anchor.tabId)) : undefined
  const groupId = group?.id ?? null
  const project = projectPath ? {
    projectPath,
    projectLabel: extras?.projectLabel,
    profileId: extras?.profileId,
    persistenceRootPath: extras?.persistenceRootPath ?? projectPath,
    workspaceKind: extras?.workspaceKind,
    workspaceId: extras?.workspaceId,
    sourceProjectPath: extras?.sourceProjectPath,
  } : undefined
  const groupProjectId = group && isProjectFolderTabGroup(group) ? group.projectId : undefined
  const folder = groupProjectId ? readProject?.(groupProjectId) : undefined
  const folderPath = folder?.rootPath.trim()
  // Group membership does not guarantee per-tab project metadata (web tabs
  // can be moved in). The folder owns cwd; never inherit a different project.
  const matchingProject = project && projectIdForRootPath(project.projectPath) === groupProjectId
    ? project : undefined
  const groupProject = groupProjectId ? (folder && folderPath ? {
    projectPath: folderPath,
    projectLabel: folder.label,
    profileId: extras?.profileId,
    persistenceRootPath: folderPath,
    workspaceKind: folder.kind ?? group?.workspaceKind ?? matchingProject?.workspaceKind,
    workspaceId: folder.workspaceId ?? matchingProject?.workspaceId,
    sourceProjectPath: folder.sourceProjectPath ?? matchingProject?.sourceProjectPath,
  } : matchingProject) : project
  return {
    anchorTabId: anchor?.tabId ?? null,
    groupId,
    ...(anchor && isChatComposerSurfaceUrl(anchor.url) && project ? { projectChat: project } : {}),
    ...(groupId && groupProject ? { groupProject } : {}),
    ...(groupProjectId ? { groupProjectId } : {}),
  }
}

export function buildOmnibarDefaultActions(
  promptId: string, context: OmnibarDefaultActionContext,
): OmnibarOverlaySuggestion[] {
  const row = (action: OmnibarDefaultAction, title: string): OmnibarOverlaySuggestion => ({
    id: `${promptId}:action:${action}`, paletteAction: action, type: 'radius-action',
    title, url: '', allowedToBeDefaultMatch: true,
    ...(action !== 'contact-team' && context.anchorTabId !== null && !context.replaceBlankTab
      ? { affordance: 'Hold ⌘ to split' } : {}),
  })
  return [
    ...(context.groupId && !context.replaceBlankTab ? [
      row('new-chat-in-group', 'New Chat in Group'),
      row('new-terminal-in-group', 'New Terminal in Group'),
    ] : []),
    row('new-terminal', 'New Terminal'),
    row('new-chat', 'New Chat'),
    row('contact-team', 'Contact the team'),
  ]
}

function sameProject(left: OmnibarProject | undefined, right: OmnibarProject | undefined): boolean {
  return left?.projectPath === right?.projectPath && left?.profileId === right?.profileId &&
    left?.workspaceId === right?.workspaceId && left?.workspaceKind === right?.workspaceKind &&
    left?.sourceProjectPath === right?.sourceProjectPath &&
    left?.persistenceRootPath === right?.persistenceRootPath
}

/** Product commands use the existing native tab/split ports, never local order
 * repair. Capture the opening target and reject a stale group/split action. */
export async function performOmnibarDefaultAction(
  action: OmnibarDefaultAction,
  context: OmnibarDefaultActionContext,
  commandHeld: boolean,
  tabs: Pick<NativeBrowserShellTabsSourceSnapshot,
    'tabs' | 'tabGroups' | 'addTab' | 'addTabToGroupRight' | 'splitTabWithUrl'>,
  uniqueId: () => string = () => crypto.randomUUID(),
  navigate?: (tabId: number, url: string) => void | Promise<void>,
  projectActions?: OmnibarProjectActions,
): Promise<number | null> {
  const current = omnibarDefaultActionContext(
    tabs, context.anchorTabId, projectActions?.readTabExtras, projectActions?.readProject,
  )
  if (context.anchorTabId !== null && current.anchorTabId !== context.anchorTabId) {
    throw new Error('The tab that opened this menu is no longer available.')
  }
  let result: number | null
  if (action === 'new-chat-in-project') {
    const project = context.projectChat
    const live = current.projectChat
    if (!project || !live || !projectActions || context.anchorTabId === null ||
        context.opensNewTab || context.replaceBlankTab ||
        !sameProject(project, live)) {
      throw new Error('The original chat project is no longer available.')
    }
    result = await projectActions.startChatInCurrentTab({ browserTabId: context.anchorTabId })
  } else if (action === 'new-tab-in-group' || action === 'new-chat-in-group' || action === 'new-terminal-in-group') {
    if (context.replaceBlankTab || !context.groupId || current.groupId !== context.groupId) {
      throw new Error('The original tab group is no longer available.')
    }
    const live = current.groupProject
    if (context.groupProjectId !== current.groupProjectId || (current.groupProjectId && !live) ||
        !sameProject(context.groupProject, live) || (live && !projectActions)) {
      throw new Error('The original group project is no longer available.')
    }
    const terminalId = action === 'new-terminal-in-group' ? uniqueId() : null
    const url = terminalId ? buildRadiusCoreTerminalPopoutPageUrl({
      scopeId: `omnibox:${terminalId}`, conversationId: `omnibox:${terminalId}`,
      terminalInstanceId: terminalId, projectPath: live?.projectPath, projectLabel: live?.projectLabel,
      allowHomeDirectory: !live,
    }) : undefined
    // Native split creation inherits the captured anchor's group. Seed only
    // workspace metadata, in that same transaction, before the new page loads.
    const creationOptions = live && projectActions ? {
      tabExtras: live,
      onTabCreated: (tabId: number) => projectActions.attachProject(tabId, live),
    } : undefined
    result = commandHeld && context.anchorTabId !== null
      ? await tabs.splitTabWithUrl(url ?? NEWTAB_URL, 'right', {
          anchorTabId: context.anchorTabId, ...creationOptions,
        })
      : await tabs.addTabToGroupRight(context.groupId, url, creationOptions)
  } else {
    const terminalId = action === 'new-terminal' ? uniqueId() : null
    const url = terminalId ? buildRadiusCoreTerminalPopoutPageUrl({
      scopeId: `omnibox:${terminalId}`, conversationId: `omnibox:${terminalId}`,
      terminalInstanceId: terminalId, allowHomeDirectory: true,
      ...(context.replaceBlankTab && context.anchorTabId !== null
        ? { ownerBrowserTabId: context.anchorTabId } : {}),
    }) : action === 'contact-team' ? CONTACT_TEAM_URL : NEWTAB_URL
    if (context.replaceBlankTab) {
      const target = tabs.tabs.find(tab => tab.tabId === context.anchorTabId)
      if (!target || target.url !== 'about:blank' || !navigate) {
        throw new Error('The blank pane is no longer available.')
      }
      await navigate(target.tabId, url)
      return target.tabId
    }
    result = action !== 'contact-team' && commandHeld && context.anchorTabId !== null
      ? await tabs.splitTabWithUrl(url, 'right', { anchorTabId: context.anchorTabId })
      : await tabs.addTab(url)
  }
  if (result === null) throw new Error('The new tab could not be created.')
  return result
}
