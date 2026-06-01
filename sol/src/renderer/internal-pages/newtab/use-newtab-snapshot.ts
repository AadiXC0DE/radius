/**
 * Newtab-side consumer for the consolidated host-renderer snapshots.
 * Replaces the trio of per-feature hooks (`useNewtabSkills`,
 * `useRecentProjects`, `useProjectAttachment`) with a single state
 * holder that mirrors the two snapshot DOM events fanned out from
 * `useNewtabSnapshotBridge` on the host side.
 *
 * Snapshots are delivered exclusively via DOM events (dispatched into
 * the contentview by the host); the listeners attach synchronously on
 * mount so the menus populate from the very first paint.
 *
 * Optimistic updates from user actions (e.g. removing the attached
 * project before the host's snapshot round-trips) go through the
 * granular setters returned alongside the snapshot state. They use
 * functional updaters so adding more fields to `NewtabTabSnapshot`
 * doesn't accidentally clobber unrelated state.
 *
 * URL query params (`?projectAttached=1&projectLabel=…`) seed the initial
 * tab snapshot so a reload immediately shows the attached-project pill
 * without waiting for the host to push.
 */

import * as React from 'react'

import {
  NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH,
  type NewtabGlobalSnapshot,
  type NewtabTabSnapshot,
} from '@shared/internal-pages/contracts/newtab'
import {
  NEWTAB_GLOBAL_SNAPSHOT_DOM_EVENT,
  NEWTAB_TAB_SNAPSHOT_DOM_EVENT,
} from '@shared/internal-pages/newtab-commands'
import type { BrowserShellSkillConfig } from '@shared/skills/contracts'
import {
  skillToCommandSuggestion,
  type LoadSkillSuggestionItems,
} from '@renderer/features/chat/input/browser-shell-skill-suggestion'

export type ProjectAttachmentSource = {
  query?: { projectAttached?: string; projectLabel?: string } | null
} | null | undefined

const EMPTY_GLOBAL: NewtabGlobalSnapshot = {
  skills: [],
  recentProjects: [],
  defaultChatAgent: 'Pi',
}

const NO_PROJECT_ATTACHMENT: NewtabTabSnapshot['projectAttachment'] = {
  projectPath: null,
  projectLabel: null,
}

export function parseProjectAttachmentFromQuery(
  info: ProjectAttachmentSource,
): NewtabTabSnapshot['projectAttachment'] {
  const projectLabel = info?.query?.projectLabel?.trim() || null
  const projectAttached = info?.query?.projectAttached === '1' && Boolean(projectLabel)
  if (!projectAttached) return NO_PROJECT_ATTACHMENT
  return { projectPath: NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH, projectLabel }
}

function initialTabSnapshot(info: ProjectAttachmentSource): NewtabTabSnapshot {
  return { projectAttachment: parseProjectAttachmentFromQuery(info) }
}

export function useNewtabSnapshot(info: ProjectAttachmentSource) {
  const [global, setGlobalState] = React.useState<NewtabGlobalSnapshot>(EMPTY_GLOBAL)
  const [tab, setTabState] = React.useState<NewtabTabSnapshot>(() => initialTabSnapshot(info))

  /**
   * TipTap's suggestion plugin captures `slashCommandSuggestion.items`
   * at editor mount time and never re-reads it when React re-renders.
   * So a `useCallback` loader that depends on `global.skills` would
   * permanently capture the initial empty array, and skills arriving
   * later via the host snapshot would never reach the suggestion menu.
   *
   * The ref + stable-callback pattern (mirrors the pre-snapshot
   * `useNewtabSkills` hook) lets the captured callback re-read the
   * latest skills on every menu open.
   */
  const skillsRef = React.useRef<readonly BrowserShellSkillConfig[]>(EMPTY_GLOBAL.skills)
  React.useEffect(() => {
    skillsRef.current = global.skills
  }, [global.skills])

  /**
   * Refresh the URL-seeded attachment whenever `info` changes (e.g. the
   * contentview redirects from `?projectAttached=1` back to a clean URL).
   * Snapshots from the host arriving via DOM event still win because
   * they fire after this effect.
   */
  React.useEffect(() => {
    setTabState((prev) => ({
      ...prev,
      projectAttachment: parseProjectAttachmentFromQuery(info),
    }))
  }, [info])

  React.useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<NewtabGlobalSnapshot>).detail
      if (!detail) return
      setGlobalState(detail)
    }
    window.addEventListener(NEWTAB_GLOBAL_SNAPSHOT_DOM_EVENT, handler)
    return () => window.removeEventListener(NEWTAB_GLOBAL_SNAPSHOT_DOM_EVENT, handler)
  }, [])

  React.useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<NewtabTabSnapshot>).detail
      if (!detail) return
      setTabState(detail)
    }
    window.addEventListener(NEWTAB_TAB_SNAPSHOT_DOM_EVENT, handler)
    return () => window.removeEventListener(NEWTAB_TAB_SNAPSHOT_DOM_EVENT, handler)
  }, [])

  const setProjectAttachment = React.useCallback(
    (next: NewtabTabSnapshot['projectAttachment']) => {
      setTabState((prev) => ({ ...prev, projectAttachment: next }))
    },
    [],
  )

  /**
   * Filter the latest skill set for the TipTap slash menu. Reads
   * `skillsRef.current` lazily on each invocation so TipTap's
   * captured-at-mount loader keeps seeing the freshest snapshot.
   */
  const suggestionLoader = React.useCallback<LoadSkillSuggestionItems>(
    async (rawQuery) => {
      const needle = rawQuery.trim().toLowerCase()
      const items = skillsRef.current.map((skill: BrowserShellSkillConfig) =>
        skillToCommandSuggestion(skill),
      )
      if (!needle) return items
      return items.filter((item) => {
        const haystack = `${item.name ?? ''} ${item.id} ${item.description ?? ''}`.toLowerCase()
        return haystack.includes(needle)
      })
    },
    [],
  )

  return { global, tab, setProjectAttachment, suggestionLoader } as const
}
