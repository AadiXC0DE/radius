import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import type {
  NewtabAttachFilesRequest,
  NewtabAttachProjectRequest,
  NewtabRemoveProjectRequest,
  NewtabSelectRecentProjectRequest,
} from '../../src/renderer/features/tabs/internal-pages/newtab-events.ts'
import {
  RendererNewtabAttachmentService,
} from '../../src/renderer/features/tabs/runtime/renderer-newtab-attachment-service.ts'

type Handler<T> = (request: T) => void

test('newtab attachment commands are owned outside React and use the live native source', async () => {
  const sent: Array<{ channel: string; payload: unknown }> = []
  const executed: string[] = []
  const attached: Array<{ tabId: number; path: string; label: string; kind?: string }> = []
  const detached: number[] = []
  const ungrouped: number[] = []
  const releases: string[] = []
  let attachFiles: Handler<NewtabAttachFilesRequest> | null = null
  let attachProject: Handler<NewtabAttachProjectRequest> | null = null
  let removeProject: Handler<NewtabRemoveProjectRequest> | null = null
  let selectRecentProject: Handler<NewtabSelectRecentProjectRequest> | null = null
  const webContents = {
    id: 7,
    internalPages: {
      send: (channel: string, payload: unknown) => {
        sent.push({ channel, payload })
      },
    },
    executeJavaScript: async (source: string) => {
      executed.push(source)
      return true
    },
  }
  const snapshot = {
    getWebContentsById: (tabId: number) => tabId === 7 ? webContents : null,
    tabGroups: [{
      id: 'project-group',
      kind: 'project-chat',
      name: 'Radius',
      projectId: 'project:%2Frepos%2Fradius',
      tabIds: [7],
    }],
    ungroupTab: (tabId: number) => { ungrouped.push(tabId) },
  } as unknown as NativeBrowserShellTabsSourceSnapshot
  const service = new RendererNewtabAttachmentService(
    {
      attachProjectToBrowserTabAndGroup: async (tabId, path, label, options) => {
        attached.push({ tabId, path, label: label ?? '', kind: options?.workspaceKind })
        return { status: 'completed', value: { groupId: 'project-group', tabId } }
      },
    },
    {
      detachProjectFromBrowserTab: (tabId) => { detached.push(tabId) },
    },
    {
      pickFiles: async () => ({
        success: true,
        paths: ['/tmp/spec.md'],
        attachments: [{
          dataUrl: 'data:text/plain;base64,c3BlYw==',
          mimeType: 'text/plain',
          originalName: 'spec.md',
          size: 4,
        }],
      }),
      pickProjectDirectory: async () => ({ success: true, path: '/repos/radius' }),
      projectGitStatus: async ({ projectPath }) => ({
        success: true,
        projectPath,
        isGitRepository: true,
        currentBranch: 'main',
        defaultBranch: 'main',
        dirtyFileCount: 0,
        branches: [],
      }),
    },
    {
      available: () => true,
      subscribeAttachFiles: (handler) => {
        attachFiles = handler
        return () => { releases.push('files') }
      },
      subscribeAttachProject: (handler) => {
        attachProject = handler
        return () => { releases.push('project') }
      },
      subscribeRemoveProject: (handler) => {
        removeProject = handler
        return () => { releases.push('remove') }
      },
      subscribeSelectRecentProject: (handler) => {
        selectRecentProject = handler
        return () => { releases.push('recent') }
      },
    },
  )
  const owner = {}
  service.bind(owner, { getSnapshot: () => snapshot })

  attachFiles?.({ browserTabId: 7 })
  attachProject?.({ browserTabId: 7 })
  selectRecentProject?.({
    browserTabId: 7,
    path: '/repos/radius-worktree',
    label: 'radius-worktree',
    kind: 'worktree',
    workspaceId: 'workspace-2',
    sourceProjectPath: '/repos/radius',
  })
  removeProject?.({ browserTabId: 7 })
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(attached, [
    { tabId: 7, path: '/repos/radius-worktree', label: 'radius-worktree', kind: 'worktree' },
    { tabId: 7, path: '/repos/radius', label: 'radius', kind: undefined },
  ])
  assert.deepEqual(detached, [7])
  assert.deepEqual(ungrouped, [7])
  assert.ok(sent.some((entry) => entry.channel === 'file-attachment:updated'))
  assert.ok(sent.some((entry) => entry.channel === 'project-branches:updated'))
  assert.equal(executed.length, 3)

  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.deepEqual(releases.sort(), ['files', 'project', 'recent', 'remove'])
})
