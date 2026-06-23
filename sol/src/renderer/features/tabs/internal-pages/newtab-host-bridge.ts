/**
 * Helpers that drive the newtab internal page from the host renderer by
 * injecting small JS snippets via `executeJavaScript`. Centralising these
 * keeps the inline JS strings (escaping, error swallowing, Promise typing)
 * out of the React hooks so the hooks read like business logic.
 */

import {
  NEWTAB_AUTH_COMPLETED_CHANNEL,
  NEWTAB_GLOBAL_SNAPSHOT_CHANNEL,
  NEWTAB_TAB_SNAPSHOT_CHANNEL,
} from '@shared/internal-pages/newtab-commands'
import type {
  NewtabGlobalSnapshot,
  NewtabTabSnapshot,
} from '@shared/internal-pages/contracts/chat'
import type { ChatAttachment } from '@inspector/contracts'
import type { ProjectGitStatusResponse } from '@shared/project-git/contracts'
import { resolveInternalPageAlias } from '@shared/internal-pages/urls'
import {
  dispatchDomEventInWebContents,
  fanOutInternalPageMessage,
  runInWebContents,
  type NewtabHostWebContents,
} from './newtab-host-bridge-helpers'

export type { NewtabHostWebContents } from './newtab-host-bridge-helpers'

export {
  dispatchDomEventInWebContents,
  fanOutInternalPageMessage,
} from './newtab-host-bridge-helpers'

export type FileAttachmentPayload = {
  fileNames: string[]
  imageAttachments?: ChatAttachment[]
}

export const FILE_ATTACHMENT_CHANNEL = 'file-attachment:updated'
export const PROJECT_BRANCHES_CHANNEL = 'project-branches:updated'

/**
 * Push the consolidated app-global snapshot to the newtab page via the
 * typed internal-page bridge (the page's channel handler applies it).
 */
export function postGlobalSnapshotToNewtabPage(
  wc: NewtabHostWebContents,
  payload: NewtabGlobalSnapshot,
): void {
  fanOutInternalPageMessage(wc, NEWTAB_GLOBAL_SNAPSHOT_CHANNEL, payload)
}

/**
 * Push the per-tab snapshot (project attachment) to the newtab page.
 * Same delivery model as {@link postGlobalSnapshotToNewtabPage}; fires
 * only when the bound tab's state actually changes.
 */
export function postTabSnapshotToNewtabPage(
  wc: NewtabHostWebContents,
  payload: NewtabTabSnapshot,
): void {
  fanOutInternalPageMessage(wc, NEWTAB_TAB_SNAPSHOT_CHANNEL, payload)
}

export function postAuthCompletedToNewtabPage(
  wc: NewtabHostWebContents,
): void {
  fanOutInternalPageMessage(wc, NEWTAB_AUTH_COMPLETED_CHANNEL, {
    authenticated: true,
  })
}

/**
 * Strip the trailing hash from the contentview's URL via `history.replaceState`
 * so the subsequent observeState round trip doesn't re-trigger a hash signal.
 */
export function clearWebContentsHash(wc: NewtabHostWebContents): void {
  void runInWebContents(
    wc,
    `
      (() => {
        try {
          const u = new URL(window.location.href);
          if (u.hash) {
            u.hash = '';
            window.history.replaceState(null, '', u.toString());
          }
        } catch {}
        return true;
      })()
    `,
  )
}

export function replaceWebContentsLocation(wc: NewtabHostWebContents, targetUrl: string): void {
  const loadTarget = resolveInternalPageAlias(targetUrl)
  if (typeof wc.executeJavaScript === 'function') {
    void wc.executeJavaScript(`
      (() => {
        window.location.replace(${JSON.stringify(loadTarget)});
        return true;
      })()
    `).catch(() => {
      wc.loadURL(loadTarget)
    })
    return
  }
  wc.loadURL(loadTarget)
}

export function postProjectBranchesToNewtabPage(
  wc: NewtabHostWebContents,
  payload: ProjectGitStatusResponse,
): void {
  fanOutInternalPageMessage(wc, PROJECT_BRANCHES_CHANNEL, payload)
}

export async function applyFileAttachmentToNewtabPage(
  wc: NewtabHostWebContents,
  payload: FileAttachmentPayload,
): Promise<boolean> {
  if (typeof wc.executeJavaScript !== 'function') return false
  fanOutInternalPageMessage(wc, FILE_ATTACHMENT_CHANNEL, payload)
  return dispatchDomEventInWebContents(wc, FILE_ATTACHMENT_CHANNEL, {
    fileNames: payload.fileNames,
    imageAttachments: payload.imageAttachments ?? [],
  })
}
