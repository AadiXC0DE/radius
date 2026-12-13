// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import BookmarksBar from '../../src/renderer/features/bookmarks/components/bookmarks-bar'
import { ChatBranchDropdown } from '../../src/renderer/features/chat/components/chat-branch-dropdown'
import { ProjectGitBranchMenu } from '../../src/renderer/features/project-git/components/project-git-branch-menu'
import { ProjectGitCommitCheckoutModal } from '../../src/renderer/features/project-git/components/project-git-commit-checkout-modal'
import { ProjectGitCreateBranchModal } from '../../src/renderer/features/project-git/components/project-git-create-branch-modal'
import { TabGroupNameInlineEditor } from '../../src/renderer/features/tabs/components/tab-group-name-inline-editor'
import { TabTitleInlineEditor } from '../../src/renderer/features/tabs/components/tab-title-inline-editor'
import { useNewtabMenuState } from '../../src/renderer/internal-pages/newtab/use-newtab-menu-state'
import { ProjectDropdown } from '../../src/renderer/internal-pages/newtab/components/project-dropdown'
import type { Editor } from '@tiptap/react'
import { ComposerLinkMenu } from '../../../packages/chat-ui/src/composer/ComposerLinkMenu'
import { ModelSelector } from '../../../packages/chat-ui/src/composer/ModelSelector'
import { PlanReplyCard } from '../../../packages/chat-ui/src/tools/PlanDocument/ReplyCard'
import { ToolHostProvider } from '../../../packages/chat-ui/src/tools/ToolHostContext'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

// While an input method (Japanese, Chinese, Korean...) is composing, Return
// commits the candidate and Esc cancels it. Those keys belong to the input
// method, not to the surrounding UI.
function pressKey(
  target: EventTarget,
  key: string,
  isComposing: boolean,
  extra: KeyboardEventInit = {},
) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', {
      key,
      isComposing,
      keyCode: isComposing ? 229 : 0,
      bubbles: true,
      cancelable: true,
      ...extra,
    }))
  })
}

describe('input method composition keys', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    document.body.innerHTML = ''
  })

  describe('create branch dialog', () => {
    function renderModal() {
      const onSubmit = vi.fn()
      const onClose = vi.fn()
      act(() => {
        root.render(
          <ProjectGitCreateBranchModal
            branchNames={[]}
            classPrefix="test"
            error={null}
            isCreating={false}
            value="feature/にほん"
            onChange={() => {}}
            onClose={onClose}
            onSubmit={onSubmit}
          />,
        )
      })
      const input = document.querySelector<HTMLInputElement>('#test-branch-name')
      expect(input).not.toBeNull()
      return { input: input!, onSubmit, onClose }
    }

    it('lets Return commit the composition instead of creating the branch', () => {
      const { input, onSubmit } = renderModal()
      pressKey(input, 'Enter', true)
      expect(onSubmit).not.toHaveBeenCalled()
      pressKey(input, 'Enter', false)
      expect(onSubmit).toHaveBeenCalledTimes(1)
    })

    it('lets Esc cancel the composition instead of closing the dialog', () => {
      const { input, onClose } = renderModal()
      pressKey(input, 'Escape', true)
      expect(onClose).not.toHaveBeenCalled()
      pressKey(input, 'Escape', false)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  describe('new tab project dropdown search', () => {
    function renderDropdown() {
      const onSelectRecentProject = vi.fn()
      const onDismiss = vi.fn()
      function Harness() {
        const triggerRef = React.useRef<HTMLButtonElement | null>(null)
        const { activeMenu, cardRef, portalOwnerId, toggleMenu, closeMenu } = useNewtabMenuState()
        return (
          <div ref={cardRef}>
            <button ref={triggerRef} type="button" onClick={() => toggleMenu('project')}>Project</button>
            <ProjectDropdown
              isOpen={activeMenu === 'project'}
              menuId="project"
              portalOwnerId={portalOwnerId}
              triggerRef={triggerRef}
              recentProjects={[{ path: '/tmp/radius', name: 'radius', lastOpened: 1 }]}
              archivedProjects={[]}
              attachedProjectPath={null}
              attachedProjectLabel={null}
              onRequestArchiveRecentProject={() => {}}
              onRestoreArchivedProject={() => {}}
              onRequestDeleteArchivedProject={() => {}}
              onSelectRecentProject={onSelectRecentProject}
              onPickProject={() => {}}
              onClearAttachedProject={() => {}}
              onDismiss={() => {
                onDismiss()
                closeMenu()
              }}
            />
          </div>
        )
      }
      act(() => root.render(<Harness />))
      act(() => container.querySelector('button')!.click())
      const input = document.querySelector<HTMLInputElement>('input')
      expect(input).not.toBeNull()
      return { input: input!, onSelectRecentProject, onDismiss }
    }

    it('lets Return commit the composition instead of picking a project', () => {
      const { input, onSelectRecentProject } = renderDropdown()
      pressKey(input, 'ArrowDown', false)
      pressKey(input, 'ArrowDown', true)
      pressKey(input, 'Enter', true)
      expect(onSelectRecentProject).not.toHaveBeenCalled()
      pressKey(input, 'Enter', false)
      expect(onSelectRecentProject).toHaveBeenCalledTimes(1)
    })

    it('lets Esc cancel the composition instead of dismissing the dropdown', () => {
      const { input, onDismiss } = renderDropdown()
      pressKey(input, 'Escape', true)
      expect(onDismiss).not.toHaveBeenCalled()
      expect(input.isConnected).toBe(true)
      pressKey(input, 'Escape', false)
      expect(onDismiss).toHaveBeenCalled()
      expect(input.isConnected).toBe(false)
    })
  })

  describe('plan reply guidance textarea', () => {
    it('lets Return and arrow keys pick candidates instead of submitting or leaving guidance', async () => {
      const onPlanReply = vi.fn().mockResolvedValue(undefined)
      const proposal = {
        proposalId: 'plan-ime',
        requestId: 'req-ime',
        provider: 'codex-bridge',
        interaction: 'after-turn' as const,
        state: 'awaiting-response' as const,
        actions: [
          { id: 'implement', label: 'Implement plan', intent: 'accept' as const, primary: true },
          { id: 'revise', label: 'Revise the plan', intent: 'revise' as const, requiresGuidance: true },
        ],
      }

      await act(async () => {
        root.render(
          <ToolHostProvider
            value={{
              isGlobalStreaming: false,
              pendingMcpToolCalls: [],
              approvalMode: 'run_everything',
              onPlanReply,
            }}
          >
            <PlanReplyCard markdown="# Plan" proposal={proposal} />
          </ToolHostProvider>,
        )
      })

      const textarea = container.querySelector<HTMLTextAreaElement>('textarea[data-plan-guidance-input]')!
      expect(textarea).not.toBeNull()
      act(() => {
        textarea.focus()
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
        setter?.call(textarea, '修改方案')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })

      pressKey(textarea, 'ArrowDown', true)
      expect(document.activeElement).toBe(textarea)
      pressKey(textarea, 'Enter', true)
      expect(onPlanReply).not.toHaveBeenCalled()

      pressKey(textarea, 'Enter', false)
      expect(onPlanReply).toHaveBeenCalledTimes(1)
    })
  })

  describe('composer link editor', () => {
    it('lets Esc cancel the composition instead of closing the link editor', async () => {
      const editorRoot = document.createElement('div')
      const link = document.createElement('a')
      link.href = 'https://example.com'
      link.setAttribute('data-chat-composer-link', '')
      link.textContent = '示例'
      editorRoot.append(link)
      document.body.append(editorRoot)

      const linkEditor = {
        state: {
          doc: {
            textBetween: () => '示例',
            nodesBetween: (_from: number, _to: number, visit: (node: unknown) => void) => visit({
              isText: true,
              marks: [{ type: { name: 'link' }, attrs: { href: 'https://example.com' } }],
            }),
          },
        },
        view: {
          dom: editorRoot,
          posAtDOM: (_node: Node, offset: number) => offset === 0 ? 1 : 5,
        },
      } as unknown as Editor

      await act(async () => {
        root.render(<ComposerLinkMenu editor={linkEditor} />)
      })
      await act(async () => {
        link.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, cancelable: true }))
      })
      const editTextButton = Array.from(document.querySelectorAll('button'))
        .find((button) => button.textContent?.includes('Edit text'))
      expect(editTextButton).toBeDefined()
      await act(async () => {
        editTextButton!.click()
      })

      const input = document.querySelector<HTMLInputElement>('input[aria-label="Link text"]')!
      expect(input).not.toBeNull()

      pressKey(input, 'Escape', true)
      expect(document.querySelector('input[aria-label="Link text"]')).not.toBeNull()

      pressKey(input, 'Escape', false)
      expect(document.querySelector('input[aria-label="Link text"]')).toBeNull()
      editorRoot.remove()
    })
  })

  describe('model selector search', () => {
    it('lets Return, Esc, and arrow keys handle composition instead of picking a model or closing', async () => {
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: vi.fn(),
      })
      const onChange = vi.fn()
      await act(async () => {
        root.render(
          <ModelSelector
            value="opus-5"
            options={[
              { id: 'opus-5', label: 'Opus 5' },
              { id: 'sonnet-5', label: 'Sonnet 5' },
            ]}
            onChange={onChange}
            enableShortcut={false}
          />,
        )
      })

      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Select model"]')!
      await act(async () => {
        trigger.click()
      })
      const input = document.querySelector<HTMLInputElement>('input[placeholder="Search models"]')!
      expect(input).not.toBeNull()

      pressKey(input, 'ArrowDown', false)
      pressKey(input, 'Enter', true)
      expect(onChange).not.toHaveBeenCalled()
      pressKey(input, 'Escape', true)
      expect(document.querySelector('#model-selector-dropdown')).not.toBeNull()

      pressKey(input, 'Escape', false)
      expect(document.querySelector('#model-selector-dropdown')).toBeNull()
    })
  })

  describe('commit changes dialog', () => {
    it('lets Esc cancel the composition instead of closing the commit dialog', () => {
      const onClose = vi.fn()
      const onCommit = vi.fn()
      act(() => {
        root.render(
          <ProjectGitCommitCheckoutModal
            branchName="main"
            classPrefix="test"
            error={{
              success: false,
              projectPath: '/tmp/radius',
              isGitRepository: true,
              currentBranch: null,
              defaultBranch: null,
              dirtyFileCount: 0,
              branches: [],
              errorType: 'blocked-by-working-tree-changes',
              error: 'Uncommitted changes',
              changedFiles: [{ path: 'src/index.ts', additions: 2, deletions: 1 }],
            }}
            commitError={null}
            isCommitting={false}
            onClose={onClose}
            onCommit={onCommit}
          />,
        )
      })
      const textarea = container.querySelector<HTMLTextAreaElement>('#test-commit-message')!
      expect(textarea).not.toBeNull()

      pressKey(textarea, 'Escape', true)
      expect(onClose).not.toHaveBeenCalled()
      pressKey(textarea, 'Enter', true, { metaKey: true })
      expect(onCommit).not.toHaveBeenCalled()

      pressKey(textarea, 'Escape', false)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  describe('git branch search menu', () => {
    it('lets Return and Esc handle composition in ProjectGitBranchMenu and ChatBranchDropdown', async () => {
      const onSelect = vi.fn()
      const onClose = vi.fn()
      const inputRef = React.createRef<HTMLInputElement>()
      const menuRef = React.createRef<HTMLDivElement>()
      act(() => {
        root.render(
          <ProjectGitBranchMenu
            branches={[
              { name: 'main', isCurrent: true, uncommittedFileCount: 0 },
              { name: 'feat/zh-cn', isCurrent: false, uncommittedFileCount: 0 },
            ]}
            classPrefix="test"
            currentBranch="main"
            inputRef={inputRef}
            menuId="branch"
            menuRef={menuRef}
            pendingBranchName={null}
            portalOwnerId="owner"
            onClose={onClose}
            onCreateBranch={() => {}}
            onSelect={onSelect}
          />,
        )
      })
      const searchInput = inputRef.current!
      expect(searchInput).not.toBeNull()

      pressKey(searchInput, 'Enter', true)
      expect(onSelect).not.toHaveBeenCalled()
      pressKey(searchInput, 'Escape', true)
      expect(onClose).not.toHaveBeenCalled()

      pressKey(searchInput, 'Enter', false)
      expect(onSelect).toHaveBeenCalledWith('feat/zh-cn')

      const status = vi.fn().mockResolvedValue({
        success: true,
        projectPath: '/tmp/radius',
        isGitRepository: true,
        currentBranch: 'main',
        defaultBranch: 'main',
        dirtyFileCount: 0,
        branches: [
          { name: 'main', isCurrent: true, uncommittedFileCount: 0 },
          { name: 'feat/zh-cn', isCurrent: false, uncommittedFileCount: 0 },
        ],
      })
      await act(async () => {
        root.render(
          <ChatBranchDropdown
            projectPath="/tmp/radius"
            projectGit={{
              status,
              checkoutBranch: status,
              createAndCheckoutBranch: status,
              commitAndCheckoutBranch: status,
            }}
          />,
        )
      })
      const trigger = container.querySelector<HTMLButtonElement>('button')!
      await act(async () => {
        trigger.click()
      })
      const dropdownInput = container.querySelector<HTMLInputElement>('input[placeholder="Search branches"]')!
      expect(dropdownInput).not.toBeNull()

      pressKey(dropdownInput, 'Escape', true)
      expect(container.querySelector('input[placeholder="Search branches"]')).not.toBeNull()
      pressKey(dropdownInput, 'Escape', false)
      expect(container.querySelector('input[placeholder="Search branches"]')).toBeNull()
    })
  })

  describe('inline rename inputs', () => {
    it('lets Return and Esc handle composition in TabTitleInlineEditor', () => {
      const onTabCommit = vi.fn()
      const onTabCancel = vi.fn()
      act(() => {
        root.render(
          <TabTitleInlineEditor
            ariaLabel="Rename tab"
            className="tab-rename"
            value="新标签"
            onCancel={onTabCancel}
            onChange={() => {}}
            onCommit={onTabCommit}
          />,
        )
      })
      const tabInput = container.querySelector<HTMLInputElement>('input[aria-label="Rename tab"]')!
      pressKey(tabInput, 'Enter', true)
      pressKey(tabInput, 'Escape', true)
      expect(onTabCommit).not.toHaveBeenCalled()
      expect(onTabCancel).not.toHaveBeenCalled()
      pressKey(tabInput, 'Enter', false)
      expect(onTabCommit).toHaveBeenCalledWith('新标签')
    })

    it('lets Return and Esc handle composition in TabGroupNameInlineEditor', () => {
      const onGroupCommit = vi.fn()
      const onGroupCancel = vi.fn()
      act(() => {
        root.render(
          <TabGroupNameInlineEditor
            ariaLabel="Rename group"
            className="group-rename"
            defaultValue="工作组"
            onCancel={onGroupCancel}
            onCommit={onGroupCommit}
          />,
        )
      })
      const groupInput = container.querySelector<HTMLInputElement>('input[aria-label="Rename group"]')!
      pressKey(groupInput, 'Enter', true)
      pressKey(groupInput, 'Escape', true)
      expect(onGroupCommit).not.toHaveBeenCalled()
      expect(onGroupCancel).not.toHaveBeenCalled()
      pressKey(groupInput, 'Escape', false)
      expect(onGroupCancel).toHaveBeenCalledTimes(1)
    })

    it('lets Return and Esc handle composition when renaming a bookmark', async () => {
      const updateBookmark = vi.fn().mockResolvedValue({ id: 'b1', title: '文档', url: 'https://example.com' })
      ;(window as unknown as { browserShell?: unknown }).browserShell = {
        showBookmarkContextMenu: vi.fn().mockResolvedValue({ action: 'rename' }),
      }
      await act(async () => {
        root.render(
          <BookmarksBar
            items={[{ id: 'b1', type: 'bookmark', title: 'Docs', url: 'https://example.com' }]}
            onOpenUrl={() => {}}
            visibility="always"
            host={{
              bookmarks: {
                create: vi.fn(),
                update: updateBookmark,
                move: vi.fn(),
                remove: vi.fn(),
              },
            }}
          />,
        )
      })
      const bookmarkButton = container.querySelector<HTMLButtonElement>('.browser-bookmarks-bar__item')!
      await act(async () => {
        bookmarkButton.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      })
      const bookmarkInput = container.querySelector<HTMLInputElement>('input[aria-label="Bookmark name"]')!
      expect(bookmarkInput).not.toBeNull()
      pressKey(bookmarkInput, 'Escape', true)
      expect(container.querySelector('input[aria-label="Bookmark name"]')).not.toBeNull()
      pressKey(bookmarkInput, 'Escape', false)
      expect(container.querySelector('input[aria-label="Bookmark name"]')).toBeNull()
    })
  })
})
