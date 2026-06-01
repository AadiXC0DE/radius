/**
 * Helpers that drive the newtab internal page from the host renderer by
 * injecting small JS snippets via `executeJavaScript`. Centralising these
 * keeps the inline JS strings (escaping, error swallowing, Promise typing)
 * out of the React hooks so the hooks read like business logic.
 */

import {
  NEWTAB_GLOBAL_SNAPSHOT_DOM_EVENT,
  NEWTAB_TAB_SNAPSHOT_DOM_EVENT,
} from '@shared/internal-pages/newtab-commands'
import type {
  NewtabGlobalSnapshot,
  NewtabTabSnapshot,
} from '@shared/internal-pages/contracts/newtab'
import type { ProjectGitStatusResponse } from '@shared/project-git/contracts'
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
}

export const FILE_ATTACHMENT_CHANNEL = 'file-attachment:updated'
export const PROJECT_BRANCHES_CHANNEL = 'project-branches:updated'

/**
 * Push the consolidated app-global snapshot (skills + recent projects +
 * default chat agent) to the newtab page via a DOM event. The newtab
 * `useNewtabSnapshot` hook listens for this event and updates its
 * state; using `dispatchDomEventInWebContents` lets the payload reach
 * the page even before the typed `useContentViewPage` channel is
 * wired, so there's no need to fan it out over both.
 */
export function postGlobalSnapshotToNewtabPage(
  wc: NewtabHostWebContents,
  payload: NewtabGlobalSnapshot,
): void {
  void dispatchDomEventInWebContents(wc, NEWTAB_GLOBAL_SNAPSHOT_DOM_EVENT, payload)
}

/**
 * Push the per-tab snapshot (project attachment) to the newtab page via
 * a DOM event. Same delivery model as
 * {@link postGlobalSnapshotToNewtabPage}; fires only when the bound
 * tab's state actually changes.
 */
export function postTabSnapshotToNewtabPage(
  wc: NewtabHostWebContents,
  payload: NewtabTabSnapshot,
): void {
  void dispatchDomEventInWebContents(wc, NEWTAB_TAB_SNAPSHOT_DOM_EVENT, payload)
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
  if (typeof wc.executeJavaScript === 'function') {
    void wc.executeJavaScript(`
      (() => {
        window.location.replace(${JSON.stringify(targetUrl)});
        return true;
      })()
    `).catch(() => {
      wc.loadURL(targetUrl)
    })
    return
  }
  wc.loadURL(targetUrl)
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
  })
}
