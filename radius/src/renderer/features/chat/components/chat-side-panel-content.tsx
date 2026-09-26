import * as React from 'react'

import { useChatConversations } from '@renderer/features/chat/context/chat-conversations-context'
import { useChatPanel } from '@renderer/features/chat/context/chat-panel-context'
import { ChatSurface } from '@renderer/features/chat/components/chat-surface'
import {
  ProjectGitDiffDockLayout,
  ProjectGitDiffDockProvider,
} from '@renderer/features/project-git/diff/components/project-git-diff-dock'

import { resolveChatSidePanelTargetContext } from './chat-side-panel.helpers'

export function ChatSidePanelContent({
  fadeOutContent,
  header,
}: {
  fadeOutContent: boolean
  header?: React.ReactNode
}) {
  const { mode, activeBrowserTabId, activeConversation } = useChatPanel()
  const { projectsById, tabExtrasById } = useChatConversations()
  const targetContext = React.useMemo(
    () => resolveChatSidePanelTargetContext({
      activeBrowserTabId,
      activeConversation,
      projectsById,
      tabExtrasById,
    }),
    [activeBrowserTabId, activeConversation, projectsById, tabExtrasById],
  )

  if (mode === 'closed') return null

  const isDocked = mode === 'docked'
  const sideChatSurfaceId = activeConversation?.browserViewContext
    ? `sidechat:${activeConversation.browserViewContext.id}`
    : undefined
  const chatSurface = (
    <ChatSurface
      presentation="fullscreen"
      fadeOutContent={fadeOutContent}
      showBranchControls={false}
      surfaceId={sideChatSurfaceId}
    />
  )

  return (
    <div
      data-browser-shell-chat-panel
      className="browser-shell-chat-panel relative flex h-full flex-col overflow-hidden"
      style={{
        width: '100%',
        flex: isDocked ? '0 0 auto' : '1 1 0%',
        minWidth: 0,
        background: 'var(--pane-bg-solid, var(--window-c-bg-base, #fff))',
      }}
    >
      {header}
      <div className="min-h-0 flex-1 overflow-hidden">
        {!isDocked && activeConversation ? (
          <ProjectGitDiffDockProvider
            browserTabId={activeConversation.browserTabId}
            enabled={Boolean(targetContext.diffProjectPath)}
            projectPath={targetContext.diffProjectPath}
            projectLabel={targetContext.diffProjectLabel}
            surface="side-panel"
          >
            <ProjectGitDiffDockLayout>
              {chatSurface}
            </ProjectGitDiffDockLayout>
          </ProjectGitDiffDockProvider>
        ) : (
          chatSurface
        )}
      </div>
    </div>
  )
}
